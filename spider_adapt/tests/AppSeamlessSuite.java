import androidx.annotation.Keep;
import com.whl.quickjs.binding.Connect;
import com.whl.quickjs.spider.Startup;
import com.whl.quickjs.spider.engine.QuickJsEngine;
import com.whl.quickjs.wrapper.Function;

import java.io.File;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.util.Map;
import java.util.Objects;
import java.util.concurrent.CompletableFuture;
import com.sun.net.httpserver.HttpServer;

/**
 * app 无缝衔接验证（原版结构 + 真实后端 + 零自造类）：
 * <ul>
 *   <li>app 零配置：new Startup() / new Startup(hostObjects) 直接可用；</li>
 *   <li>http.js 从 Asset.read("js/lib/http.js") 原版路径自动装载；</li>
 *   <li>hostObjects 覆盖默认函数、追加新函数，走父上下文共享注入；</li>
 *   <li>零配置构造能创建/销毁子 context 并正常 close（不崩、不泄露）；</li>
 *   <li>真实 OkHttp 发包：GET + 二进制 POST 回环（Connect.request 直连）。</li>
 * </ul>
 */
public class AppSeamlessSuite {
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
    static int toInt(Object v) {
        if (v instanceof Number) return ((Number) v).intValue();
        try { return Integer.parseInt(String.valueOf(v)); } catch (Throwable t) { return -1; }
    }
    static String read(String p) throws Exception {
        return new String(java.nio.file.Files.readAllBytes(new File(p).toPath()), "UTF-8");
    }

    /** app 自定义宿主对象：验证零配置构造下 hostObjects 仍被安装。 */
    public static final class AppHost {
        @Keep @Function public String appMark() { return "seamless-ok"; }
        @Keep @Function public String md5X(String text) { return "APP:" + text; }
    }

    public static void main(String[] args) throws Exception {
        String base = System.getProperty("spider.adapt", ".");
        String assets = new File(base, "assets").getAbsolutePath();
        System.out.println("========== app 无缝衔接 (AppSeamlessSuite) ==========");

        // http.js 按原版 Asset.read 路径装载（纯 Java 端唯一路径模拟）
        com.github.catvod.utils.Asset.put("js/lib/http.js", read(new File(assets, "js/lib/http.js").getAbsolutePath()));

        /* ---- 1. app 零配置：无参构造直接可用 ---- */
        Startup zero = new Startup();
        long c1 = zero.engine().createSourceContext();
        ok("零配置引擎能创建子 context", c1 > 0);
        zero.engine().destroySourceContext(c1);
        eq("零配置 http.js 从 Asset 自动装载(req)", "function",
                String.valueOf(zero.engine().isolate().evaluate(zero.engine().parentContext(), "typeof req;", "seamless-js.js")));
        zero.close();

        /* ---- 2. 零配置 + hostObjects：覆盖默认 md5X、追加 appMark ---- */
        Startup withHost = new Startup(new Object[]{ new AppHost() });
        QuickJsEngine he = withHost.engine();
        eq("app 自定义宿主函数在零配置下已安装", "seamless-ok",
                String.valueOf(he.isolate().evaluate(he.parentContext(), "appMark();", "seamless.js")));
        eq("app 覆盖默认 md5X", "APP:xyz",
                String.valueOf(he.isolate().evaluate(he.parentContext(), "md5X('xyz');", "seamless.js")));
        withHost.close();

        /* ---- 3. 真实后端发包：GET + 二进制 POST 回环（Connect 直连 OkHttp） ---- */
        final byte[] echo = new byte[]{0x01, (byte) 0xFF, 0x7F, 0x00};
        HttpServer server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        final boolean[] gotBinary = {false};
        server.createContext("/get", ex -> {
            byte[] body = "HELLO-OKHTTP3".getBytes(StandardCharsets.UTF_8);
            ex.getResponseHeaders().add("Content-Type", "text/plain; charset=utf-8");
            ex.sendResponseHeaders(200, body.length);
            ex.getResponseBody().write(body);
            ex.close();
        });
        server.createContext("/post", ex -> {
            java.io.ByteArrayOutputStream bos = new java.io.ByteArrayOutputStream();
            byte[] buf = new byte[256]; int n;
            while ((n = ex.getRequestBody().read(buf)) > 0) bos.write(buf, 0, n);
            byte[] got = bos.toByteArray();
            gotBinary[0] = java.util.Arrays.equals(got, echo);
            ex.sendResponseHeaders(200, got.length);
            ex.getResponseBody().write(got);
            ex.close();
        });
        server.start();
        try {
            String baseUrl = "http://127.0.0.1:" + server.getAddress().getPort();
            Map<String, Object> getResp = Connect.request(baseUrl + "/get", null);
            eq("真实后端 GET 发包 code=200", 200, toInt(getResp.get("code")));
            eq("真实后端 GET content 正确", "HELLO-OKHTTP3", String.valueOf(getResp.get("content")));

            Map<String, Object> postOpt = new java.util.LinkedHashMap<>();
            postOpt.put("method", "post");
            postOpt.put("body", echo);
            Map<String, Object> postResp = Connect.request(baseUrl + "/post", postOpt);
            ok("真实后端二进制 POST 服务端按字节收到", gotBinary[0]);
            Object pc = postResp.get("content");
            ok("真实后端 POST buffer0 content 非空", pc != null && !String.valueOf(pc).isEmpty());
        } finally {
            server.stop(0);
        }

        System.out.println("========== 结果: PASS=" + pass + " FAIL=" + fail + " ==========");
        if (fail > 0) System.exit(1);
    }
}
