import com.whl.quickjs.wrapper.JSCallFunction;
import com.whl.quickjs.wrapper.QuickJSException;
import com.whl.quickjs.wrapper.QuickJSIsolate;

import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;

/**
 * 综合加固压力测试（方向5）。
 *
 * <p>反复执行本轮新增的加固路径，观察「native 内存 + Java 回调强引用 + 线程数」
 * 是否平台期稳定，杜绝内存泄露与异常崩溃（铁律）：
 * <ul>
 *   <li>方向2：emoji/中文/内嵌 \0 字符串高频往返（精准 UTF-8 转换路径）；</li>
 *   <li>方向1：Java 回调高频抛异常 -> native 捕获转 JS Error（异常路径无泄漏）；</li>
 *   <li>方向3：具名函数反复同名重注入（验证 Java 层强引用泄露修复）；</li>
 *   <li>方向4：PendingPromise 跨线程 resolve + 批量泵送高频循环。</li>
 * </ul>
 * 进程级单个 isolate 常驻，循环内创建/销毁子 context；RSS 平台期为权威判据。
 */
public class HardeningStress {
    static { System.loadLibrary("qjsiso"); }

    static long rssKb() {
        try {
            for (String line : java.nio.file.Files.readAllLines(java.nio.file.Paths.get("/proc/self/status"))) {
                if (line.startsWith("VmRSS:")) return Long.parseLong(line.trim().split("\\s+")[1]);
            }
        } catch (Throwable ignored) {}
        return -1;
    }

    public static void main(String[] args) throws Exception {
        final int rounds = args.length > 0 ? Integer.parseInt(args[0]) : 400;
        System.out.println("========== 综合加固压力测试 (rounds=" + rounds + ") ==========");
        QuickJSIsolate iso = new QuickJSIsolate();
        long rssWarm = -1, rssMid = -1, rssEnd = -1;
        try {
            for (int i = 0; i < rounds; i++) {
                long ctx = iso.createSubContext();
                try {
                    // 方向2：精准字符串高频往返
                    String s = "源😀" + i + "-中文🎬\u0000tail";
                    iso.setProperty(ctx, "s", s);
                    Object back = iso.getProperty(ctx, "s");
                    if (!s.equals(back)) throw new AssertionError("UTF-8 roundtrip mismatch @ " + i + ": " + back);

                    // 方向1：Java 异常高频穿透
                    final int tag = i;
                    iso.registerFunction(ctx, "boom", a -> { throw new IllegalStateException("BOOM-" + tag); });
                    try {
                        iso.evaluate(ctx, "boom();", "boom.js");
                        throw new AssertionError("exception swallowed @ " + i);
                    } catch (QuickJSException qe) {
                        String m = String.valueOf(qe.getMessage());
                        if (!m.contains("BOOM-" + tag)) throw new AssertionError("exception detail lost @ " + i + ": " + m);
                    }

                    // 方向3：同名重注入（验证强引用泄露修复）
                    iso.registerFunction(ctx, "echo", a -> a.length > 0 ? a[0] : null);
                    iso.registerFunction(ctx, "echo", a -> "v2");
                    Object echo = iso.callFunction(ctx, "echo", 1);
                    if (!"v2".equals(echo)) throw new AssertionError("re-register override failed @ " + i + ": " + echo);

                    // 方向4：跨线程 resolve + 批量泵
                    iso.registerFunction(ctx, "asyncRet", a -> {
                        QuickJSIsolate.PendingPromise pp = iso.createPromise(ctx);
                        new Thread(() -> pp.resolve(42.0)).start();
                        return pp;
                    });
                    iso.evaluateAsync(ctx, "globalThis.__r=0; asyncRet().then(function(v){globalThis.__r=v;});", "ar.js");
                    int ticks = 0;
                    Object r = null;
                    while (ticks++ < 100) {
                        iso.pumpUntilIdle(ctx, 64);
                        r = iso.getProperty(ctx, "__r");
                        if (r instanceof Number && ((Number) r).intValue() == 42) break;
                        try { Thread.sleep(1); } catch (InterruptedException ie) { Thread.currentThread().interrupt(); break; }
                    }
                    if (!(r instanceof Number) || ((Number) r).intValue() != 42)
                        throw new AssertionError("async resolve failed @ " + i + ": " + r);
                } finally {
                    iso.destroySubContext(ctx);
                }
                if (i == 9) rssWarm = rssKb();
                if (i == rounds / 2) rssMid = rssKb();
                if (i % 50 == 0) System.gc();
            }
            rssEnd = rssKb();
            long growth = rssMid > 0 && rssEnd > 0 ? rssEnd - rssMid : -1;
            /* ASAN 下其 quarantine 保留所有已释放内存，RSS 不作为泄漏判据
               （权威判据是 LSan 零 native 泄漏）；与 SpiderAdaptLeak 一致。 */
            boolean rssCheck = !Boolean.getBoolean("spider.leak.asan");
            boolean rssOk = !rssCheck || growth < 0 || growth < 12000; // 平台期：后半程增长 < 12MB
            System.out.println("RSS(kB): warm=" + rssWarm + " mid=" + rssMid + " end=" + rssEnd
                    + " growth=" + growth + " rssCheck=" + rssCheck);
            System.out.println(rssOk ? "HARDENING-STRESS: PASS" : "HARDENING-STRESS: FAIL");
            if (!rssOk) System.exit(1);
        } finally {
            iso.close();
        }
        System.out.println("========== DONE ==========");
    }
}
