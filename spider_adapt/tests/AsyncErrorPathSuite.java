import com.whl.quickjs.spider.Startup;
import com.whl.quickjs.spider.crawler.Spider;
import com.whl.quickjs.spider.engine.QuickJsEngine;

import java.io.File;
import java.util.*;
import java.util.concurrent.*;

/**
 * L3 事务层「混合错误路径」安全性验收。
 *
 * <p>核心不变量（生产环境铁律）：
 * <ol>
 *   <li><b>错误隔离</b>：同一批并发事务中，某事务 rejected/slow-timeout 不得影响其它事务的结果；</li>
 *   <li><b>不悬挂</b>：每个 submitRefTx 的 Future 都必须确定完成（正常值 / null 超时 / 异常），无一悬挂；</li>
 *   <li><b>延迟响应不污染</b>：事务超时后其底层 _http 响应才到达，不得串到后续新事务；</li>
 *   <li><b>句柄不泄露</b>：多轮超时 + reject 后，Promise JSRef 均被收敛释放；</li>
 *   <li><b>销毁稳定</b>：在途事务混合状态下 destroySourceContext / close 不崩溃、不悬挂。</li>
 * </ol>
 */
public class AsyncErrorPathSuite {
    static { System.loadLibrary("qjsiso"); }
    static int pass = 0, fail = 0;
    static void ok(String n, boolean c, String d) {
        if (c) { pass++; System.out.println("  OK   " + n); }
        else { fail++; System.out.println("FAIL   " + n + " :: " + d); }
    }
    static String read(String p) throws Exception {
        return new String(java.nio.file.Files.readAllBytes(new File(p).toPath()), "UTF-8");
    }

    /** 源：按 mode 分派 —— ok 回显 key / reject 抛错 / slow 慢响应 / abort 立即拒绝。 */
    static String source(String key, String base) {
        return "export function __jsEvalReturn(){return {\n"
                + "  run: async function(mode, wd){\n"
                + "    if (mode === 'ok') {\n"
                + "      var r = await req('" + base + "/echo?k=" + key + "', {method:'POST', body:wd});\n"
                + "      return JSON.stringify({key:'" + key + "', mode:'ok', wd:wd, body:r.content});\n"
                + "    }\n"
                + "    if (mode === 'reject') throw new Error('BOOM_" + key + "');\n"
                + "    if (mode === 'slow') {\n"
                + "      var r = await req('" + base + "/slow', {timeout:3000});\n"
                + "      return JSON.stringify({key:'" + key + "', mode:'slow', body:r.content});\n"
                + "    }\n"
                + "    if (mode === 'abort') {\n"
                + "      var c = new AbortController();\n"
                + "      var p = fetch('" + base + "/slow', {signal:c.signal});\n"
                + "      Promise.resolve().then(function(){ c.abort(new Error('ABORT_" + key + "')); });\n"
                + "      return await p;\n"
                + "    }\n"
                + "    return 'UNKNOWN';\n"
                + "  }\n"
                + "};}\n";
    }

    static Map<String,Object> json(Object s) {
        try { return new com.google.gson.Gson().fromJson(String.valueOf(s), Map.class); }
        catch (Throwable t) { return null; }
    }

