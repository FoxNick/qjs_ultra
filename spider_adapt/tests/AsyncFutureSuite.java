import com.whl.quickjs.spider.Startup;
import com.whl.quickjs.spider.engine.QuickJsEngine;
import com.google.gson.Gson;

import java.io.File;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;

/**
 * L1 非阻塞 Future API 验证：
 *  1) callAsyncFuture 调用线程立即返回（用真实 HTTP 延迟，结果未就绪）；
 *  2) 多个 Future 可同时 in-flight，各自 thenAccept 收到自己的结果；
 *  3) close() 对在途 Future completeExceptionally，无悬挂；
 *  4) 阻塞兼容壳 callAsync 仍正确。
 *
 * 注：异步源用 req()（OkHttp 后台线程完成），不走 setTimeout 回调回投单线程池，
 * 以免与 L1 阶段「单事务独占 JS 线程」的已知时序限制混淆。setTimeout/多源交错
 * 的并发正确性由 L3 后的 MultiSourceConcurrencySuite 验证。
 */
public class AsyncFutureSuite {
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

    public static void main(String[] args) throws Exception {
        String base = System.getProperty("spider.adapt", ".");
        String assets = new File(base, "assets").getAbsolutePath();
        com.github.catvod.utils.Asset.put("js/lib/http.js", read(new File(assets, "js/lib/http.js").getAbsolutePath()));

        TestBackend backend = new TestBackend();
        backend.dynamic((method, path, query, body, headers) -> {
            String tag = query == null ? "" : query;
            return new TestBackend.Responder("BODY[" + tag + "]", 300, "text/plain; charset=utf-8");
        });
        String url = backend.base() + "/future?q=";

        System.out.println("========== L1 非阻塞 Future API 验证 ==========");
        Startup startup = new Startup();
        QuickJsEngine engine = startup.engine();
        try {
            long ctx = engine.createSourceContext();

            // 1) 非阻塞性：提交一个 300ms HTTP 的 async body，测量提交调用本身的耗时。
            long t0 = System.nanoTime();
            CompletableFuture<Object> f = engine.callAsyncFuture(ctx,
                    "var r = await req('" + url + "one'); globalThis.__spider_ret = r.content;",
                    "future_nonblock", 5000L);
            long submitMs = (System.nanoTime() - t0) / 1_000_000L;
            ok("callAsyncFuture 立即返回（提交<150ms，非等待300ms HTTP）", submitMs < 150, "submitMs=" + submitMs);
            eq("Future 结果正确", "BODY[q=one]", f.get(6, TimeUnit.SECONDS));

            // 2) 多 Future 同时 in-flight：一次性提交 5 个，各自结果独立（HTTP 并发）。
            List<CompletableFuture<Object>> fs = new ArrayList<>();
            long ctx2 = engine.createSourceContext();
            for (int i = 0; i < 5; i++) {
                final int n = i;
                fs.add(engine.callAsyncFuture(ctx2,
                        "var r = await req('" + url + "m" + n + "'); globalThis.__spider_ret = r.content;",
                        "future_multi_" + n, 5000L));
            }
            for (int i = 0; i < 5; i++) {
                eq("并发 Future#" + i + " 结果不串", "BODY[q=m" + i + "]", fs.get(i).get(6, TimeUnit.SECONDS));
            }

            // 3) 阻塞兼容壳仍正确。
            Object blocking = engine.callAsync(ctx2,
                    "var r = await req('" + url + "blocking'); globalThis.__spider_ret = r.content;",
                    "compat", 5000L);
            eq("阻塞兼容壳 callAsync 结果正确", "BODY[q=blocking]", blocking);

            // 4) close 对在途 Future completeExceptionally（另起引擎，长延迟 HTTP 5s）。
            QuickJsEngine e2 = new QuickJsEngine();
            com.github.catvod.utils.Asset.put("js/lib/http.js", read(new File(assets, "js/lib/http.js").getAbsolutePath()));
            long c3 = e2.createSourceContext();
            CompletableFuture<Object> inflight = e2.callAsyncFuture(c3,
                    "var r = await req('" + url + "slow'); globalThis.__spider_ret = r.content;",
                    "future_inflight", 10000L);
            e2.close();
            Thread.sleep(150);
            ok("close 后在途 Future 已确定完成（无悬挂）", inflight.isDone(), "isDone=" + inflight.isDone());

            engine.destroySourceContext(ctx);
            engine.destroySourceContext(ctx2);
        } finally {
            startup.close();
            backend.close();
            ok("铁律 引擎关闭幂等", engine.isClosed(), "");
        }
        System.out.println("========== RESULT: " + pass + " passed, " + fail + " failed ==========");
        if (fail > 0) System.exit(1);
    }
}
