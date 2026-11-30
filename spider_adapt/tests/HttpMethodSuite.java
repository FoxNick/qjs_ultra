import com.whl.quickjs.binding.Connect;
import com.whl.quickjs.spider.Startup;
import com.whl.quickjs.spider.crawler.Spider;
import com.whl.quickjs.spider.engine.QuickJsEngine;

import java.io.File;
import java.util.*;
import java.util.concurrent.*;

/**
 * 标准 HTTP 方法自动识别验证：
 *  - normalizeMethod 归一化（大小写/别名/空白/未知回落）
 *  - Connect.request 直接发包：PUT/DELETE/PATCH/OPTIONS/HEAD/自定义方法按真实方法抵达 server
 *  - JS req() 完整注入链路：真源里指定方法不再降级为 GET
 *  - 未指定 method 仍为 GET（原版语义不变）
 */
public class HttpMethodSuite {
    static { System.loadLibrary("qjsiso"); }
    static int pass = 0, fail = 0;
    static void ok(String n, boolean c, String d) {
        if (c) { pass++; System.out.println("  OK   " + n); }
        else { fail++; System.out.println("FAIL   " + n + " :: " + d); }
    }
    static void eq(String n, Object exp, Object act) { ok(n, Objects.equals(exp, act), "exp=" + exp + " act=" + act); }
    static String read(String p) throws Exception {
        return new String(java.nio.file.Files.readAllBytes(new File(p).toPath()), "UTF-8");
    }

    /** JS 源：每个方法经 req 发出，回显 server 捕获到的真实 method。 */
    static String source(String base) {
        return "export function __jsEvalReturn(){return {\n"
             + "  call: async function(m, bodyOpt){\n"
             + "    var opt = {method:m, timeout:5000, promise:true};\n"
             + "    if (bodyOpt) { opt.data={k:'v'}; opt.postType='form'; }\n"
             + "    var r = await req('" + base + "/m', opt);\n"
             + "    return r.content;\n"
             + "  },\n"
             + "  noMethod: async function(){\n"
             + "    var r = await req('" + base + "/m', {promise:true});\n"
             + "    return r.content;\n"
             + "  }\n"
             + "};}\n";
    }

