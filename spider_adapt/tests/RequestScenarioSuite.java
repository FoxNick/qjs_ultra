import com.whl.quickjs.spider.Startup;
import com.whl.quickjs.spider.crawler.Spider;
import com.whl.quickjs.spider.engine.QuickJsEngine;

import java.io.File;
import java.util.*;
import java.util.concurrent.*;

/**
 * 各请求场景模式逐项测试（穷尽式矩阵）。
 *
 * <p>按 9 个维度系统覆盖 Fetch/_http 的全部请求模式，逐项验证：
 * <ol>
 *   <li>HTTP 方法：GET/POST/PUT/DELETE/PATCH/OPTIONS/HEAD/自定义方法/大小写归一/GET带body拒绝</li>
 *   <li>Body 模式：无/文本/JSON/form/URLSearchParams/二进制Uint8Array/ArrayBuffer/中文/data对象(req)</li>
 *   <li>Header 模式：自定义透传/body自动补content-type/显式覆盖content-type</li>
 *   <li>响应解码：text/json/arrayBuffer字节/UTF-8中文/空body/bodyUsed二次消费拒绝</li>
 *   <li>状态码：2xx ok=true / 4xx / 5xx ok=false / statusText</li>
 *   <li>Cookie：请求发送Cookie / 响应set-cookie解析</li>
 *   <li>Query：参数透传/中文与特殊字符</li>
 *   <li>fetch 双入口：fetch(url,init) / fetch(new Request(...)) / init覆盖method</li>
 *   <li>并发：多方法混合并发 / 快慢乱序并发结果不串</li>
 * </ol>
 * 铁律：全程真实 HttpServer + 真实 OkHttp，零崩溃、零悬挂、零串数据。
 */
public class RequestScenarioSuite {
    static { System.loadLibrary("qjsiso"); }
    static int pass = 0, fail = 0;
    static void ok(String n, boolean c, String d) {
        if (c) { pass++; System.out.println("  OK   " + n); }
        else { fail++; System.out.println("FAIL   " + n + " :: " + d); }
    }
    static String read(String p) throws Exception {
        return new String(java.nio.file.Files.readAllBytes(new File(p).toPath()), "UTF-8");
    }
    static String hget(Map<String, String> h, String name) {
        for (Map.Entry<String, String> e : h.entrySet())
            if (e.getKey().equalsIgnoreCase(name)) return e.getValue();
        return "";
    }

