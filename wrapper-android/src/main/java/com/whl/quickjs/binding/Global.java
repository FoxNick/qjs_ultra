package com.whl.quickjs.binding;
import androidx.annotation.Keep;

import com.whl.quickjs.binding.Connect;
import com.whl.quickjs.binding.Crypto;
import com.whl.quickjs.binding.Parser;
import com.whl.quickjs.binding.RSAEncrypt;
import com.github.catvod.utils.Json;
import com.github.catvod.utils.Trans;
import com.whl.quickjs.wrapper.ContextSetter;
import com.whl.quickjs.wrapper.Function;
import com.whl.quickjs.wrapper.JSFunction;
import com.whl.quickjs.wrapper.JSRef;
import com.whl.quickjs.wrapper.QuickJSIsolate;

import java.io.BufferedReader;
import java.nio.ByteBuffer;
import java.nio.charset.Charset;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.InputStreamReader;
import java.security.SecureRandom;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.ThreadFactory;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.zip.GZIPInputStream;

/**
 * 上传包 {@code com.whl.quickjs.binding.Global} 的适配版：
 * 保持同名 {@link Function} 宿主能力，但按单运行时父子上下文 + 纯异步框架改造：
 * <ul>
 *   <li>JSObject/JSArray → {@link Map}/{@link List} 数据直通（native javaObjectToJSValue 统一转换）；</li>
 *   <li>HTTP {@link #_http(String, Map)} 返回 {@code PendingPromise}，后台 resolve，JS 侧可 await；</li>
 *   <li>通过 {@link ContextSetter} 注入宿主 isolate 句柄，回调内创建归属当前 context 的 Promise。</li>
 * </ul>
 * 所有函数由 {@code SharedBindingInstaller} 安装到父 context 并自动重放到子 context。
 */
public class Global {

    /**
     * 共享延迟调度池（#109 打磨③）：旧实现每次 setTimeout 都 new Timer(daemon)，
     * 高频源（轮询/重试）会创建成百上千 Timer 线程。改为类级单一 ScheduledExecutorService，
     * 少量线程服务所有 Global 实例；池线程为 daemon，不阻塞 JVM 退出。
     */
    private static final AtomicInteger TIMEOUT_SEQ = new AtomicInteger();
    private static final ScheduledExecutorService TIMEOUT_POOL = Executors.newScheduledThreadPool(2, r -> {
        Thread t = new Thread(r, "qjs-timeout-" + TIMEOUT_SEQ.incrementAndGet());
        t.setDaemon(true);
        return t;
    });

    private QuickJSIsolate iso;
    private final Parser parser = new Parser();
    /** 延迟任务调度器（引擎注入）：交回单线程池+引擎锁执行 setTimeout 回调。 */
    private java.util.function.Function<Runnable, Boolean> scheduler;

    public Global() {}

    public void setScheduler(java.util.function.Function<Runnable, Boolean> scheduler) {
        this.scheduler = scheduler;
    }

    @Keep
    @ContextSetter
    public void setJSContext(QuickJSIsolate iso) { this.iso = iso; }

    @Keep @Function public String s2t(String text) { return Trans.s2t(false, text); }
    @Keep @Function public String t2s(String text) { return Trans.t2s(false, text); }

    @Keep @Function
    public String pdfh(String html, String rule) { return parser.pdfh(html, rule, ""); }

    @Keep @Function
    public List<String> pdfa(String html, String rule) { return parser.pdfa(html, rule); }

    @Keep @Function
    public List<String> pdfl(String html, String rule, String texts, String urls, String urlKey) {
        return parser.pdfl(html, rule, texts, urls, urlKey);
    }

    @Keep @Function
    public String joinUrl(String parent, String child) { return parser.joinUrl(parent, child); }

    @Keep @Function public String md5X(String text) { return Crypto.md5(text); }

    @Keep @Function
    public String aesX(String mode, boolean encrypt, String input, boolean inBase64, String key, String iv, boolean outBase64) {
        return Crypto.aes(mode, encrypt, input, inBase64, key, iv, outBase64);
    }

    @Keep @Function
    public String rsaX(String mode, boolean pub, boolean encrypt, String input, boolean inBase64, String key, boolean outBase64) {
        return Crypto.rsa(mode, pub, encrypt, input, inBase64, key, outBase64);
    }

    @Keep @Function
    public String rsaEncrypt(String data, String key) {
        try { return RSAEncrypt.encryptByPublicKey(data, key, 1, true); }
        catch (Throwable t) { return ""; }
    }

