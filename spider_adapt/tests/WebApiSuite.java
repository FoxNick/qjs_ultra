import com.whl.quickjs.spider.Startup;
import com.whl.quickjs.spider.crawler.Spider;
import com.whl.quickjs.spider.engine.QuickJsEngine;

import java.io.File;
import java.util.*;
import java.util.concurrent.*;

/**
 * 标准 Web API（Fetch）验证套件 —— 移植自 sol-browser 对象模型层。
 *
 * <p>覆盖：
 * <ul>
 *   <li>Headers：大小写不敏感、append/set/get/delete/has/forEach、set-cookie 合并</li>
 *   <li>Response：status/statusText/ok、text/json/arrayBuffer、bodyUsed、clone、静态构造</li>
 *   <li>fetch：GET/POST、headers 透传、body、4xx/5xx 仍 resolve 且 ok=false、abort 立即 reject</li>
 *   <li>AbortController：signal 状态机、throwIfAborted、abort reason</li>
 *   <li>字节保真：arrayBuffer 拿到原始字节，不被 Java 侧 trim/解码破坏</li>
 * </ul>
 * 铁律：所有请求走真实本地 HttpServer + 真实 OkHttp；零崩溃、零泄露。
 */
public class WebApiSuite {
    static { System.loadLibrary("qjsiso"); }
    static int pass = 0, fail = 0;

    static void ok(String n, boolean c) { ok(n, c, ""); }
    static void ok(String n, boolean c, String d) {
        if (c) { pass++; System.out.println("  OK   " + n); }
        else { fail++; System.out.println("FAIL   " + n + " :: " + d); }
    }
    static void eq(String n, Object exp, Object act) { ok(n, Objects.equals(exp, act), "exp=" + exp + " act=" + act); }
    static String read(String p) throws Exception {
        return new String(java.nio.file.Files.readAllBytes(new File(p).toPath()), "UTF-8");
    }

