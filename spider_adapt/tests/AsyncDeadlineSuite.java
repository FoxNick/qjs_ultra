import com.whl.quickjs.wrapper.*;

import java.util.*;

/**
 * C 层 deadline 驱动泵送加固套件。
 *
 * <p>验证 pumpUntilIdleBudget 的核心契约：单次 JNI 调用内用相对预算约束整个泵送循环，
 * 某个 job 内含死循环时，C 层 interrupt handler 在预算耗尽处中断 JS，本次调用不再
 * 无限挂起；超时经 status[0] 回传而非抛 Java 异常；中断后引擎仍可复用。
 *
 * <p>铁律：不崩溃、不卡死、句柄全部释放。
 */
public class AsyncDeadlineSuite {
    static { System.loadLibrary("qjsiso"); }
    static int pass = 0, fail = 0;

    static void ok(String name, boolean cond) { ok(name, cond, ""); }
    static void ok(String name, boolean cond, String detail) {
        if (cond) { pass++; System.out.println("  OK   " + name); }
        else { fail++; System.out.println("FAIL   " + name + " :: " + detail); }
    }
    static void eq(String name, Object expect, Object actual) {
        ok(name, Objects.equals(expect, actual), "expect=" + expect + " actual=" + actual);
    }

    public static void main(String[] args) {
        System.out.println("========== C 层 deadline 泵送加固 (AsyncDeadlineSuite) ==========");
        deadLoopJobInterrupted();
        normalAsyncNotTimedOut();
        engineReusableAfterInterrupt();
        repeatedInterruptNoLeak();
        subContextDeadline();
        System.out.println("RESULT: pass=" + pass + " fail=" + fail);
        if (fail > 0) System.exit(1);
    }

    /** 核心：Promise job 内死循环，被 200ms 预算中断，status=true，不抛异常、不卡死。 */
    static void deadLoopJobInterrupted() {
        System.out.println("-- job 内死循环被预算中断 --");
        try (QuickJSIsolate iso = new QuickJSIsolate()) {
            long ctx = iso.getMainContext();
            iso.evaluateAsync(ctx,
                "globalThis.__done = 0; Promise.resolve().then(function(){ while(true){} }).then(function(){ globalThis.__done = 1; });",
                "deadloop.js");
            boolean[] status = new boolean[1];
            long t0 = System.nanoTime();
            int jobs = iso.pumpUntilIdleBudget(ctx, 64, 200L, status);
            long elapsedMs = (System.nanoTime() - t0) / 1_000_000L;
            ok("死循环被中断且回传超时标志", status[0], "jobs=" + jobs);
            ok("中断在合理时间内返回(未永久卡死)", elapsedMs < 3000L, "elapsedMs=" + elapsedMs);
            eq("中断后 __done 未置位(死循环未跑完)", 0L,
                ((Number) iso.evaluate(ctx, "globalThis.__done", "t.js")).longValue());
        } catch (Throwable t) {
            ok("死循环被中断且回传超时标志", false, "threw: " + t);
        }
    }

    /** 正常异步 Promise 链（无死循环）在预算内完成，status 保持 false，结果正确。 */
    static void normalAsyncNotTimedOut() {
        System.out.println("-- 正常异步链在预算内完成 --");
        try (QuickJSIsolate iso = new QuickJSIsolate()) {
            long ctx = iso.getMainContext();
            iso.evaluateAsync(ctx,
                "globalThis.__r = 0; Promise.resolve().then(function(){ globalThis.__r = 6 * 7; });",
                "ok.js");
            boolean[] status = new boolean[1];
            iso.pumpUntilIdleBudget(ctx, 64, 1000L, status);
            ok("正常链未误报超时", !status[0]);
            eq("正常链结果正确", 42L,
                ((Number) iso.evaluate(ctx, "globalThis.__r", "t.js")).longValue());
        } catch (Throwable t) {
            ok("正常链未误报超时", false, "threw: " + t);
        }
    }

    /** 被中断后同一 context 可继续求值/泵送（interrupt 状态已正确 reset）。 */
    static void engineReusableAfterInterrupt() {
        System.out.println("-- 中断后引擎可复用 --");
        try (QuickJSIsolate iso = new QuickJSIsolate()) {
            long ctx = iso.getMainContext();
            iso.evaluateAsync(ctx, "Promise.resolve().then(function(){ while(true){} });", "d.js");
            boolean[] s1 = new boolean[1];
            iso.pumpUntilIdleBudget(ctx, 32, 100L, s1);
            ok("首次泵送超时", s1[0]);
            // 复用：新的求值 + 泵送应正常
            iso.evaluateAsync(ctx, "globalThis.__x = 0; Promise.resolve().then(function(){ globalThis.__x = 123; });", "r.js");
            boolean[] s2 = new boolean[1];
            iso.pumpUntilIdleBudget(ctx, 32, 1000L, s2);
            ok("复用后未误报超时", !s2[0]);
            eq("复用后结果正确", 123L,
                ((Number) iso.evaluate(ctx, "globalThis.__x", "t.js")).longValue());
        } catch (Throwable t) {
            ok("中断后引擎可复用", false, "threw: " + t);
        }
    }

    /** 多次中断循环不泄露/不崩溃（预算反复设置与清理）。 */
    static void repeatedInterruptNoLeak() {
        System.out.println("-- 多次中断循环稳定性 --");
        try (QuickJSIsolate iso = new QuickJSIsolate()) {
            long ctx = iso.getMainContext();
            for (int i = 0; i < 20; i++) {
                iso.evaluateAsync(ctx, "Promise.resolve().then(function(){ while(true){} });", "d.js");
                boolean[] s = new boolean[1];
                iso.pumpUntilIdleBudget(ctx, 16, 30L, s);
                if (!s[0]) { ok("第 " + i + " 次中断生效", false); return; }
            }
            ok("20 次中断循环全部生效且引擎存活", true);
            eq("循环后仍能求值", 9L, ((Number) iso.evaluate(ctx, "3*3", "t.js")).longValue());
        } catch (Throwable t) {
            ok("多次中断循环稳定性", false, "threw: " + t);
        }
    }

    /** 子 context 上的预算同样生效（deadline 是 runtime 级但按 context 泵送）。 */
    static void subContextDeadline() {
        System.out.println("-- 子 context 预算生效 --");
        try (QuickJSIsolate iso = new QuickJSIsolate()) {
            long sub = iso.createSubContext();
            iso.evaluateAsync(sub, "Promise.resolve().then(function(){ while(true){} });", "d.js");
            boolean[] s = new boolean[1];
            long t0 = System.nanoTime();
            iso.pumpUntilIdleBudget(sub, 32, 150L, s);
            long elapsedMs = (System.nanoTime() - t0) / 1_000_000L;
            ok("子 context 死循环被中断", s[0], "elapsedMs=" + elapsedMs);
            ok("子 context 未卡死", elapsedMs < 3000L, "elapsedMs=" + elapsedMs);
            iso.destroySubContext(sub);
        } catch (Throwable t) {
            ok("子 context 预算生效", false, "threw: " + t);
        }
    }
}
