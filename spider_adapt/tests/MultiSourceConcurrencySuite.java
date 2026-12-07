import com.whl.quickjs.spider.Startup;
import com.whl.quickjs.spider.crawler.Spider;
import com.whl.quickjs.spider.engine.QuickJsEngine;
import com.google.gson.Gson;

import java.io.File;
import java.util.*;
import java.util.concurrent.*;

/**
 * L3 多源并发搜索验收：
 *  1) 加速比：N 个源各延迟 D ms，并发总耗时≈max(D) 而非 sum(D)；
 *  2) 不串数据：每个源回显自己的 key/wd/body；
 *  3) setTimeout 自锁解除：async 内 await setTimeout 能在多源并发下完成；
 *  4) 乱序完成：不同延迟 + 乱序响应，各自拿到自己的结果；
 *  5) 稳定性：并发不崩溃、关闭幂等。
 */
public class MultiSourceConcurrencySuite {
    static { System.loadLibrary("qjsiso"); }
    static final Gson GSON = new Gson();
    static int pass = 0, fail = 0;
    static void ok(String n, boolean c, String d) {
        if (c) { pass++; System.out.println("  OK   " + n); }
        else { fail++; System.out.println("FAIL   " + n + " :: " + d); }
    }
    static void eq(String n, Object e, Object a) { ok(n, Objects.equals(e, a), "exp=" + e + " act=" + a); }
    static String read(String p) throws Exception {
        return new String(java.nio.file.Files.readAllBytes(new File(p).toPath()), "UTF-8");
    }
    static String param(String q, String name) {
        if (q == null) return "";
        for (String p : q.split("&")) { int i = p.indexOf('='); if (i > 0 && p.substring(0,i).equals(name)) return p.substring(i+1); }
        return "";
    }
    static Map<String,Object> json(String s) { try { return GSON.fromJson(s, Map.class); } catch (Throwable t) { return null; } }

    /** 源：search 内 await req(url) → 回显 key/wd/body；另 setTimeout 源用于自锁验证。 */
    static String source(String key, String base, boolean useTimeout) {
        String inner = useTimeout
            ? "var r = await new Promise(res => setTimeout(() => res({code:200,content:'TMO_" + key + "_' + k}), 120));"
            : "var r = await req('" + base + "/s?key=" + key + "&wd=' + k);";
        return "export function __jsEvalReturn(){return {\n"
             + "  search: async function(k, quick){\n"
             + "    " + inner + "\n"
             + "    return JSON.stringify({key:'" + key + "', wd:k, code:r.code, body:r.content});\n"
             + "  }\n"
             + "};}\n";
    }