    @Keep @Function
    public String rsaDecrypt(String data, String key) {
        try { return RSAEncrypt.decryptByPrivateKey(data, key, 1, true); }
        catch (Throwable t) { return ""; }
    }

    @Keep @Function public String getProxy(Boolean local) {
        // 对齐原版：Proxy.getUrl() 已含 /proxy 路径，Nano.serve() 按 url.startsWith("/proxy") 分发
        return com.github.catvod.Proxy.getUrl(Boolean.TRUE.equals(local)) + "?do=js";
    }

    @Keep @Function
    public String js2Proxy(Boolean dynamic, Integer siteType, String siteKey, String url, Map<String, Object> headers) {
        return getProxy(!Boolean.TRUE.equals(dynamic)) + "&from=catvod&siteType=" + siteType
                + "&siteKey=" + siteKey + "&url=" + url;
    }

    @Keep @Function public String praseHost(String url) { return url; }

    /**
     * 延迟调用 JS 回调——恢复上传包 Global.setTimeout（原版 Timer + JSFunction.hold/call/release）。
     * 句柄模型适配：注入回调返回后 native 会兜底 close 传入的函数句柄，因此这里先 dup 一份
     * 独立副本逃逸到 Timer；到时经引擎调度器交回单线程池+引擎锁内调用，用后 close，杜绝泄露。
     * 形参声明为 JSFunction → SharedBindingInstaller 掩码=true → native 以句柄传入。
     */
    @Keep @Function
    public void setTimeout(JSFunction func, Integer delay) {
        if (func == null || func.isClosed()) return;
        final JSRef held;
        try { held = func.dup(); }
        catch (Throwable t) { return; }
        final long ms = delay == null ? 0L : Math.max(0L, delay.longValue());
        // #109 打磨③：用共享 ScheduledExecutorService 替代每次 new Timer，
        // 杜绝高频 setTimeout 造成的 Timer 线程爆炸。调度任务的异常隔离与原 TimerTask 一致。
        try {
            TIMEOUT_POOL.schedule(() -> {
                boolean accepted = scheduler != null && Boolean.TRUE.equals(scheduler.apply(() -> {
                    try {
                        if (!held.isClosed() && held.typeOf() == JSRef.TYPE_FUNCTION) {
                            JSRef ret = held.call();
                            if (ret != null) ret.close();
                        }
                    } catch (Throwable ignore) {
                        // JS 回调自身异常由引擎错误链路记录，不因调度线程崩溃。
                    } finally {
                        held.close();
                    }
                }));
                if (!accepted) held.close(); // 引擎关闭/拒绝：立即释放副本，避免泄露。
            }, ms, TimeUnit.MILLISECONDS);
        } catch (Throwable reject) {
            // 池关闭（正常不会，daemon 常驻）：立即释放副本，避免泄露。
            held.close();
        }
    }

    /**
     * 批量抓取——上传包 Global.batchFetch：把 options POST 到本地代理 /bf，结果数据直通。
     * 发包走 Connect（原版 OkHttp.client），代理地址取 Proxy.getPort()（原版同款）。
     */
    @Keep @Function
    public Object batchFetch(Map<String, Object> options) {
        Map<String, Object> opt = options == null ? new HashMap<>() : new HashMap<>(options);
        opt.put("method", "post");
        String url = "http://127.0.0.1:" + com.github.catvod.Proxy.getPort() + "/bf";
        try {
            Map<String, Object> resp = Connect.request(url, opt);
            if (resp == null) return new java.util.ArrayList<Object>();
            Object content = resp.containsKey("data") ? resp.get("data") : resp.get("content");
            // 原版返回 JSArray（结果列表）；content 为 Map/List 直接透传，字符串则尝试 JSON 解析。
            if (content instanceof List || content instanceof Map) return content;
            if (content instanceof String && !((String) content).isEmpty()) {
                try { return Json.parse((String) content); }
                catch (Throwable ignore) { return content; }
            }
            return new java.util.ArrayList<Object>();
        } catch (Throwable t) {
            return new java.util.ArrayList<Object>();
        }
    }

