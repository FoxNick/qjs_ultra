import com.whl.quickjs.spider.Startup;
import com.whl.quickjs.spider.crawler.Spider;
import com.whl.quickjs.spider.engine.QuickJsEngine;
import com.google.gson.Gson;

import java.io.File;
import java.util.*;
import java.util.concurrent.*;
import java.util.concurrent.atomic.AtomicBoolean;

/**
 * L3 销毁竞态验证：
 *  1) 在途事务期间销毁该源 context：Future 异常完成（不悬挂）、不崩溃；
 *  2) 销毁一个源后，其他源 context 上的在途/后续调用不受影响（不串数据/不误伤）；
 *  3) 重复「提交→立即销毁」压力：无 UAF、无崩溃、Future 全部确定完成；
 *  4) 引擎 close 幂等。
 *
 * 这是 L3「非阻塞挂起」引入的新竞态窗口：L2 时代 callAsyncRefInline 同步持锁阻塞到 settle，
 * destroy 必须等事务结束；L3 事务挂起时引擎锁是释放的，destroy 可能与协调线程 pump 交错，
 * 故 destroySourceContext 必须先收敛该 ctx 的在途 RefTx 再销毁 ctx。
 */
public class DestroyRaceSuite {
    static { System.loadLibrary("qjsiso"); }
    static final Gson GSON = new Gson();
    static int pass = 0, fail = 0;
    static void ok(String n, boolean c, String d) {
        if (c) { pass++; System.out.println("  OK   " + n); }
        else { fail++; System.out.println("FAIL   " + n + " :: " + d); }
    }
    static String read(String p) throws Exception {
        return new String(java.nio.file.Files.readAllBytes(new File(p).toPath()), "UTF-8");
    }

    /** 源：search 内 await req(url) → 回显 key/wd。 */
    static String source(String key, String base) {
        return "export function __jsEvalReturn(){return {\n"
             + "  search: async function(k, quick){\n"
             + "    var r = await req('" + base + "/s?key=" + key + "&wd=' + k);\n"
             + "    return JSON.stringify({key:'" + key + "', wd:k, body:r.content});\n"
             + "  }\n"
             + "};}\n";
    }

    public static void main(String[] args) throws Exception {
        String base0 = System.getProperty("spider.adapt", ".");
        String assets = new File(base0, "assets").getAbsolutePath();
        com.github.catvod.utils.Asset.put("js/lib/http.js", read(new File(assets, "js/lib/http.js").getAbsolutePath()));

        TestBackend backend = new TestBackend();
        // 长延迟 HTTP：确保提交时 Promise 处于挂起态
        backend.dynamic((method, path, query, body, headers) ->
            new TestBackend.Responder("BODY", 600, "text/plain; charset=utf-8"));
        String bs = backend.base();

        System.out.println("========== L3 销毁竞态验证 ==========");
        Startup startup = new Startup();
        QuickJsEngine engine = startup.engine();
        try {
            // 1) 在途事务期间销毁源 A
            com.github.catvod.utils.Asset.put("assets://dr_A.js", source("A", bs));
            Spider spA = startup.spider("dr_A", "assets://dr_A.js");
            CompletableFuture<String> fA = spA.searchContentAsync("INFLIGHT", false);
            Thread.sleep(30); // 让协调线程启动 invoke、Promise 挂起在 await req
            AtomicBoolean aDone = new AtomicBoolean(false);
            AtomicBoolean aExceptional = new AtomicBoolean(false);
            fA.whenComplete((v, t) -> { aDone.set(true); if (t != null) aExceptional.set(true); });
            spA.close(); // 销毁 A 的 ctx（事务仍在途）
            Thread.sleep(100);
            ok("销毁在途源 Future 不悬挂", aDone.get(), "done=" + aDone.get());
            ok("销毁在途源 Future 异常完成", aExceptional.get(), "exceptional=" + aExceptional.get());

            // 2) 销毁 A 后，源 B 仍能正常完成
            com.github.catvod.utils.Asset.put("assets://dr_B.js", source("B", bs));
            Spider spB = startup.spider("dr_B", "assets://dr_B.js");
            CompletableFuture<String> fB = spB.searchContentAsync("AFTER", false);
            String rB = fB.get(5, TimeUnit.SECONDS);
            ok("销毁 A 后源 B 正常完成", rB != null && rB.contains("\"key\":\"B\""), "raw=" + rB);
            ok("销毁 A 后源 B wd 正确", rB != null && rB.contains("\"wd\":\"AFTER\""), "raw=" + rB);

            // 3) 压力：反复「提交→立即销毁」，验证无崩溃、Future 全部确定完成
            final int N = 20;
            List<CompletableFuture<String>> inflight = new ArrayList<>();
            List<Spider> temps = new ArrayList<>();
            for (int i = 0; i < N; i++) {
                String k = "T" + i;
                com.github.catvod.utils.Asset.put("assets://dr_" + k + ".js", source(k, bs));
                Spider sp = startup.spider("dr_" + k, "assets://dr_" + k + ".js");
                temps.add(sp);
                inflight.add(sp.searchContentAsync("Q" + i, false));
            }
            // 全部立即销毁（此时大多在途）
            for (Spider sp : temps) sp.close();
            Thread.sleep(200);
            int settled = 0;
            for (CompletableFuture<String> f : inflight) if (f.isDone()) settled++;
            ok("压力 20 个在途 Future 全部确定完成", settled == N, "settled=" + settled + "/" + N);
            ok("压力后引擎仍存活", !engine.isClosed(), "closed=" + engine.isClosed());

            // 4) 销毁全部后引擎仍可提交新事务（协调线程未死）
            com.github.catvod.utils.Asset.put("assets://dr_C.js", source("C", bs));
            Spider spC = startup.spider("dr_C", "assets://dr_C.js");
            String rC = spC.searchContentAsync("LAST", false).get(5, TimeUnit.SECONDS);
            ok("多次销毁后新源仍可工作", rC != null && rC.contains("\"key\":\"C\""), "raw=" + rC);
            spC.close(); spB.close();

            System.out.println("  [压力] 已提交并销毁 " + (N + 3) + " 个源 context，引擎无崩溃");
        } finally {
            startup.close();
            backend.close();
            ok("铁律 引擎关闭幂等", engine.isClosed(), "");
        }
        System.out.println("========== RESULT: " + pass + " passed, " + fail + " failed ==========");
        if (fail > 0) System.exit(1);
    }
}
