import com.whl.quickjs.spider.Startup;
import com.whl.quickjs.spider.crawler.Spider;
import com.whl.quickjs.spider.engine.QuickJsEngine;

import java.io.File;

/**
 * 铁律压力测试：反复创建/销毁源子 context，观察线程数与 RSS 是否线性增长。
 * 单运行时常驻，仅子 context 反复创建销毁，字节码缓存复用。
 */
public class SpiderAdaptLeak {
    static { System.loadLibrary("qjsiso"); }

    static long rssKb() {
        try {
            for (String line : java.nio.file.Files.readAllLines(java.nio.file.Paths.get("/proc/self/status"))) {
                if (line.startsWith("VmRSS:")) {
                    String[] p = line.trim().split("\\s+");
                    return Long.parseLong(p[1]);
                }
            }
        } catch (Throwable ignored) {}
        return -1;
    }

    static int spiderThreads() {
        ThreadGroup tg = Thread.currentThread().getThreadGroup();
        while (tg.getParent() != null) tg = tg.getParent();
        Thread[] a = new Thread[tg.activeCount() * 2];
        int n = tg.enumerate(a), c = 0;
        for (int i = 0; i < n; i++)
            if (a[i] != null && a[i].getName().startsWith("spider-js-")) c++;
        return c;
    }

    public static void main(String[] args) throws Exception {
        int rounds = args.length > 0 ? Integer.parseInt(args[0]) : 300;
        String base = System.getProperty("spider.adapt", ".");
        String assets = new File(base, "assets").getAbsolutePath();
        String sources = new File(base, "tests/sources").getAbsolutePath();
        // 真实本地 HTTP 后端（真 OkHttp 发包）+ Asset 供源（纯 Java 唯一路径模拟）
        TestBackend backend = new TestBackend();
        com.github.catvod.utils.Asset.put("js/lib/http.js",
                new String(java.nio.file.Files.readAllBytes(new File(assets, "js/lib/http.js").toPath()), "UTF-8"));
        Startup startup = new Startup();
        QuickJsEngine engine = startup.engine();

        com.github.catvod.utils.Asset.put("assets://tests/lib/util.js", "export function pick(o){return o&&o.v;}");
        com.github.catvod.utils.Asset.put("assets://tests/chain.js",
                "import {pick} from './lib/util.js';\n"
              + "export function __jsEvalReturn(){return { home:function(){return JSON.stringify({v:pick({v:'ok'})});} };}\n");

        long rss0 = -1, rssMid = -1, rssEnd = -1;
        try {
            for (int i = 0; i < rounds; i++) {
                Spider s = startup.spider("leak-" + i, "assets://tests/chain.js");
                String r = s.homeContentAsync(false).get();
                if (r == null || !r.contains("ok")) throw new AssertionError("bad result at " + i + ": " + r);
                s.close();
                if (i % 20 == 0) System.gc();
                if (i == rounds / 2) rssMid = rssKb();
                if (i == 9) rss0 = rssKb();
            }
            rssEnd = rssKb();
            int threads = spiderThreads();
            // ASAN 下其 quarantine 会保留所有已释放内存，RSS 不作为泄漏判据；
            // 权威判据是 LSan 零 native 泄漏 + 非 ASAN 构建的 RSS 平台期。
            boolean rssCheck = !Boolean.getBoolean("spider.leak.asan");
            boolean rssOk = !rssCheck || (rssEnd - rssMid) < 12000;
            System.out.println("rounds=" + rounds + " threads=" + threads
                    + " RSS(kB): warm=" + rss0 + " mid=" + rssMid + " end=" + rssEnd
                    + " rssCheck=" + rssCheck);
            boolean ok = threads <= 1 && rssOk;
            System.out.println(ok ? "LEAK-RESULT: PASS" : "LEAK-RESULT: FAIL");
            if (!ok) System.exit(1);
        } finally {
            startup.close();
            backend.close();
        }
    }
}