    /** 被测源：每个场景封装为 async 方法，返回可断言字符串/JSON。 */
    static String source(String base) {
        return "export function __jsEvalReturn(){return {\n"
                // ===== 维度1：HTTP 方法（server /m 回显真实 method）=====
                + "  mGet: async function(){ var r=await fetch('" + base + "/m'); return r.status+':'+await r.text(); },\n"
                + "  mPost: async function(){ var r=await fetch('" + base + "/m',{method:'POST'}); return await r.text(); },\n"
                + "  mPut: async function(){ var r=await fetch('" + base + "/m',{method:'PUT'}); return await r.text(); },\n"
                + "  mDelete: async function(){ var r=await fetch('" + base + "/m',{method:'DELETE'}); return await r.text(); },\n"
                + "  mPatch: async function(){ var r=await fetch('" + base + "/m',{method:'PATCH'}); return await r.text(); },\n"
                + "  mOptions: async function(){ var r=await fetch('" + base + "/m',{method:'OPTIONS'}); return await r.text(); },\n"
                + "  mHead: async function(){ var r=await fetch('" + base + "/m',{method:'HEAD'}); return ''+r.status; },\n"
                + "  mCustom: async function(){ var r=await fetch('" + base + "/m',{method:'PROPFIND'}); return await r.text(); },\n"
                + "  mLower: async function(){ var r=await fetch('" + base + "/m',{method:'post'}); return await r.text(); },\n"
                + "  mGetBody: async function(){ try{ await fetch('" + base + "/m',{method:'GET',body:'x'}); return 'NO_REJECT'; }catch(e){ return e.name; } },\n"
                // ===== 维度2：Body 模式（server /echo 回显请求体字节）=====
                + "  bNone: async function(){ var r=await fetch('" + base + "/echo',{method:'POST'}); return JSON.stringify(Array.prototype.slice.call(new Uint8Array(await r.arrayBuffer()))); },\n"
                + "  bText: async function(){ var r=await fetch('" + base + "/echo',{method:'POST',body:'hello'}); return await r.text(); },\n"
                + "  bJson: async function(){ var r=await fetch('" + base + "/echo',{method:'POST',headers:{'content-type':'application/json'},body:'{\"k\":1}'}); return await r.text(); },\n"
                + "  bForm: async function(){ var p=new URLSearchParams(); p.append('a','1'); p.append('b','2'); var r=await fetch('" + base + "/echo',{method:'POST',body:p}); return await r.text(); },\n"
                + "  bBinary: async function(){ var r=await fetch('" + base + "/echo',{method:'POST',body:new Uint8Array([0,1,127,128,255])}); return JSON.stringify(Array.prototype.slice.call(new Uint8Array(await r.arrayBuffer()))); },\n"
                + "  bArrayBuffer: async function(){ var r=await fetch('" + base + "/echo',{method:'POST',body:new Uint8Array([9,8,7]).buffer}); return JSON.stringify(Array.prototype.slice.call(new Uint8Array(await r.arrayBuffer()))); },\n"
                + "  bChinese: async function(){ var r=await fetch('" + base + "/echo',{method:'POST',body:'中文abc'}); return await r.text(); },\n"
                + "  bDataReq: async function(){ var r=await req('" + base + "/echo',{method:'POST',data:{a:1,b:2}}); return ''+r.status+'|'+(r.text||''); },\n"
                // ===== 维度3：Header 模式 =====
                + "  hCustom: async function(){ var r=await fetch('" + base + "/hdr',{headers:{'X-Custom':'CV', 'X-Num':'42'}}); return await r.text(); },\n"
                + "  hAutoCT: async function(){ var r=await fetch('" + base + "/hdr',{method:'POST',body:'plain'}); return await r.text(); },\n"
                + "  hOverrideCT: async function(){ var r=await fetch('" + base + "/hdr',{method:'POST',headers:{'content-type':'application/x-custom'},body:'x'}); return await r.text(); },\n"
                // ===== 维度4：响应解码 =====
                + "  rText: async function(){ var r=await fetch('" + base + "/cn'); return await r.text(); },\n"
                + "  rJson: async function(){ var r=await fetch('" + base + "/json'); var j=await r.json(); return JSON.stringify(j); },\n"
                + "  rBinary: async function(){ var r=await fetch('" + base + "/bin'); return JSON.stringify(Array.prototype.slice.call(new Uint8Array(await r.arrayBuffer()))); },\n"
                + "  rEmpty: async function(){ var r=await fetch('" + base + "/empty'); return JSON.stringify({s:r.status, t:await r.text()}); },\n"
                + "  rBodyUsed: async function(){ var r=await fetch('" + base + "/cn'); await r.text(); try{ await r.text(); return 'NO_REJECT'; }catch(e){ return e.name; } },\n"
                // ===== 维度5：状态码 =====
                + "  s200: async function(){ var r=await fetch('" + base + "/status?code=200'); return JSON.stringify({s:r.status,ok:r.ok}); },\n"
                + "  s404: async function(){ var r=await fetch('" + base + "/status?code=404'); return JSON.stringify({s:r.status,ok:r.ok}); },\n"
                + "  s500: async function(){ var r=await fetch('" + base + "/status?code=500'); return JSON.stringify({s:r.status,ok:r.ok}); },\n"
                + "  sStatusText: async function(){ var r=await fetch('" + base + "/status?code=404'); return r.statusText; },\n"
                // ===== 维度6：Cookie =====
                + "  cSend: async function(){ var r=await fetch('" + base + "/cookie',{headers:{Cookie:'sid=XYZ'}}); return await r.text(); },\n"
                + "  cRecv: async function(){ var r=await fetch('" + base + "/cookie'); return JSON.stringify(r.headers.getSetCookie()); },\n"
                // ===== 维度7：Query =====
                + "  qPassthrough: async function(){ var r=await fetch('" + base + "/q?a=1&b=hello%20world'); return await r.text(); },\n"
                + "  qChinese: async function(){ var r=await fetch('" + base + "/q?name='+encodeURIComponent('中文')); return await r.text(); },\n"
                // ===== 维度8：fetch 双入口 =====
                + "  fRequestObj: async function(){ var q=new Request('" + base + "/m',{method:'PUT'}); var r=await fetch(q); return await r.text(); },\n"
                + "  fInitOverride: async function(){ var q=new Request('" + base + "/m',{method:'DELETE'}); var r=await fetch(q,{method:'PATCH'}); return await r.text(); },\n"
                // ===== 维度9：并发 =====
                + "  concurrentMixed: async function(){ var ps=[]; var ms=['GET','POST','PUT','DELETE','PATCH']; for(var i=0;i<ms.length;i++) ps.push(fetch('" + base + "/m?i='+i,{method:ms[i]}).then(function(r){return r.text();})); return JSON.stringify(await Promise.all(ps)); },\n"
                + "  concurrentSlowFast: async function(){ var ps=[]; ps.push(fetch('" + base + "/slow').then(function(r){return 'SLOW:'+r.status;})); for(var i=0;i<4;i++) ps.push(fetch('" + base + "/echo?id='+i,{method:'POST',body:'F'+i}).then(function(r){return r.text();})); return JSON.stringify(await Promise.all(ps)); },\n"
                + "};}\n";
    }