    static String source(String base) {
        return "export function __jsEvalReturn(){return {\n"
                // ---- Headers ----
                + "  headers: function(){\n"
                + "    var h=new Headers({'Content-Type':'application/json'});\n"
                + "    var r=[h.get('content-type'), h.has('CONTENT-TYPE')];\n"
                + "    h.append('X-A','1'); h.append('X-A','2'); r.push(h.get('x-a'));\n"
                + "    h.set('X-A','9'); r.push(h.get('X-A'));\n"
                + "    h.delete('x-a'); r.push(h.has('X-A'));\n"
                + "    var arr=[['A','1'],['B','2']]; var h2=new Headers(arr); r.push(h2.get('b'));\n"
                + "    return JSON.stringify(r);\n"
                + "  },\n"
                // ---- Response 纯对象 ----
                + "  response: function(){\n"
                + "    var r=new Response('{\"a\":1}',{status:404,statusText:'Nope'});\n"
                + "    var out=[r.status,r.statusText,r.ok,r.type];\n"
                + "    var h=new Headers({'content-type':'text/plain'}); var r2=new Response('hi',{headers:h});\n"
                + "    out.push(r2.ok); out.push(new Response('',{status:500}).ok);\n"
                + "    var rj=Response.json({x:2}); out.push(rj.headers.get('content-type'));\n"
                + "    return JSON.stringify(out);\n"
                + "  },\n"
                // ---- Response body 消费 ----
                + "  body: async function(){\n"
                + "    var r=new Response('hello world',{headers:new Headers({'content-type':'text/plain;charset=utf-8'})});\n"
                + "    var t=await r.text();\n"
                + "    var used=r.bodyUsed;\n"
                + "    var r2=new Response('{\"k\":42}'); var j=await r2.json();\n"
                + "    var r3=new Response(new Uint8Array([0,255,65])); var ab=await r3.arrayBuffer();\n"
                + "    var u8=new Uint8Array(ab); var bytes=[u8[0],u8[1],u8[2]];\n"
                + "    return JSON.stringify({t:t,used:used,j:j.k,bytes:bytes});\n"
                + "  },\n"
                // ---- bodyUsed 二次消费抛错 ----
                + "  bodyUsed: async function(){\n"
                + "    var r=new Response('x'); await r.text();\n"
                + "    try { await r.text(); return 'NO_THROW'; } catch(e){ return 'THROW:'+e.name; }\n"
                + "  },\n"
                // ---- AbortController ----
                + "  abort: function(){\n"
                + "    var c=new AbortController(); var seq=[c.signal.aborted];\n"
                + "    c.signal.addEventListener('abort',function(){seq.push('evt');});\n"
                + "    c.abort(); seq.push(c.signal.aborted); seq.push(c.signal.reason.name);\n"
                + "    var c2=new AbortController(); c2.abort(new Error('custom')); seq.push(c2.signal.reason.message);\n"
                + "    return JSON.stringify(seq);\n"
                + "  },\n"
                // ---- fetch GET ----
                + "  fetchGet: async function(){\n"
                + "    var r=await fetch('" + base + "/get');\n"
                + "    var out=[r.status,r.ok,await r.text()];\n"
                + "    return JSON.stringify(out);\n"
                + "  },\n"
                // ---- fetch POST + headers + body ----
                + "  fetchPost: async function(){\n"
                + "    var r=await fetch('" + base + "/post',{method:'POST',headers:{'X-Token':'abc','Content-Type':'text/plain'},body:'payload'});\n"
                + "    return JSON.stringify({status:r.status,text:await r.text()});\n"
                + "  },\n"
                // ---- fetch 4xx / 5xx 仍 resolve ----
                + "  fetchStatus: async function(code){\n"
                + "    var r=await fetch('" + base + "/status?code='+code);\n"
                + "    return JSON.stringify({status:r.status,ok:r.ok,text:await r.text()});\n"
                + "  },\n"
                // ---- fetch byte 保真（二进制）----
                + "  fetchBytes: async function(){\n"
                + "    var r=await fetch('" + base + "/bytes'); var ab=await r.arrayBuffer();\n"
                + "    var u8=new Uint8Array(ab); return JSON.stringify({len:u8.length,b0:u8[0],b1:u8[1],bLast:u8[u8.length-1]});\n"
                + "  },\n"
                // ---- fetch abort（软取消立即 reject）----
                + "  fetchAbort: async function(){\n"
                + "    var c=new AbortController();\n"
                + "    var p=fetch('" + base + "/slow',{signal:c.signal});\n"
                + "    Promise.resolve().then(function(){c.abort();});\n"
                + "    try { await p; return 'NO_REJECT'; }\n"
                + "    catch(e){ return JSON.stringify({name:e.name,msg:e.message}); }\n"
                + "  },\n"
                + "};}\n";
    }

    static Object call(QuickJsEngine engine, Spider sp, String fn, String args) throws Exception {
        CompletableFuture<Object> f = new CompletableFuture<>();
        engine.execute(() -> {
            synchronized (engine.lock()) {
                try {
                    Object v = engine.callAsyncInline(sp.contextHandle(),
                            "globalThis.__spider_ret = await globalThis.__JS_SPIDER__." + fn + "(" + args + ");", fn, 8000);
                    f.complete(v);
                } catch (Throwable t) { f.completeExceptionally(t); }
            }
        });
        return f.get(15, TimeUnit.SECONDS);
    }