    public static void main(String[] args) throws Exception {
        String base = System.getProperty("spider.adapt", ".");
        String assets = new File(base, "assets").getAbsolutePath();
        System.out.println("========== 标准 HTTP 方法自动识别 验证 ==========");

        /* ---- A. normalizeMethod 归一化（纯 Java）---- */
        eq("A1 小写 get→GET", "GET", Connect.normalizeMethod("get"));
        eq("A2 混合大小写 Post→POST", "POST", Connect.normalizeMethod("PoSt"));
        eq("A3 大写 PUT 不变", "PUT", Connect.normalizeMethod("PUT"));
        eq("A4 别名 header→HEAD", "HEAD", Connect.normalizeMethod("header"));
        eq("A5 别名 del→DELETE", "DELETE", Connect.normalizeMethod("del"));
        eq("A6 别名 remove→DELETE", "DELETE", Connect.normalizeMethod("remove"));
        eq("A7 自定义方法大写 PROPFIND", "PROPFIND", Connect.normalizeMethod("propfind"));
        eq("A8 空白回落 GET", "GET", Connect.normalizeMethod("  "));
        eq("A9 null 回落 GET", "GET", Connect.normalizeMethod(null));
        eq("A10 首尾空格裁剪", "PATCH", Connect.normalizeMethod("  patch  "));

        /* ---- B. Connect.request 直接发包，验证真实方法抵达 server ---- */
        TestBackend backend = new TestBackend();
        backend.dynamic((method, path, query, body, headers) -> new TestBackend.Responder(
                method, 0, "text/plain; charset=utf-8"));
        try {
            String[][] cases = {
                    {"PUT", "PUT"}, {"put", "PUT"},
                    {"DELETE", "DELETE"}, {"del", "DELETE"},
                    {"PATCH", "PATCH"}, {"OPTIONS", "OPTIONS"},
                    {"HEAD", "HEAD"}, {"header", "HEAD"},
                    {"PROPFIND", "PROPFIND"}, {"get", "GET"},
            };
            for (int i = 0; i < cases.length; i++) {
                String in = cases[i][0], expect = cases[i][1];
                Map<String, Object> opt = new LinkedHashMap<>();
                opt.put("method", in);
                opt.put("timeout", 5000);
                Map<String, Object> resp = Connect.request(backend.base() + "/m", opt);
                TestBackend.Captured cap = backend.last();
                ok("B" + (i + 1) + " method=" + in + " 真实发包为 " + expect,
                        cap != null && expect.equals(cap.method) && resp != null && resp.get("ok") == Boolean.TRUE,
                        "cap=" + (cap == null ? "null" : cap.method) + " resp=" + resp);
            }
            // 未指定 method → GET（原版语义）
            Map<String, Object> d = new LinkedHashMap<>();
            d.put("timeout", 5000);
            Connect.request(backend.base() + "/m", d);
            eq("B11 未指定 method 仍为 GET", "GET", backend.last().method);
            // 带 data 但未指定 method 仍是 GET（用户选择：保留原版语义，不自动推断 POST）
            d.put("data", java.util.Collections.singletonMap("k", "v"));
            Connect.request(backend.base() + "/m", d);
            eq("B12 带 data 未指定 method 仍 GET", "GET", backend.last().method);
        } finally {
            backend.close();
        }

        /* ---- C. JS req() 完整注入链路：真源指定方法按真实方法发包 ---- */
        TestBackend jsBackend = new TestBackend();
        jsBackend.dynamic((method, path, query, body, headers) -> new TestBackend.Responder(
                method, 0, "text/plain; charset=utf-8"));
        com.github.catvod.utils.Asset.put("js/lib/http.js", read(new File(assets, "js/lib/http.js").getAbsolutePath()));
        com.github.catvod.utils.Asset.put("assets://tests/httpmethod.js", source(jsBackend.base()));
        Startup startup = new Startup();
        QuickJsEngine engine = startup.engine();
        try {
            Spider sp = startup.spider("hm", "assets://tests/httpmethod.js");
            String[][] jsCases = {
                    {"PUT", "PUT"}, {"DELETE", "DELETE"}, {"PATCH", "PATCH"},
                    {"OPTIONS", "OPTIONS"}, {"del", "DELETE"},
            };
            for (int i = 0; i < jsCases.length; i++) {
                String in = jsCases[i][0], expect = jsCases[i][1];
                Object v = callJS(engine, sp, "call", "\"" + in + "\", false");
                TestBackend.Captured cap = jsBackend.last();
                ok("C" + (i + 1) + " JS req(method=" + in + ")→" + expect,
                        expect.equals(String.valueOf(v)) && cap != null && expect.equals(cap.method),
                        "ret=" + v + " cap=" + (cap == null ? "null" : cap.method));
            }
            // JS 带 body 的 PUT：验证 body 正常且方法不被降级
            Object pv = callJS(engine, sp, "call", "\"PUT\", true");
            TestBackend.Captured pcap = jsBackend.last();
            ok("C6 JS req PUT 带 form body 方法仍 PUT",
                    "PUT".equals(String.valueOf(pv)) && pcap != null && "PUT".equals(pcap.method)
                            && new String(pcap.body, java.nio.charset.StandardCharsets.UTF_8).contains("k=v"),
                    "ret=" + pv + " cap=" + (pcap == null ? "null" : pcap.method)
                            + " body=" + (pcap == null ? "" : new String(pcap.body, java.nio.charset.StandardCharsets.UTF_8)));
            Object nv = callJS(engine, sp, "noMethod", "");
            ok("C7 JS req 未指定 method 仍 GET", "GET".equals(String.valueOf(nv)) && "GET".equals(jsBackend.last().method),
                    "ret=" + nv);
            sp.close();
        } finally {
            startup.close();
            jsBackend.close();
        }

        System.out.println("========== RESULT: " + pass + " passed, " + fail + " failed ==========");
        if (fail > 0) System.exit(1);
    }

    static Object callJS(QuickJsEngine engine, Spider sp, String fn, String args) throws Exception {
        CompletableFuture<Object> f = new CompletableFuture<>();
        engine.execute(() -> {
            synchronized (engine.lock()) {
                try {
                    Object v = engine.callAsyncInline(sp.contextHandle(),
                            "globalThis.__spider_ret = await globalThis.__JS_SPIDER__." + fn + "(" + args + ");", fn, 5000);
                    f.complete(v);
                } catch (Throwable t) { f.completeExceptionally(t); }
            }
        });
        return f.get(10, TimeUnit.SECONDS);
    }
}