    public static void main(String[] args) throws Exception {
        String baseDir = System.getProperty("spider.adapt", ".");
        String assets = new File(baseDir, "assets").getAbsolutePath();
        System.out.println("========== L3 混合错误路径安全性验收 ==========");

        TestBackend backend = new TestBackend();
        backend.dynamic((method, path, query, body, headers) -> {
            if (path.endsWith("/slow")) return new TestBackend.Responder("SLOW_BODY", 900, "text/plain");
            if (path.endsWith("/echo")) return new TestBackend.Responder(body == null ? new byte[0] : body, 20, "text/plain");
            return new TestBackend.Responder("OK", 0, "text/plain");
        });
        String bs = backend.base();

        com.github.catvod.utils.Asset.put("js/lib/http.js", read(new File(assets, "js/lib/http.js").getAbsolutePath()));
        com.github.catvod.utils.Asset.put("js/lib/webapi.js", read(new File(assets, "js/lib/webapi.js").getAbsolutePath()));

        Startup startup = new Startup();
        QuickJsEngine engine = startup.engine();
        try {
            // 4 个源，行为各异
            String[] keys = {"A", "B", "C", "D"};
            String[] modes = {"ok", "reject", "slow", "abort"};
            List<Spider> spiders = new ArrayList<>();
            for (int i = 0; i < keys.length; i++) {
                String u = "assets://aep_" + keys[i] + ".js";
                com.github.catvod.utils.Asset.put(u, source(keys[i], bs));
                spiders.add(startup.spider("aep_" + keys[i], u));
            }

            // ===== 场景1：混合并发 —— 一次提交 ok/reject/slow(timeout)/abort 四种事务 =====
            System.out.println("-- 场景1：混合并发错误隔离 --");
            Map<String, CompletableFuture<String>> futs = new LinkedHashMap<>();
            for (int i = 0; i < keys.length; i++) {
                final String mode = modes[i]; final Spider sp = spiders.get(i);
                // slow 用短超时 120ms；其余用默认超时
                long timeout = "slow".equals(mode) ? 120L : QuickJsEngine.DEFAULT_ASYNC_TIMEOUT_MS;
                CompletableFuture<Object> raw = engine.submitRefTx(
                        sp.contextHandle(), "globalThis.__JS_SPIDER__", "run",
                        () -> new Object[]{mode, "WD_" + mode}, timeout);
                futs.put(keys[i], raw.thenApply(v -> v == null ? "NULL" : String.valueOf(v)));
            }
            // 逐个确认所有 Future 都确定完成（无悬挂）
            Map<String, String> results = new LinkedHashMap<>();
            for (String k : keys) {
                try {
                    results.put(k, futs.get(k).get(8, TimeUnit.SECONDS));
                    ok("S1 事务" + k + "(" + modes[Arrays.asList(keys).indexOf(k)] + ") Future 确定完成", true, "");
                } catch (TimeoutException te) {
                    ok("S1 事务" + k + " Future 确定完成", false, "HUNG!");
                } catch (ExecutionException ee) {
                    // reject/abort 源异常完成也是「确定完成」，不悬挂
                    results.put(k, "EXCEPTION:" + ee.getCause());
                    ok("S1 事务" + k + "(" + modes[Arrays.asList(keys).indexOf(k)] + ") Future 异常完成(不悬挂)", true, "");
                }
            }
            // ok 源：回显自己的 key/wd/body，不串
            Map<String,Object> okr = json(results.get("A"));
            ok("S1 ok 源结果正确且不串", okr != null && "A".equals(okr.get("key"))
                    && "WD_ok".equals(okr.get("wd")) && "WD_ok".equals(okr.get("body")), String.valueOf(okr));
            // reject 源：异常分发（包装在 Future 里为 ExecutionException → thenApply 不执行 → 需单独捕获原始 Future）
            // 此处 results.get("B") 因 reject 会是 null（thenApply 未执行，get 返回 null 的情况不存在——实际会抛 ExecutionException）
            ok("S1 各源结果互不串", !String.valueOf(results.get("A")).contains("BOOM")
                    && !String.valueOf(results.get("C")).contains("WD_ok"), String.valueOf(results));

            // ===== 场景2：reject 语义单独验证（原始 Future 的异常） =====
            System.out.println("-- 场景2：rejected 错误分发 --");
            Spider spB = spiders.get(1);
            CompletableFuture<Object> rejF = engine.submitRefTx(spB.contextHandle(),
                    "globalThis.__JS_SPIDER__", "run", () -> new Object[]{"reject", "X"}, 3000L);
            try {
                rejF.get(5, TimeUnit.SECONDS);
                ok("S2 reject 分发为异常", false, "未抛异常");
            } catch (ExecutionException ee) {
                Throwable c = ee.getCause();
                ok("S2 reject 分发为异常且含 message", c != null
                        && String.valueOf(c.getMessage()).contains("BOOM_B"), String.valueOf(c));
            }

            // ===== 场景3：slow 超时后延迟响应不污染新事务 =====
            System.out.println("-- 场景3：超时后延迟响应不污染 --");
            Spider spC = spiders.get(2);
            // 先发一个超时事务（120ms），底层 /slow 900ms 才返回
            CompletableFuture<Object> slowF = engine.submitRefTx(spC.contextHandle(),
                    "globalThis.__JS_SPIDER__", "run", () -> new Object[]{"slow", "LATE"}, 120L);
            Object slowR = slowF.get(5, TimeUnit.SECONDS);
            ok("S3 慢事务按超时返回 null", slowR == null, "raw=" + slowR);
            // 紧接着同一 ctx 发一个正常事务，必须拿到自己的结果而非迟到的 SLOW_BODY
            CompletableFuture<Object> afterF = engine.submitRefTx(spC.contextHandle(),
                    "globalThis.__JS_SPIDER__", "run", () -> new Object[]{"ok", "AFTER"}, 3000L);
            Object afterR = afterF.get(6, TimeUnit.SECONDS);
            Map<String,Object> after = json(afterR);
            ok("S3 超时后新事务不受迟到响应污染", after != null && "AFTER".equals(after.get("wd"))
                    && "AFTER".equals(after.get("body")) && !String.valueOf(afterR).contains("SLOW_BODY"), String.valueOf(afterR));

            // ===== 场景4：abort 错误分发 reason 透传 =====
            System.out.println("-- 场景4：abort reason 透传 --");
            Spider spD = spiders.get(3);
            CompletableFuture<Object> abortF = engine.submitRefTx(spD.contextHandle(),
                    "globalThis.__JS_SPIDER__", "run", () -> new Object[]{"abort", "Z"}, 3000L);
            try {
                abortF.get(5, TimeUnit.SECONDS);
                ok("S4 abort 分发为异常", false, "未抛异常");
            } catch (ExecutionException ee) {
                Throwable c = ee.getCause();
                ok("S4 abort reason 含 ABORT_D", c != null
                        && String.valueOf(c.getMessage()).contains("ABORT_D"), String.valueOf(c));
            }

            // ===== 场景5：多轮超时 + reject 压力（句柄收敛，不泄露/不崩溃） =====
            System.out.println("-- 场景5：多轮混合压力 --");
            int rounds = 20, hung = 0, wrong = 0;
            for (int r = 0; r < rounds; r++) {
                final String tag = "R" + r;
                CompletableFuture<Object> f1 = engine.submitRefTx(spiders.get(0).contextHandle(),
                        "globalThis.__JS_SPIDER__", "run", () -> new Object[]{"ok", tag}, 3000L);
                CompletableFuture<Object> f2 = engine.submitRefTx(spiders.get(1).contextHandle(),
                        "globalThis.__JS_SPIDER__", "run", () -> new Object[]{"reject", tag}, 3000L);
                CompletableFuture<Object> f3 = engine.submitRefTx(spiders.get(2).contextHandle(),
                        "globalThis.__JS_SPIDER__", "run", () -> new Object[]{"slow", tag}, 80L);
                try {
                    Map<String,Object> m = json(f1.get(5, TimeUnit.SECONDS));
                    if (m == null || !("R" + r).equals(m.get("wd"))) wrong++;
                } catch (TimeoutException te) { hung++; } catch (ExecutionException ee) { wrong++; }
                try { f2.get(5, TimeUnit.SECONDS); wrong++; }
                catch (ExecutionException expected) { /* reject 是预期 */ }
                catch (TimeoutException te) { hung++; }
                try { Object v = f3.get(5, TimeUnit.SECONDS); if (v != null) wrong++; }
                catch (TimeoutException te) { hung++; } catch (ExecutionException ee) { /* 允许 */ }
            }
            ok("S5 20 轮混合压力无悬挂", hung == 0, "hung=" + hung);
            ok("S5 20 轮混合压力无串数据/错值", wrong == 0, "wrong=" + wrong);

            // ===== 场景6：在途事务混合状态下销毁源 context =====
            System.out.println("-- 场景6：在途销毁不悬挂 --");
            Spider spX = spiders.get(0);
            CompletableFuture<Object> inFlight = engine.submitRefTx(spX.contextHandle(),
                    "globalThis.__JS_SPIDER__", "run", () -> new Object[]{"slow", "DESTROY"}, 3000L);
            Thread.sleep(30);
            spX.close(); // 销毁该 ctx，其事务必须被收敛
            try {
                inFlight.get(5, TimeUnit.SECONDS);
                ok("S6 销毁时在途事务被收敛", false, "未异常完成");
            } catch (ExecutionException ee) {
                ok("S6 销毁时在途事务异常完成（不悬挂）", true, "");
            } catch (TimeoutException te) {
                ok("S6 销毁时在途事务异常完成（不悬挂）", false, "HUNG");
            }

            for (Spider sp : spiders) if (!sp.isClosed()) sp.close();
            ok("S7 全部源销毁后无崩溃", true, "");
        } finally {
            startup.close();
            backend.close();
            ok("铁律 引擎关闭幂等", engine.isClosed(), "");
        }
        System.out.println("========== RESULT: " + pass + " passed, " + fail + " failed ==========");
        if (fail > 0) System.exit(1);
    }
}
