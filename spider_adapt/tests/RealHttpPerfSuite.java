import com.whl.quickjs.spider.Startup;
import com.whl.quickjs.spider.crawler.Spider;
import com.whl.quickjs.spider.engine.QuickJsEngine;
import com.google.gson.Gson;
import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpServer;

import java.io.File;
import java.io.OutputStream;
import java.net.InetSocketAddress;
import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;
import java.util.*;
import java.util.concurrent.*;
import java.util.concurrent.atomic.AtomicInteger;

/**
 * 真实 HTTP 请求下的性能 / 异步验证。
 *
 * <p>不再用 mock（completedFuture + Thread.sleep），而是：
 * <ul>
 *   <li>内嵌真实 {@link HttpServer}（真实 TCP/HTTP 栈、多线程、可控延迟），并记录每个请求
 *       到达 server 的真实时刻——这是判断「多个 HTTP 是否并发发起」的硬证据；</li>
 *   <li>发包走原版 {@code Connect.to().enqueue()}（真实 OkHttp），后台完成；</li>
 *   <li>对比两种模式：A=逐次调用 {@code searchContentAsync}；B=底层批量并发；</li>
 *   <li>用到达时刻跨度 + 总耗时，回答「是不是真异步」。</li>
 * </ul>
 */
public class RealHttpPerfSuite {
    static { System.loadLibrary("qjsiso"); }
    static final Gson GSON = new Gson();
    static int pass = 0, fail = 0;

    static void ok(String n, boolean c, String d) {
        if (c) { pass++; System.out.println("  OK   " + n + (d.isEmpty() ? "" : "  [" + d + "]")); }
        else { fail++; System.out.println("FAIL   " + n + " :: " + d); }
    }
    static String read(String p) throws Exception {
        return new String(java.nio.file.Files.readAllBytes(new File(p).toPath()), StandardCharsets.UTF_8);
    }

    /** 请求到达 server 的真实 nanoTime，key = key + "_" + wd。 */
    static final ConcurrentHashMap<String, Long> arrivals = new ConcurrentHashMap<>();

    static String param(String q, String name) {
        if (q == null) return "";
        for (String kv : q.split("&")) {
            int i = kv.indexOf('=');
            if (i > 0 && kv.substring(0, i).equals(name)) {
                try { return URLDecoder.decode(kv.substring(i + 1), "UTF-8"); }
                catch (Exception e) { return kv.substring(i + 1); }
            }
        }
        return "";
    }

    /** 真实 HTTP server：读 query 的 delay 后睡，返回 JSON；记录到达时刻。 */
    static HttpServer startServer() throws Exception {
        HttpServer server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext("/search", (HttpExchange ex) -> {
            String q = ex.getRequestURI().getRawQuery();
            String key = param(q, "key"), wd = param(q, "wd");
            int delay = 50;
            try { delay = Integer.parseInt(param(q, "delay")); } catch (Throwable ignore) {}
            arrivals.put(key + "_" + wd, System.nanoTime());
            try {
                try { Thread.sleep(delay); } catch (InterruptedException ie) { Thread.currentThread().interrupt(); }
                String body = "{\"key\":\"" + key + "\",\"wd\":\"" + wd
                        + "\",\"body\":\"BODY[" + key + ":" + wd + "]\"}";
                byte[] bytes = body.getBytes(StandardCharsets.UTF_8);
                ex.getResponseHeaders().add("Content-Type", "application/json; charset=utf-8");
                ex.sendResponseHeaders(200, bytes.length);
                try (OutputStream os = ex.getResponseBody()) { os.write(bytes); }
            } finally { ex.close(); }
        });
        ThreadFactory tf = r -> { Thread t = new Thread(r, "real-httpd"); t.setDaemon(true); return t; };
        server.setExecutor(Executors.newFixedThreadPool(16, tf));
        server.start();
        return server;
    }

    /** cat 风格源：search 内部 await req(真实URL)，回显 key/wd/content。 */
    static String source(String key, int port, int delay) {
        return "export function __jsEvalReturn(){return {\n"
             + "  search: async function(k, quick){\n"
             + "    var r = await req('http://127.0.0.1:" + port + "/search?key=" + key
             + "&wd=' + k + '&delay=" + delay + "');\n"
             + "    return JSON.stringify({key:'" + key + "', wd:k, code:r.code, body:r.content});\n"
             + "  }\n"
             + "};}\n";
    }

