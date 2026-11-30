import com.whl.quickjs.spider.Startup;
import com.whl.quickjs.spider.crawler.Spider;
import com.whl.quickjs.spider.engine.QuickJsEngine;
import com.google.gson.Gson;

import java.io.File;
import java.util.*;
import java.util.concurrent.*;

/**
 * http.js 改造验证：用 req 作为统一异步入口，通过 options 配置请求。
 * 覆盖：options 透传（method/headers/data/timeout/promise）、complete 回调、
 *       别名等价（req/reqAsync/httpAsync/http）、返回结构兼容字段。
 */
public class HttpConfigSuite {
    static { System.loadLibrary("qjsiso"); }
    static final Gson GSON = new Gson();
    static int pass = 0, fail = 0;
    static void ok(String n, boolean c, String d) {
        if (c) { pass++; System.out.println("  OK   " + n); }
        else { fail++; System.out.println("FAIL   " + n + " :: " + d); }
    }
    static void eq(String n, Object exp, Object act) { ok(n, Objects.equals(exp, act), "exp=" + exp + " act=" + act); }
    static String read(String p) throws Exception {
        return new String(java.nio.file.Files.readAllBytes(new File(p).toPath()), "UTF-8");
    }

    /** 源：search 用完整 options；cfgTest 验证别名/complete/返回字段。URL 用真实本地地址（base 注入）。 */
    static String source(String base) {
        return "export function __jsEvalReturn(){return {\n"
             + "  search: async function(k, quick){\n"
             + "    var r = await req('" + base + "/search?wd='+k, {method:'POST', postType:'form',\n"
             + "        headers:{'X-T':'v1'}, data:{q:k}, timeout:5000, promise:true});\n"
             + "    return JSON.stringify({content:r.content, code:r.code, status:r.status, ok:r.ok, text:r.text});\n"
             + "  },\n"
             + "  aliases: async function(){\n"
             + "    var a = await reqAsync('" + base + "/a', {method:'GET'});\n"
             + "    var b = await httpAsync('" + base + "/b', {method:'GET'});\n"
             + "    var c = await http('" + base + "/c', {method:'GET'});\n"
             + "    return JSON.stringify({a:a.content, b:b.content, c:c.content});\n"
             + "  },\n"
             + "  complete: async function(){\n"
             + "    globalThis.__done = false;\n"
             + "    var p = req('" + base + "/cb', {method:'GET', complete:function(resp, err){\n"
             + "        globalThis.__done = (resp && resp.code===200 && !err);\n"
             + "    }});\n"
             + "    await p;\n"
             + "    // complete 经 .then 挂在同一个 Promise 上，注册早于本 await，故此时已执行\n"
             + "    return JSON.stringify({done:globalThis.__done});\n"
             + "  }\n"
             + "};}\n";
    }

    static Map<String, Object> json(String s) {
        if (s == null) return null;
        try { return GSON.fromJson(s, Map.class); } catch (Throwable t) { return null; }
    }

    public static void main(String[] args) throws Exception {
        String base = System.getProperty("spider.adapt", ".");
        String assets = new File(base, "assets").getAbsolutePath();
        System.out.println("========== http.js 用 req 配置异步请求 验证 ==========");

        // 真实本地 HTTP 后端：动态回显请求 method（验证透传），25ms 延迟模拟异步
        TestBackend backend = new TestBackend();
        backend.dynamic((method, path, query, body, headers) -> new TestBackend.Responder(
                "{\"echo\":\"" + method + "\"}", 25, "application/json; charset=utf-8"));
        com.github.catvod.utils.Asset.put("js/lib/http.js", read(new File(assets, "js/lib/http.js").getAbsolutePath()));
        com.github.catvod.utils.Asset.put("assets://tests/httpcfg.js", source(backend.base()));
        Startup startup = new Startup();
        QuickJsEngine engine = startup.engine();
        try {
            Spider sp = startup.spider("cfg", "assets://tests/httpcfg.js");

            /* 1) options 透传 + 返回结构兼容字段 */
            String raw = sp.searchContentAsync("hello", false).get(10, TimeUnit.SECONDS);
            Map<String, Object> m = json(raw);
            ok("1 search 异步返回非空", m != null, "raw=" + raw);
            if (m != null) {
                eq("1 content 字段", "{\"echo\":\"POST\"}", String.valueOf(m.get("content")));
                eq("1 code 字段", 200.0, ((Number) m.get("code")).doubleValue());
                eq("1 status 字段", 200.0, ((Number) m.get("status")).doubleValue());
                eq("1 ok 字段", Boolean.TRUE, m.get("ok"));
                eq("1 text 字段(真实后端=响应体)", "{\"echo\":\"POST\"}", String.valueOf(m.get("text")));
            }
            TestBackend.Captured cap = backend.last();
            ok("2 真实请求抵达本地 server", cap != null, "cap=" + cap);
            if (cap != null) {
                eq("2 method 透传到真实请求", "POST", cap.method);
                // OkHttp 规范化 header 名为 X-t 小写形式
                ok("2 headers 透传(Map)", "v1".equalsIgnoreCase(cap.headers.get("X-t")) || "v1".equalsIgnoreCase(cap.headers.get("X-T")), "headers=" + cap.headers);
                ok("2 query 透传 wd=hello", "wd=hello".equals(cap.query), "query=" + cap.query);
                ok("2 form body 抵达 server", new String(cap.body, java.nio.charset.StandardCharsets.UTF_8).contains("q=hello"),
                        "body=" + new String(cap.body, java.nio.charset.StandardCharsets.UTF_8));
            }

            /* 3) 别名等价（直接用底层 callAsyncInline 调 aliases） */
            CompletableFuture<String> af = new CompletableFuture<>();
            engine.execute(() -> {
                synchronized (engine.lock()) {
                    try {
                        Object v = engine.callAsyncInline(sp.contextHandle(),
                                "globalThis.__spider_ret = await globalThis.__JS_SPIDER__.aliases();", "aliases", 5000);
                        af.complete(String.valueOf(v));
                    } catch (Throwable t) { af.completeExceptionally(t); }
                }
            });
            Map<String, Object> am = json(af.get(10, TimeUnit.SECONDS));
            ok("3 reqAsync/httpAsync/http 别名均异步可用", am != null, "raw=" + am);
            if (am != null) {
                eq("3 reqAsync 结果", "{\"echo\":\"GET\"}", String.valueOf(am.get("a")));
                eq("3 httpAsync 结果", "{\"echo\":\"GET\"}", String.valueOf(am.get("b")));
                eq("3 http 结果", "{\"echo\":\"GET\"}", String.valueOf(am.get("c")));
            }

            /* 4) complete 回调 */
            CompletableFuture<String> cf = new CompletableFuture<>();
            engine.execute(() -> {
                synchronized (engine.lock()) {
                    try {
                        Object v = engine.callAsyncInline(sp.contextHandle(),
                                "globalThis.__spider_ret = await globalThis.__JS_SPIDER__.complete();", "complete", 5000);
                        cf.complete(String.valueOf(v));
                    } catch (Throwable t) { cf.completeExceptionally(t); }
                }
            });
            Map<String, Object> cm = json(cf.get(10, TimeUnit.SECONDS));
            ok("4 complete 回调被执行", cm != null && Boolean.TRUE.equals(cm.get("done")), "raw=" + cm);

            sp.close();
        } finally {
            startup.close();
            backend.close();
        }
        System.out.println("========== RESULT: " + pass + " passed, " + fail + " failed ==========");
        if (fail > 0) System.exit(1);
    }
}