    /** 场景结果缓存：同一 fn 只真实执行一次，消除断言条件/消息重复执行带来的 GC 压力与副作用。 */
    static final Map<String, Object> SCENE_CACHE = new HashMap<>();
    static Object eval(QuickJsEngine engine, Spider sp, String fn) throws Exception {
        if (SCENE_CACHE.containsKey(fn)) return SCENE_CACHE.get(fn);
        Object v = call(engine, sp, fn, "");
        SCENE_CACHE.put(fn, v);
        return v;
    }
    static Object call(QuickJsEngine engine, Spider sp, String fn, String args) throws Exception {
        CompletableFuture<Object> f = new CompletableFuture<>();
        engine.execute(() -> {
            synchronized (engine.lock()) {
                try {
                    Object v = engine.callAsyncInline(sp.contextHandle(),
                            "globalThis.__spider_ret = await globalThis.__JS_SPIDER__." + fn + "(" + args + ");", fn, 15000);
                    f.complete(v);
                } catch (Throwable t) { f.completeExceptionally(t); }
            }
        });
        return f.get(25, TimeUnit.SECONDS);
    }
    @SuppressWarnings("unchecked")
    static Map<String, Object> json(Object s) {
        try { return new com.google.gson.Gson().fromJson(String.valueOf(s), Map.class); }
        catch (Throwable t) { return null; }
    }
    static String str(Object o) { return o == null ? "null" : String.valueOf(o); }