    static Map<String, Object> json(String s) {
        if (s == null) return null;
        try { return GSON.fromJson(s, Map.class); } catch (Throwable t) { return null; }
    }

    static void printArrivals(String title, String[] ids) {
        System.out.println("  【" + title + "】请求到达 server 相对时刻(ms):");
        long min = Long.MAX_VALUE;
        for (String id : ids) { Long t = arrivals.get(id); if (t != null) min = Math.min(min, t); }
        StringBuilder sb = new StringBuilder("    ");
        for (String id : ids) {
            Long t = arrivals.get(id);
            sb.append(id).append("@").append(t == null ? "MISS" : ((t - min) / 1_000_000L)).append("ms  ");
        }
        System.out.println(sb);
    }
    static long arrivalSpan(String[] ids) {
        long min = Long.MAX_VALUE, max = Long.MIN_VALUE;
        for (String id : ids) {
            Long t = arrivals.get(id);
            if (t != null) { min = Math.min(min, t); max = Math.max(max, t); }
        }
        return max == Long.MIN_VALUE ? -1 : (max - min);
    }

    public static void main(String[] args) throws Exception {
        String base = System.getProperty("spider.adapt", ".");
        com.github.catvod.utils.Asset.put("js/lib/http.js", read(new File(base, "assets/js/lib/http.js").getAbsolutePath()));

        HttpServer server = startServer();
        int port = server.getAddress().getPort();
        String backend = "okhttp3";

        final String[] keys = {"A", "B", "C", "D", "E", "F"};
        final int[] delays = {700, 250, 550, 100, 450, 350}; // 乱序，总和 2400ms，最大 700ms
        long sumDelay = 0, maxDelay = 0;
        for (int d : delays) { sumDelay += d; maxDelay = Math.max(maxDelay, d); }

        for (int i = 0; i < keys.length; i++)
            com.github.catvod.utils.Asset.put("assets://tests/real_" + keys[i] + ".js", source(keys[i], port, delays[i]));

        Startup startup = new Startup();
        QuickJsEngine engine = startup.engine();
        System.out.println("========== 真实 HTTP 请求性能 / 异步验证 [backend=" + backend + "] ==========");
        System.out.println("server=127.0.0.1:" + port + "  延迟=" + Arrays.toString(delays)
                + "  总和=" + sumDelay + "ms  最大=" + maxDelay + "ms");
        try {
            /* ===== 场景 A：逐次调用 searchContentAsync（当前 Spider 接口语义） ===== */
            arrivals.clear();
            List<Spider> spiders = new ArrayList<>();
            for (String key : keys)
                spiders.add(startup.spider("spider_" + key, "assets://tests/real_" + key + ".js"));

            ExecutorService callers = Executors.newFixedThreadPool(keys.length);
            long tA0 = System.nanoTime();
            List<Future<String>> futs = new ArrayList<>();
            for (int i = 0; i < keys.length; i++) {
                final String key = keys[i];
                final Spider sp = spiders.get(i);
                futs.add(callers.submit(() -> sp.searchContentAsync("kw" + key, false).get(20, TimeUnit.SECONDS)));
            }
            for (int i = 0; i < keys.length; i++) {
                String key = keys[i];
                String raw = futs.get(i).get(20, TimeUnit.SECONDS);
                Map<String, Object> m = json(raw);
                ok("A 源" + key + " 真实HTTP返回非null", m != null, "raw=" + raw);
                if (m != null) {
                    String body = String.valueOf(m.get("body"));
                    ok("A 源" + key + " 结果不串扰",
                            key.equals(m.get("key")) && ("kw" + key).equals(m.get("wd"))
                                    && body.contains("BODY[" + key + ":kw" + key + "]"),
                            "m=" + m);
                }
            }
            long tA = System.nanoTime() - tA0;
            callers.shutdownNow();
            String[] aIds = new String[keys.length];
            for (int i = 0; i < keys.length; i++) aIds[i] = keys[i] + "_kw" + keys[i];

            /* ===== 场景 B：批量并发（底层 API，所有 async 同时挂起，HTTP 真并发） ===== */
            // 不清 arrivals：A/B 的 key 前缀不同（A_kwA vs BA_WBA），保留两者以便对比到达时刻。
            final String[] bk = {"BA", "BB", "BC", "BD", "BE", "BF"};
            final int[] bd = {700, 250, 550, 100, 450, 350};
            for (int i = 0; i < bk.length; i++)
                com.github.catvod.utils.Asset.put("assets://tests/real_" + bk[i] + ".js", source(bk[i], port, bd[i]));
            List<Spider> bSpiders = new ArrayList<>();
            for (String k : bk)
                bSpiders.add(startup.spider("spider_" + k, "assets://tests/real_" + k + ".js"));

            long tB0 = System.nanoTime();
            CompletableFuture<String[]> bf = new CompletableFuture<>();
            engine.execute(() -> {
                synchronized (engine.lock()) {
                    try {
                        for (int i = 0; i < bk.length; i++) {
                            long ctx = bSpiders.get(i).contextHandle();
                            String expr = "(async function(){ globalThis.__bret = await req('http://127.0.0.1:"
                                    + port + "/search?key=" + bk[i] + "&wd=W" + bk[i] + "&delay=" + bd[i] + "'); })();";
                            engine.isolate().evaluateAsync(ctx, expr, "real_b_" + bk[i] + ".js");
                        }
                        long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(15);
                        while (System.nanoTime() < deadline) {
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
            String[] bres = bf.get(20, TimeUnit.SECONDS);
            long tB = System.nanoTime() - tB0;
            for (int i = 0; i < bk.length; i++) {
                String v = bres[i];
                ok("B 源" + bk[i] + " 真实HTTP乱序返回不串扰",
                        v != null && v.contains("BODY[" + bk[i] + ":W" + bk[i] + "]"), "v=" + v);
            }
            String[] bIds = new String[bk.length];
            for (int i = 0; i < bk.length; i++) bIds[i] = bk[i] + "_W" + bk[i];

            /* ===== 硬证据：请求到达跨度 + 总耗时 ===== */
            printArrivals("A 逐次调用", aIds);
            printArrivals("B 批量并发", bIds);
            long spanA = arrivalSpan(aIds), spanB = arrivalSpan(bIds);
            long msA = tA / 1_000_000L, msB = tB / 1_000_000L;

            System.out.println("  【总耗时】 逐次=" + msA + "ms   批量=" + msB + "ms");
            System.out.println("  【到达跨度】逐次=" + spanA / 1_000_000L + "ms   批量=" + spanB / 1_000_000L + "ms");
            System.out.println("  【理论】   串行下界≈" + sumDelay + "ms  并行下界≈" + maxDelay + "ms  "
                    + "加速比≈" + String.format("%.2f", (double) tA / Math.max(1, tB)) + "x");

            ok("HTTP 传输层真并发：批量模式请求几乎同时到达(<150ms)", spanB < 150_000_000L,
                    "spanB=" + spanB / 1_000_000L + "ms");
            // L3：逐次调用 searchContentAsync 亦经统一事件循环并发执行，不再队头阻塞。
            // 首次含模块编译固定开销，故到达跨度放宽到 <串行跨度*0.8，总耗时 <总和*0.75。
            ok("逐次调用请求到达重叠(L3 并发，<串行跨度*0.8)",
                    spanA < (sumDelay - maxDelay) * 0.8 * 1_000_000L, "spanA=" + spanA / 1_000_000L + "ms");
            ok("批量模式总耗时接近并行下界(<总和*0.6)", tB < sumDelay * 0.6 * 1_000_000L, "msB=" + msB);
            ok("逐次调用总耗时接近并行下界(L3,<总和*0.75)", tA < sumDelay * 0.75 * 1_000_000L, "msA=" + msA);
            ok("HTTP 调用次数=源数×2(两场景)", arrivals.size() == keys.length * 2, "arrivals=" + arrivals.size());

            for (Spider sp : spiders) sp.close();
            for (Spider sp : bSpiders) sp.close();
            ok("铁律 全部源销毁无崩溃", true, "");

            System.out.println("  ======== 结论 ========");
            System.out.println("  HTTP 传输层：真异步/真并发（" + backend + " 后端 enqueue/sendAsync + 后台线程池 + PendingPromise）");
            System.out.println("  逐次 searchContentAsync：L3 统一事件循环并发（多源挂起 + 统一泵，不再队头阻塞）");
            System.out.println("  批量并发模式：端到端并行（HTTP 同时发起 + 统一泵，加速比见上）");
        } finally {
            startup.close();
            server.stop(0);
        }
        System.out.println("========== RESULT: " + pass + " passed, " + fail + " failed ==========");
        if (fail > 0) System.exit(1);
    }
}