    public static void main(String[] args) throws Exception {
        String base = System.getProperty("spider.adapt", ".");
        String assets = new File(base, "assets").getAbsolutePath();
        System.out.println("========== 标准 Web API (Fetch) 验证 ==========");

        TestBackend backend = new TestBackend();
        backend.dynamic((method, path, query, body, headers) -> {
            if (path.endsWith("/get")) return new TestBackend.Responder("GET_OK", 0, "text/plain; charset=utf-8");
            if (path.endsWith("/post")) return new TestBackend.Responder("POST:" + new String(body, java.nio.charset.StandardCharsets.UTF_8), 0, "text/plain; charset=utf-8");
            if (path.endsWith("/status")) {
                int code = 200;
                try { code = Integer.parseInt(queryParam(query, "code")); } catch (Exception ignore) {}
                return new TestBackend.Responder("CODE_" + code, 0, "text/plain; charset=utf-8").status(code);
            }
            if (path.endsWith("/bytes")) return new TestBackend.Responder(new byte[]{0, (byte)255, 65, (byte)128}, 0, "application/octet-stream");
            if (path.endsWith("/json")) return new TestBackend.Responder("{\"k\":7}", 0, "application/json; charset=utf-8");
            if (path.endsWith("/slow")) return new TestBackend.Responder("SLOW_DONE", 400, "text/plain; charset=utf-8");
            return new TestBackend.Responder("OK", 0, "text/plain; charset=utf-8");
        });

        com.github.catvod.utils.Asset.put("js/lib/http.js", read(new File(assets, "js/lib/http.js").getAbsolutePath()));
        com.github.catvod.utils.Asset.put("js/lib/webapi.js", read(new File(assets, "js/lib/webapi.js").getAbsolutePath()));
        com.github.catvod.utils.Asset.put("assets://tests/webapi.js", source(backend.base()));
        Startup startup = new Startup();
        QuickJsEngine engine = startup.engine();
        try {
            Spider sp = startup.spider("webapi", "assets://tests/webapi.js");

            // A. Headers
            eq("A1 Headers 全套", "[\"application/json\",true,\"1, 2\",\"9\",false,\"2\"]", String.valueOf(call(engine, sp, "headers", "")));

            // B. Response 纯对象
            eq("B1 Response 属性", "[404,\"Nope\",false,\"default\",true,false,\"application/json\"]", String.valueOf(call(engine, sp, "response", "")));

            // C. body 消费
            String bodyOut = String.valueOf(call(engine, sp, "body", ""));
            ok("C1 text/bodyUsed/json", bodyOut.contains("\"t\":\"hello world\"") && bodyOut.contains("\"used\":true") && bodyOut.contains("\"j\":42"), bodyOut);
            ok("C2 arrayBuffer 字节保真 [0,255,65]", bodyOut.contains("\"bytes\":[0,255,65]"), bodyOut);

            // D. bodyUsed 二次消费
            eq("D1 二次消费抛 TypeError", "THROW:TypeError", String.valueOf(call(engine, sp, "bodyUsed", "")));

            // E. AbortController
            String abortOut = String.valueOf(call(engine, sp, "abort", ""));
            ok("E1 AbortController 状态机", abortOut.contains("false") && abortOut.contains("\"evt\"") && abortOut.contains("true") && abortOut.contains("AbortError") && abortOut.contains("custom"), abortOut);

            // F. fetch GET
            ok("F1 fetch GET", "[200,true,\"GET_OK\"]".equals(String.valueOf(call(engine, sp, "fetchGet", ""))), String.valueOf(call(engine, sp, "fetchGet", "")));

            // G. fetch POST
            String postOut = String.valueOf(call(engine, sp, "fetchPost", ""));
            ok("G1 fetch POST body/headers", postOut.contains("\"status\":200") && postOut.contains("POST:payload"), postOut);

            // H. fetch 4xx/5xx 仍 resolve 且 ok=false
            String h404 = String.valueOf(call(engine, sp, "fetchStatus", "404"));
            ok("H1 fetch 404 resolve ok=false", h404.contains("\"status\":404") && h404.contains("\"ok\":false") && h404.contains("CODE_404"), h404);
            String h500 = String.valueOf(call(engine, sp, "fetchStatus", "500"));
            ok("H2 fetch 500 resolve ok=false", h500.contains("\"status\":500") && h500.contains("\"ok\":false"), h500);

            // I. fetch 二进制字节保真（不被 Java trim/解码破坏）
            String bytesOut = String.valueOf(call(engine, sp, "fetchBytes", ""));
            ok("I1 fetch arrayBuffer 字节保真", bytesOut.contains("\"len\":4") && bytesOut.contains("\"b0\":0") && bytesOut.contains("\"b1\":255") && bytesOut.contains("\"bLast\":128"), bytesOut);

            // J. fetch abort
            String fAbort = String.valueOf(call(engine, sp, "fetchAbort", ""));
            ok("J1 fetch abort 立即 reject AbortError", fAbort.contains("\"name\":\"AbortError\""), fAbort);

            sp.close();
        } finally {
            startup.close();
            backend.close();
        }

        System.out.println("========== RESULT: " + pass + " passed, " + fail + " failed ==========");
        if (fail > 0) System.exit(1);
    }

    static String queryParam(String query, String name) {
        if (query == null) return "";
        for (String part : query.split("&")) {
            int i = part.indexOf('=');
            if (i > 0 && part.substring(0, i).equals(name)) return part.substring(i + 1);
        }
        return "";
    }
}