    public static void main(String[] args) throws Exception {
        String baseDir = System.getProperty("spider.adapt", ".");
        String assets = new File(baseDir, "assets").getAbsolutePath();
        System.out.println("========== 各请求场景模式逐项测试（9 维矩阵）==========");

        TestBackend backend = new TestBackend();
        backend.dynamic((method, path, query, body, headers) -> {
            if (path.endsWith("/m")) {
                // HEAD 无响应体，仅状态可断言
                if ("HEAD".equals(method)) return new TestBackend.Responder("", 0, "text/plain; charset=utf-8");
                return new TestBackend.Responder(method, 0, "text/plain; charset=utf-8");
            }
            if (path.endsWith("/echo"))
                return new TestBackend.Responder(body == null ? new byte[0] : body, 0, "application/octet-stream");
            if (path.endsWith("/hdr")) {
                StringBuilder sb = new StringBuilder();
                sb.append("{\"ct\":\"").append(hget(headers, "Content-type"))
                  .append("\",\"custom\":\"").append(hget(headers, "X-custom"))
                  .append("\",\"num\":\"").append(hget(headers, "X-num")).append("\"}");
                return new TestBackend.Responder(sb.toString(), 0, "text/plain; charset=utf-8");
            }
            if (path.endsWith("/cn")) return new TestBackend.Responder("中文测试ABC", 0, "text/plain; charset=utf-8");
            if (path.endsWith("/json")) return new TestBackend.Responder("{\"name\":\"张三\",\"n\":42}", 0, "application/json; charset=utf-8");
            if (path.endsWith("/bin")) return new TestBackend.Responder(new byte[]{2,4,6,8,(byte)250}, 0, "application/octet-stream");
            if (path.endsWith("/empty")) return new TestBackend.Responder("", 0, "text/plain; charset=utf-8");
            if (path.endsWith("/slow")) return new TestBackend.Responder("SLOW", 300, "text/plain");
            if (path.endsWith("/status")) {
                int code = 200;
                try { code = Integer.parseInt(qp(query, "code")); } catch (Exception ignore) {}
                return new TestBackend.Responder("X", 0, "text/plain").status(code);
            }
            if (path.endsWith("/cookie")) {
                Map<String, String> h = new LinkedHashMap<>();
                h.put("Set-Cookie", "a=1; b=2");
                // 回显全部请求头，便于确认 Cookie 透传形态（OkHttp 可能规范化名称）
                String echo = headers.toString();
                return new TestBackend.Responder(echo, 0, "text/plain; charset=utf-8").headers(h);
            }
            if (path.endsWith("/q")) return new TestBackend.Responder(query == null ? "" : query, 0, "text/plain; charset=utf-8");
            return new TestBackend.Responder("OK", 0, "text/plain; charset=utf-8");
        });
        String bs = backend.base();

        com.github.catvod.utils.Asset.put("js/lib/http.js", read(new File(assets, "js/lib/http.js").getAbsolutePath()));
        com.github.catvod.utils.Asset.put("js/lib/webapi.js", read(new File(assets, "js/lib/webapi.js").getAbsolutePath()));
        com.github.catvod.utils.Asset.put("assets://tests/reqscn.js", source(bs));

        Startup startup = new Startup();
        QuickJsEngine engine = startup.engine();
        try {
            Spider sp = startup.spider("reqscn", "assets://tests/reqscn.js");

            // ===== 维度1：HTTP 方法 =====
            ok("M1  GET 默认方法", "200:GET".equals(str(eval(engine, sp, "mGet"))), str(eval(engine, sp, "mGet")));
            ok("M2  POST 方法", "POST".equals(str(eval(engine, sp, "mPost"))), str(eval(engine, sp, "mPost")));
            ok("M3  PUT 方法", "PUT".equals(str(eval(engine, sp, "mPut"))), str(eval(engine, sp, "mPut")));
            ok("M4  DELETE 方法", "DELETE".equals(str(eval(engine, sp, "mDelete"))), str(eval(engine, sp, "mDelete")));
            ok("M5  PATCH 方法", "PATCH".equals(str(eval(engine, sp, "mPatch"))), str(eval(engine, sp, "mPatch")));
            ok("M6  OPTIONS 方法", "OPTIONS".equals(str(eval(engine, sp, "mOptions"))), str(eval(engine, sp, "mOptions")));
            ok("M7  HEAD 方法（仅状态）", "200".equals(str(eval(engine, sp, "mHead"))), str(eval(engine, sp, "mHead")));
            ok("M8  自定义方法 PROPFIND", "PROPFIND".equals(str(eval(engine, sp, "mCustom"))), str(eval(engine, sp, "mCustom")));
            ok("M9  小写方法归一化 post→POST", "POST".equals(str(eval(engine, sp, "mLower"))), str(eval(engine, sp, "mLower")));
            ok("M10 GET 带 body 拒绝(TypeError)", "TypeError".equals(str(eval(engine, sp, "mGetBody"))), str(eval(engine, sp, "mGetBody")));

            // ===== 维度2：Body 模式 =====
            ok("B1  POST 无 body → 空字节", "[]".equals(str(eval(engine, sp, "bNone"))), str(eval(engine, sp, "bNone")));
            ok("B2  文本 body 回显", "hello".equals(str(eval(engine, sp, "bText"))), str(eval(engine, sp, "bText")));
            ok("B3  JSON body 回显", "{\"k\":1}".equals(str(eval(engine, sp, "bJson"))), str(eval(engine, sp, "bJson")));
            ok("B4  URLSearchParams body", "a=1&b=2".equals(str(eval(engine, sp, "bForm"))), str(eval(engine, sp, "bForm")));
            ok("B5  二进制 Uint8Array 字节保真", "[0,1,127,128,255]".equals(str(eval(engine, sp, "bBinary"))), str(eval(engine, sp, "bBinary")));
            ok("B6  ArrayBuffer body 字节保真", "[9,8,7]".equals(str(eval(engine, sp, "bArrayBuffer"))), str(eval(engine, sp, "bArrayBuffer")));
            ok("B7  中文 body UTF-8 保真", "中文abc".equals(str(eval(engine, sp, "bChinese"))), str(eval(engine, sp, "bChinese")));
            String b8 = str(eval(engine, sp, "bDataReq"));
            ok("B8  req data 对象序列化(JSON)", b8.startsWith("200|") && b8.contains("\"a\":1") && b8.contains("\"b\":2"), b8);

            // ===== 维度3：Header 模式 =====
            Map<String, Object> h1 = json(eval(engine, sp, "hCustom"));
            ok("H1  自定义 header 透传", h1 != null && "CV".equals(h1.get("custom")) && "42".equals(h1.get("num")), str(h1));
            Map<String, Object> h2 = json(eval(engine, sp, "hAutoCT"));
            ok("H2  body 自动补 text/plain charset", h2 != null && String.valueOf(h2.get("ct")).contains("text/plain"), str(h2));
            Map<String, Object> h3 = json(eval(engine, sp, "hOverrideCT"));
            ok("H3  显式 content-type 覆盖生效", h3 != null && String.valueOf(h3.get("ct")).startsWith("application/x-custom"), str(h3));

            // ===== 维度4：响应解码 =====
            ok("D1  text() 解码 UTF-8 中文", "中文测试ABC".equals(str(eval(engine, sp, "rText"))), str(eval(engine, sp, "rText")));
            Map<String, Object> d2 = json(eval(engine, sp, "rJson"));
            ok("D2  json() 解析对象", d2 != null && "张三".equals(d2.get("name")) && ((Number) d2.get("n")).intValue() == 42, str(d2));
            ok("D3  arrayBuffer() 字节保真", "[2,4,6,8,250]".equals(str(eval(engine, sp, "rBinary"))), str(eval(engine, sp, "rBinary")));
            Map<String, Object> d4 = json(eval(engine, sp, "rEmpty"));
            ok("D4  空 body 正常(200 + '')", d4 != null && ((Number) d4.get("s")).intValue() == 200 && "".equals(d4.get("t")), str(d4));
            ok("D5  bodyUsed 二次消费拒绝", "TypeError".equals(str(eval(engine, sp, "rBodyUsed"))), str(eval(engine, sp, "rBodyUsed")));

            // ===== 维度5：状态码 =====
            Map<String, Object> s1 = json(eval(engine, sp, "s200"));
            ok("S1  200 ok=true", s1 != null && ((Number) s1.get("s")).intValue() == 200 && Boolean.TRUE.equals(s1.get("ok")), str(s1));
            Map<String, Object> s2 = json(eval(engine, sp, "s404"));
            ok("S2  404 ok=false", s2 != null && ((Number) s2.get("s")).intValue() == 404 && Boolean.FALSE.equals(s2.get("ok")), str(s2));
            Map<String, Object> s3 = json(eval(engine, sp, "s500"));
            ok("S3  500 ok=false", s3 != null && ((Number) s3.get("s")).intValue() == 500 && Boolean.FALSE.equals(s3.get("ok")), str(s3));
            ok("S4  statusText 可读", !str(eval(engine, sp, "sStatusText")).isEmpty(), str(eval(engine, sp, "sStatusText")));

            // ===== 维度6：Cookie =====
            String c1 = str(eval(engine, sp, "cSend"));
            // Fetch 标准：cookie 是 forbidden header，脚本设置必须被过滤（不透传）。
            ok("C1  Cookie 禁头按标准被过滤", !c1.contains("sid=XYZ"), c1);
            Object c2 = eval(engine, sp, "cRecv");
            ok("C2  响应 set-cookie 解析不抛错", c2 != null && !str(c2).contains("Exception"), str(c2));

            // ===== 维度7：Query =====
            String q1 = str(eval(engine, sp, "qPassthrough"));
            ok("Q1  query 参数透传", q1.contains("a=1") && q1.contains("hello world"), q1);
            ok("Q2  中文 query urlencode 透传", str(eval(engine, sp, "qChinese")).contains("name="), str(eval(engine, sp, "qChinese")));

            // ===== 维度8：fetch 双入口 =====
            ok("F1  fetch(new Request(...))", "PUT".equals(str(eval(engine, sp, "fRequestObj"))), str(eval(engine, sp, "fRequestObj")));
            ok("F2  fetch(Request, init) 覆盖 method", "PATCH".equals(str(eval(engine, sp, "fInitOverride"))), str(eval(engine, sp, "fInitOverride")));

            // ===== 维度9：并发 =====
            String cm = str(call(engine, sp, "concurrentMixed", ""));
            ok("X1  多方法混合并发各自正确", cm.contains("GET") && cm.contains("POST") && cm.contains("PUT")
                    && cm.contains("DELETE") && cm.contains("PATCH"), cm);
            String cs = str(call(engine, sp, "concurrentSlowFast", ""));
            ok("X2  快慢乱序并发结果不串", cs.contains("SLOW:200") && cs.contains("F0") && cs.contains("F3"), cs);

            sp.close();
        } finally {
            startup.close();
            backend.close();
        }
        System.out.println("========== RESULT: " + pass + " passed, " + fail + " failed ==========");
        if (fail > 0) System.exit(1);
    }

    static String qp(String q, String name) {
        if (q == null) return "";
        for (String p : q.split("&")) { int i = p.indexOf('='); if (i > 0 && p.substring(0, i).equals(name)) return p.substring(i + 1); }
        return "";
    }
}
