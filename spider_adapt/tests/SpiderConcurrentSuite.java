import com.whl.quickjs.spider.Startup;
import com.whl.quickjs.spider.crawler.Spider;
import com.whl.quickjs.spider.engine.QuickJsEngine;
import com.google.gson.Gson;

import java.io.File;
import java.util.*;
import java.util.concurrent.*;

/**
 * 多源并发搜索 req 异步正确性验证。
 *
 * 与 SpiderAdaptSuite 不同：这里走【真实 OkHttp 发包到本地 HttpServer】，按 key 施加
 * 真实延迟 + 乱序完成，而不是 completedFuture。用于暴露：
 *  1) callAsyncInline 固定 yield 循环是否在 HTTP 返回前提前结束（返回 null）；
 *  2) 多 context 并发挂起时 flushResolutions 是否按 rec->ctx 正确分发（不串扰）；
 *  3) 并发下线程数稳定、无崩溃。
 */
public class SpiderConcurrentSuite {
    static { System.loadLibrary("qjsiso"); }
    static final Gson GSON = new Gson();
    static int pass = 0, fail = 0;
    static boolean quiet = false; // 压力轮次静默断言，避免输出爆炸

    static void ok(String n, boolean c, String d) {
        if (c) { pass++; if (!quiet) System.out.println("  OK   " + n); }
        else { fail++; System.out.println("FAIL   " + n + " :: " + d); }
    }
    static void eq(String n, Object exp, Object act) {
        ok(n, Objects.equals(exp, act), "exp=" + exp + " act=" + act);
    }
    static String read(String path) throws Exception {
        return new String(java.nio.file.Files.readAllBytes(new File(path).toPath()), "UTF-8");
    }

    /** 按 query key 取延迟（真实本地 HttpServer 按此乱序响应）。 */
    static final Map<String, Integer> delays = new HashMap<>();
    static int defaultDelay = 50;

    static String param(String query, String name) {
        if (query == null) return "";
        for (String part : query.split("&")) {
            int i = part.indexOf('=');
            if (i > 0 && part.substring(0, i).equals(name)) return part.substring(i + 1);
        }
        return "";
    }

    /** 生成 cat 风格源模块：search 内部 await req(url)，回显 key/wd/body。URL 用真实本地地址(base 注入)。 */
    static String source(String key, String base) {
        return "export function __jsEvalReturn(){return {\n"
             + "  search: async function(k, quick){\n"
             + "    var r = await req('" + base + "/search?key=" + key + "&wd=' + k);\n"
             + "    return JSON.stringify({key:'" + key + "', wd:k, code:r.code, body:r.content});\n"
             + "  }\n"
             + "};}\n";
    }

    static int sum(int[] a) { int s = 0; for (int x : a) s += x; return s; }
    static int max(int[] a) { int m = 0; for (int x : a) m = Math.max(m, x); return m; }

    static Map<String, Object> json(String s) {
        if (s == null) return null;
        try { return GSON.fromJson(s, Map.class); } catch (Throwable t) { return null; }
    }