    /** GBK/GB2312 字节解码——恢复上传包 Global.gbkDecode（原版入参 JSArray，这里 List/byte[] 直通）。 */
    @Keep @Function
    public String gbkDecode(Object buffer) {
        try {
            byte[] bytes;
            if (buffer instanceof byte[]) bytes = (byte[]) buffer;
            else if (buffer instanceof List) {
                List<?> list = (List<?>) buffer;
                bytes = new byte[list.size()];
                for (int i = 0; i < list.size(); i++)
                    bytes[i] = (byte) (((Number) list.get(i)).intValue() & 0xFF);
            } else if (buffer instanceof Object[]) {
                Object[] arr = (Object[]) buffer;
                bytes = new byte[arr.length];
                for (int i = 0; i < arr.length; i++)
                    bytes[i] = (byte) (((Number) arr[i]).intValue() & 0xFF);
            } else return "";
            return Charset.forName("GB2312").newDecoder().decode(ByteBuffer.wrap(bytes)).toString();
        } catch (Throwable t) { return ""; }
    }

    /** pd：补原版 createCtx 里单独 set 的 pd(html, rule, urlKey)。 */
    @Keep @Function
    public String pd(String html, String rule, String urlKey) {
        return parser.pdfh(html, rule, urlKey == null ? "" : urlKey);
    }

    @Keep @Function
    public byte[] getRandomValues(int byteLength) {
        byte[] b = new byte[Math.max(0, byteLength)];
        new SecureRandom().nextBytes(b);
        return b;
    }

    @Keep @Function
    public String gzipDecompress(String compressed) {
        try {
            byte[] raw = android.util.Base64.decode(compressed, android.util.Base64.DEFAULT);
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            try (GZIPInputStream gis = new GZIPInputStream(new ByteArrayInputStream(raw))) {
                byte[] buf = new byte[8192]; int n;
                while ((n = gis.read(buf)) > 0) out.write(buf, 0, n);
            }
            return out.toString("UTF-8");
        } catch (Throwable t) { return compressed; }
    }

    @Keep @Function
    public String brDecompress(String compressed) { return compressed; }

    /**
     * HTTP 入口，对齐上传包原版 Global._http 的双语义（铁律 C：保留原版功能结构）：
     * <ul>
     *   <li>{@code complete} 回调存在 → fire-and-forget 异步 enqueue，返回 null（原版同款）；</li>
     *   <li>{@code options.promise === true} → 返回 PendingPromise，JS 侧 await（纯异步路径）；</li>
     *   <li>其余（默认）→ <b>同步</b>阻塞返回响应 Map（原版 req 同步语义，真实 cat 源 res.content）。</li>
     * </ul>
     * 注意：同步路径在引擎锁内阻塞 JS 线程，HTTP 由后台线程完成，不死锁；与每源独立线程的原版等价。
     */
    @Keep @Function
    public Object _http(String url, Map<String, Object> options) {
        if (iso == null) return emptyResponse();
        Map<String, Object> opt = options == null ? new HashMap<>() : options;
        // 原版：req 默认同步；只有 promise:true（或 complete 回调）才返回 Promise。
        // complete 回调由 JS 侧 http.js 挂 .then，故这里必须返回 Promise（不能返回 null）。
        boolean wantPromise = Boolean.TRUE.equals(opt.get("promise"))
                || (opt.get("promise") instanceof Number && ((Number) opt.get("promise")).intValue() == 1)
                || opt.containsKey("complete");
        if (wantPromise) {
            // 上传包原版调用链：Global._http → Connect.to().enqueue（真异步，后台回调 resolve）。
            QuickJSIsolate.PendingPromise pp = iso.createPromise();
            CompletableFuture<Map<String, Object>> future = Connect.requestAsync(url, opt);
            future.whenComplete((resp, err) -> {
                if (err != null) pp.reject(String.valueOf(err.getMessage()));
                else pp.resolveObject(resp == null ? emptyResponse() : resp);
            });
            return pp;
        }
        // 同步：Connect.to().execute()（原版 req 同步语义，真源读 res.content）。
        Map<String, Object> resp = Connect.request(url, opt);
        return resp == null ? emptyResponse() : resp;
    }

    private Object emptyResponsePromise() {
        if (iso == null) return emptyResponse();
        QuickJSIsolate.PendingPromise pp = iso.createPromise();
        pp.resolveObject(emptyResponse());
        return pp;
    }

    private static Map<String, Object> emptyResponse() {
        // 保持与真实 HTTP 响应同构，真源读 resp.status/resp.text/resp.ok 不为 undefined。
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("code", 200);
        m.put("status", 200);
        m.put("ok", true);
        m.put("content", "");
        m.put("text", "");
        m.put("headers", new HashMap<String, Object>());
        return m;
    }
}