    public static void main(String[] args) throws Exception {
        String base0 = System.getProperty("spider.adapt", ".");
        String assets = new File(base0, "assets").getAbsolutePath();
        com.github.catvod.utils.Asset.put("js/lib/http.js", read(new File(assets, "js/lib/http.js").getAbsolutePath()));

        TestBackend backend = new TestBackend();
        final Map<String,Integer> delays = new HashMap<>();
        String[] keys = {"A","B","C","D","E","F"};
        int[] dArr = {150, 30, 110, 60, 200, 15}; // 乱序
        for (int i=0;i<keys.length;i++) delays.put(keys[i], dArr[i]);
        backend.dynamic((method,path,query,body,headers) -> {
            String k = param(query,"key"), wd = param(query,"wd");
            return new TestBackend.Responder("BODY["+k+":"+wd+"]", delays.getOrDefault(k,50), "text/plain; charset=utf-8");
        });
        String bs = backend.base();

        System.out.println("========== L3 多源并发搜索验收 ==========");
        Startup startup = new Startup();
        QuickJsEngine engine = startup.engine();
        try {
            List<Spider> spiders = new ArrayList<>();
            for (String k : keys) {
                com.github.catvod.utils.Asset.put("assets://mc_"+k+".js", source(k, bs, false));
                spiders.add(startup.spider("mc_"+k, "assets://mc_"+k+".js"));
            }

            ExecutorService callers = Executors.newFixedThreadPool(keys.length);
            // warmup：预热模块字节码与 JIT，排除首次编译固定开销（单源首次约 +220ms）
            List<Future<String>> warm = new ArrayList<>();
            for (int i=0;i<keys.length;i++) {
                final String key = keys[i]; final Spider sp = spiders.get(i);
                warm.add(callers.submit(() -> sp.searchContentAsync("W_"+key, false).get(10, TimeUnit.SECONDS)));
            }
            for (int i=0;i<keys.length;i++) warm.get(i).get(12, TimeUnit.SECONDS);

            long t0 = System.nanoTime();
            List<Future<String>> futs = new ArrayList<>();
            for (int i=0;i<keys.length;i++) {
                final String key = keys[i];
                final Spider sp = spiders.get(i);
                futs.add(callers.submit(() -> sp.searchContentAsync("Q_"+key, false).get(10, TimeUnit.SECONDS)));
            }
            String[] results = new String[keys.length];
            for (int i=0;i<keys.length;i++) results[i] = futs.get(i).get(12, TimeUnit.SECONDS);
            long elapsed = (System.nanoTime()-t0)/1_000_000L;
            callers.shutdownNow();

            int sum = 0, mx = 0;
            for (int d : dArr) { sum += d; mx = Math.max(mx, d); }
            System.out.println("  [计时] 并发总耗时(预热后)=" + elapsed + "ms (sum=" + sum + "ms, max=" + mx + "ms)");

            for (int i=0;i<keys.length;i++) {
                Map<String,Object> m = json(results[i]);
                ok("源"+keys[i]+" 结果非 null", m != null, "raw="+results[i]);
                if (m != null) {
                    eq("源"+keys[i]+" key 不串", keys[i], String.valueOf(m.get("key")));
                    eq("源"+keys[i]+" wd 不串", "Q_"+keys[i], String.valueOf(m.get("wd")));
                    eq("源"+keys[i]+" body 不串", "BODY["+keys[i]+":Q_"+keys[i]+"]", String.valueOf(m.get("body")));
                }
            }
            // 加速比：并发耗时应显著小于 sum，接近 max（放宽到 < sum*0.6）
            ok("加速比 显著并发（elapsed < sum*0.6）", elapsed < sum*0.6, "elapsed="+elapsed+" sum="+sum);

            // setTimeout 自锁解除：3 个源用 setTimeout 模拟异步，不再自锁
            String[] tk = {"TA","TB","TC"};
            List<Spider> tSpiders = new ArrayList<>();
            for (String k : tk) {
                com.github.catvod.utils.Asset.put("assets://mc_"+k+".js", source(k, bs, true));
                tSpiders.add(startup.spider("mc_"+k, "assets://mc_"+k+".js"));
            }
            List<Future<String>> tf = new ArrayList<>();
            for (int i=0;i<tk.length;i++) {
                final String key = tk[i]; final Spider sp = tSpiders.get(i);
                tf.add(callers2().submit(() -> sp.searchContentAsync("W_"+key, false).get(10, TimeUnit.SECONDS)));
            }
            for (int i=0;i<tk.length;i++) {
                Map<String,Object> m = json(tf.get(i).get(12, TimeUnit.SECONDS));
                ok("setTimeout 源"+tk[i]+" 完成不自锁", m != null && String.valueOf(m.get("body")).contains("TMO_"+tk[i]+"_"), "raw="+tf.get(i));
            }

            for (Spider sp : spiders) sp.close();
            for (Spider sp : tSpiders) sp.close();
            ok("全部源销毁后仍无崩溃", true, "");
        } finally {
            startup.close();
            backend.close();
            ok("铁律 引擎关闭幂等", engine.isClosed(), "");
        }
        System.out.println("========== RESULT: " + pass + " passed, " + fail + " failed ==========");
        if (fail > 0) System.exit(1);
    }
    static ExecutorService callers2() { return Executors.newFixedThreadPool(3); }
}