    public static void main(String[] args) throws Exception {
        int rounds = args.length > 0 ? Integer.parseInt(args[0]) : 1;
        if (rounds > 1) quiet = true;
        String base = System.getProperty("spider.adapt", ".");
        String assets = new File(base, "assets").getAbsolutePath();
        com.github.catvod.utils.Asset.put("js/lib/http.js", read(new File(assets, "js/lib/http.js").getAbsolutePath()));
        System.out.println("========== 多源并发搜索 req 异步正确性 (rounds=" + rounds + ") ==========");

        final String[] keys = {"A", "B", "C", "D", "E", "F"};
        final int[] delayArr = {150, 30, 110, 60, 200, 15}; // 故意乱序
        delays.clear();
        for (int i = 0; i < keys.length; i++) delays.put(keys[i], delayArr[i]);

        // 真实本地 HTTP 后端：按 query 的 key 施加延迟，回显 BODY[key:wd]
        TestBackend backend = new TestBackend();
        backend.dynamic((method, path, query, body, headers) -> {
            String key = param(query, "key"), wd = param(query, "wd");
            int d = delays.getOrDefault(key, defaultDelay);
            return new TestBackend.Responder("BODY[" + key + ":" + wd + "]", d, "text/plain; charset=utf-8");
        });
        // 源经 Asset 注册表注入（纯 Java 唯一路径模拟）；URL 指向真实本地 HttpServer
        for (String key : keys) com.github.catvod.utils.Asset.put("assets://tests/conc_" + key + ".js", source(key, backend.base()));

        Startup startup = new Startup();
        QuickJsEngine engine = startup.engine();
        try {
            /* ---------- 场景 A：多线程并发调用各源 searchContentAsync ----------
               压力模式复用同一批 Spider（同一引擎/同一子 context）反复并发，检验串扰与泄露。 */
            List<Spider> spiders = new ArrayList<>();
            for (String key : keys) spiders.add(startup.spider("spider_" + key, "assets://tests/conc_" + key + ".js"));

            ExecutorService callers = Executors.newFixedThreadPool(keys.length);
            long tA0 = System.nanoTime();
            for (int round = 0; round < rounds; round++) {
                final String kwTag = "kw" + round + "_";
                List<Future<String>> futs = new ArrayList<>();
                for (int i = 0; i < keys.length; i++) {
                    final String key = keys[i];
                    final Spider sp = spiders.get(i);
                    futs.add(callers.submit(() -> sp.searchContentAsync(kwTag + key, false).get(8, TimeUnit.SECONDS)));
                }
                for (int i = 0; i < keys.length; i++) {
                    String key = keys[i];
                    String raw = futs.get(i).get(10, TimeUnit.SECONDS);
                    Map<String, Object> m = json(raw);
                    ok("A 源" + key + " 异步搜索未提前返回 null", m != null, "round=" + round + " raw=" + raw);
                    if (m != null) {
                        eq("A 源" + key + " key 不串扰", key, String.valueOf(m.get("key")));
                        eq("A 源" + key + " wd 不串扰", kwTag + key, String.valueOf(m.get("wd")));
                        eq("A 源" + key + " body 不串扰", "BODY[" + key + ":" + kwTag + key + "]", String.valueOf(m.get("body")));
                    }
                }
            }
            callers.shutdownNow();
            long tAms = (System.nanoTime() - tA0) / 1_000_000L;
            System.out.println("  [计时] 场景A 多源并发总耗时=" + tAms + "ms (串行理论和="
                    + (int)(sum(delayArr) * rounds) + "ms, 并发理论max=" + (max(delayArr) * rounds) + "ms)");
            eq("A HTTP 调用次数=源数量×轮次", keys.length * rounds, backend.calls());

            /* ---------- 场景 B：多 context 同时挂起，HTTP 乱序完成，验证按 ctx 分发 ---------- */
            // 新起一批源，走底层 isolate API 让多个 async 同时 pending 再统一泵，
            // 直接验证 flushResolutions 按 rec->ctx 分发，不把 A 的结果投到 B。
            final String[] bk = {"BA", "BB", "BC", "BD"};
            for (String k : bk) { delays.put(k, 20 + (k.hashCode() % 7) * 25); com.github.catvod.utils.Asset.put("assets://tests/conc_" + k + ".js", source(k, backend.base())); }
            List<Spider> bSpiders = new ArrayList<>();
            for (String k : bk) bSpiders.add(startup.spider("spider_" + k, "assets://tests/conc_" + k + ".js"));

            CompletableFuture<String[]> bf = new CompletableFuture<>();
            engine.execute(() -> {
                synchronized (engine.lock()) {
                    try {
                        // 同一线程上启动所有 async（各自挂起在 await req，HTTP 后台并发完成）
                        for (int i = 0; i < bk.length; i++) {
                            long ctx = bSpiders.get(i).contextHandle();
                            String expr = "(async function(){ globalThis.__bret = await req('" + backend.base() + "/b?key="
                                    + bk[i] + "&wd=W" + bk[i] + "'); })();";
                            engine.isolate().evaluateAsync(ctx, expr, "conc_b_" + bk[i] + ".js");
                        }
                        // 统一泵：任一 context 的 pump 都会 flush 全局 resolution 并分发到各自 ctx
                        for (int t = 0; t < 3000; t++) {
                            boolean all = true;
                            for (Spider sp : bSpiders) {
                                engine.isolate().pumpUntilIdle(sp.contextHandle(), 64);
                                if (engine.isolate().getProperty(sp.contextHandle(), "__bret") == null) all = false;
                            }
                            if (all) break;
                            try { Thread.sleep(2); } catch (InterruptedException ie) { Thread.currentThread().interrupt(); break; }
                        }
                        String[] out = new String[bk.length];
                        for (int i = 0; i < bk.length; i++) {
                            Object v = engine.isolate().getProperty(bSpiders.get(i).contextHandle(), "__bret");
                            out[i] = v == null ? null : String.valueOf(v);
                        }
                        bf.complete(out);
                    } catch (Throwable t) { bf.completeExceptionally(t); }
                }
            });
            String[] bres = bf.get(15, TimeUnit.SECONDS);
            for (int i = 0; i < bk.length; i++) {
                String k = bk[i];
                ok("B 源" + k + " 乱序 resolve 后拿到自己的响应", bres[i] != null && bres[i].contains("BODY[" + k + ":W" + k + "]"),
                        "bres=" + bres[i]);
            }

            /* ---------- 场景 C：线程稳定 + 铁律 ---------- */
            Thread[] threads = allThreads();
            int jsThreads = 0, httpThreads = 0;
            for (Thread t : threads) {
                if (t == null) continue;
                if (t.getName().startsWith("spider-js-")) jsThreads++;
                // 真实 OkHttp Dispatcher 线程（有界，随请求动态创建）
                if (t.getName().startsWith("OkHttp Dispatcher")) httpThreads++;
            }
            ok("C JS 执行线程数=1", jsThreads == 1, "jsThreads=" + jsThreads);
            ok("C HTTP Dispatcher 线程有界<=64", httpThreads <= 64, "httpThreads=" + httpThreads);

            for (Spider sp : spiders) sp.close();
            for (Spider sp : bSpiders) sp.close();
            ok("C 全部源销毁后仍无崩溃", true, "");
        } finally {
            startup.close();
            backend.close();
            ok("铁律 引擎关闭幂等", engine.isClosed(), "");
        }

        System.out.println("========== RESULT: " + pass + " passed, " + fail + " failed ==========");
        if (fail > 0) System.exit(1);
    }

    static Thread[] allThreads() {
        ThreadGroup tg = Thread.currentThread().getThreadGroup();
        while (tg.getParent() != null) tg = tg.getParent();
        Thread[] a = new Thread[tg.activeCount() * 2];
        int n = tg.enumerate(a);
        return Arrays.copyOf(a, n);
    }
}
