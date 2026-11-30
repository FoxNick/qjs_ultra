import com.whl.quickjs.binding.Connect;
import com.whl.quickjs.wrapper.Function;
import com.whl.quickjs.spider.Startup;
import com.whl.quickjs.spider.engine.QuickJsEngine;
import androidx.annotation.Keep;

import java.io.File;
import java.util.*;
import java.util.concurrent.CompletableFuture;

/**
 * binding 宿主层功能套件（原版结构 + 真实后端）：
 *  <li>注入体系归属 com.whl.quickjs.binding；</li>
 *  <li>app 可覆盖：自定义 @Function 对象覆盖同名默认函数、追加新函数，走父上下文共享注入；</li>
 *  <li>二进制 POST：byte[]/List body 归一化、请求方式/参数/结果与原版一致，byte 经真实
 *      OkHttp 发到本地 HttpServer 后按字节无损回读。</li>
 */
public class BindingHostSuite {
    static { System.loadLibrary("qjsiso"); }
    static int pass = 0, fail = 0;

    static void ok(String name, boolean cond) { ok(name, cond, ""); }
    static void ok(String name, boolean cond, String detail) {
        if (cond) { pass++; System.out.println("  OK   " + name); }
        else { fail++; System.out.println("FAIL   " + name + " :: " + detail); }
    }
    static void eq(String name, Object expect, Object actual) {
        ok(name, Objects.equals(expect, actual), "expect=" + expect + " actual=" + actual);
    }
    static String read(String p) throws Exception {
        return new String(java.nio.file.Files.readAllBytes(new File(p).toPath()), "UTF-8");
    }

    /** app 自定义宿主对象：覆盖默认 md5X，追加 appOnly。 */
    public static final class AppHost {
        @Keep @Function public String md5X(String text) { return "APP:" + text; }
        @Keep @Function public int appOnly(int a, int b) { return a + b + 100; }
    }

    public static void main(String[] args) throws Exception {
        String base = System.getProperty("spider.adapt", ".");
        System.out.println("========== binding 宿主层 (BindingHostSuite) ==========");

        /* ---------- 1. 类归属：binding 包就位 ---------- */
        ok("Connect 在 binding 包", "com.whl.quickjs.binding".equals(Connect.class.getPackage().getName()));

        /* ---------- 2. app 可覆盖 + 父上下文共享注入 ---------- */
        com.github.catvod.utils.Asset.put("js/lib/http.js", read(new File(base, "assets/js/lib/http.js").getAbsolutePath()));
        Startup st = new Startup(new Object[]{ new AppHost() });
        QuickJsEngine engine = st.engine();
        long ctx = engine.parentContext();
        try {
            eq("app 覆盖同名函数 md5X", "APP:xyz", String.valueOf(engine.isolate().evaluate(ctx, "md5X('xyz');", "ov.js")));
            eq("app 追加新函数 appOnly", 115L, toLong(engine.isolate().evaluate(ctx, "appOnly(5,10);", "ov.js")));
            Object def = engine.isolate().evaluate(ctx, "typeof pdfh;", "ov.js");
            eq("未覆盖的默认函数仍保留", "function", String.valueOf(def));
        } finally {
            st.close();
        }

        /* ---------- 3. 二进制 POST：请求方式/参数/结果一致 ---------- */
        byte[] bin = new byte[]{0x01, (byte)0xFF, 0x10, 0x00};
        Map<String, Object> opt = new LinkedHashMap<>();
        opt.put("method", "post");
        opt.put("postType", "binary");
        opt.put("body", bin);
        byte[] got = Connect.binaryBody(opt);
        ok("binaryBody 识别 byte[] 且字节无损", got != null && Arrays.equals(bin, got), "got=" + Arrays.toString(got));
        ok("isBinaryPost 判定为真", Connect.isBinaryPost(opt));
        Map<String, Object> norm = Connect.normalizePostBody(opt);
        ok("normalizePostBody 保留二进制 body", Arrays.equals(bin, Connect.binaryBody(norm)));

        Map<String, Object> opt2 = new LinkedHashMap<>();
        opt2.put("method", "post");
        opt2.put("body", Arrays.asList(1, 255, 16, 0));
        ok("binaryBody 识别 List<Integer>", Arrays.equals(bin, Connect.binaryBody(opt2)));

        Map<String, Object> mGet = new LinkedHashMap<>();
        eq("默认 method=get", "get", Connect.getMethod(mGet));
        mGet.put("method", "HEAD");
        eq("method 大小写无关", "HEAD", Connect.getMethod(mGet));
        eq("默认 postType=json", "json", Connect.getPostType(new LinkedHashMap<>()));
        eq("默认 timeout=10000", 10000, Connect.getTimeout(new LinkedHashMap<>()));
        eq("默认 redirect=true", true, Connect.isRedirect(new LinkedHashMap<>()));
        eq("默认 buffer=0", 0, Connect.getBuffer(new LinkedHashMap<>()));

        byte[] respBody = "hello".getBytes("UTF-8");
        Map<String, Object> b0 = Connect.success(opt, 200, Collections.singletonMap("X", "1"), respBody);
        eq("buffer0 content 为字符串", "hello", b0.get("content"));
        eq("buffer0 code=200", 200, b0.get("code"));
        ok("buffer0 ok=true", Boolean.TRUE.equals(b0.get("ok")));
        Map<String, Object> optB1 = new LinkedHashMap<>(); optB1.put("buffer", 1);
        Map<String, Object> b1 = Connect.success(optB1, 200, null, respBody);
        ok("buffer1 content 为字节列表(0-255)", b1.get("content") instanceof List && bytesToList(respBody).equals(b1.get("content")));
        Map<String, Object> optB2 = new LinkedHashMap<>(); optB2.put("buffer", 2);
        Map<String, Object> b2 = Connect.success(optB2, 200, null, respBody);
        ok("buffer2 content 为 base64", b2.get("content") instanceof String && !((String) b2.get("content")).isEmpty());

        /* ---------- 4+5. 端到端：经真实 OkHttp 发二进制 POST 到本地 server 并回读 ---------- */
        final byte[][] received = new byte[1][];
        TestBackend backend = new TestBackend();
        backend.dynamic((method, path, query, body, headers) -> {
            received[0] = body;
            return new TestBackend.Responder("OK".getBytes(java.nio.charset.StandardCharsets.UTF_8), 0, "text/plain");
        });
        try {
            Map<String, Object> binOpt = new LinkedHashMap<>();
            binOpt.put("method", "post");
            binOpt.put("postType", "binary");
            binOpt.put("body", bin);
            binOpt.put("buffer", 0);
            Map<String, Object> resp = Connect.request(backend.base() + "/bin", binOpt);
            eq("真实后端二进制 POST HTTP 200", 200, resp.get("code"));
            ok("服务端按字节收到 body 无损", Arrays.equals(bin, received[0]),
                    "recv=" + Arrays.toString(received[0]));
            TestBackend.Captured cap = backend.last();
            eq("真实请求 method=post", "POST", cap.method);
        } finally {
            backend.close();
        }

        System.out.println("========== RESULT: " + pass + " passed, " + fail + " failed ==========");
        if (fail > 0) System.exit(1);
    }

    static List<Integer> bytesToList(byte[] b) {
        List<Integer> l = new ArrayList<>();
        for (byte x : b) l.add((int) x & 0xFF);
        return l;
    }

    static long toLong(Object v) {
        if (v instanceof Number) return ((Number) v).longValue();
        return Long.parseLong(String.valueOf(v));
    }
}
