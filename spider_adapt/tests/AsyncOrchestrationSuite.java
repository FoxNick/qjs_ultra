import com.whl.quickjs.spider.engine.QuickJsEngine;

import java.util.Objects;

/**
 * 异步编排正确性验证套件（#108 打磨①②：__spider_done 完成标志 + C 层 budget 泵送）。
 *
 * <p>核心回归点：旧逻辑以「__spider_ret != null」判定事务完成，源接口合法返回
 * undefined/null 时会跑满整个 timeoutMs（如 5s）才返回——确定的接口卡顿。
 * 现以事务 token 完成标志为准，done 后立即返回（ret 为 null 也是合法结果）。
 *
 * <p>覆盖：
 * <ul>
 *   <li>undefined/null 返回值快速返回（远小于 timeout）；</li>
 *   <li>正常返回值语义不变；</li>
 *   <li>异常路径仍原样抛错（finally 置 done 不改变异常语义）；</li>
 *   <li>连续事务 token 隔离（前一次残留不误判后一次）；</li>
 *   <li>引擎复用稳定。</li>
 * </ul>
 */
public class AsyncOrchestrationSuite {
    static { System.loadLibrary("qjsiso"); }
    static int pass = 0, fail = 0;

    static void ok(String name, boolean cond, String detail) {
        if (cond) { pass++; System.out.println("  OK   " + name); }
        else { fail++; System.out.println("FAIL   " + name + " :: " + detail); }
    }
    static void eq(String name, Object expect, Object actual) {
        ok(name, Objects.equals(expect, actual), "expect=" + expect + " actual=" + actual);
    }
    static void eqNum(String name, double expect, Object actual) {
        boolean match = actual instanceof Number && ((Number) actual).doubleValue() == expect;
        ok(name, match, "expect=" + expect + " actual=" + actual);
    }

    public static void main(String[] args) {
        System.out.println("========== 异步编排正确性 (AsyncOrchestrationSuite / #108) ==========");
        QuickJsEngine engine = new QuickJsEngine();
        try {
            long ctx = engine.createSourceContext();
            final long TIMEOUT = 5000L;

            // ---------- 用例1：body 返回 undefined → 快速返回 null ----------
            System.out.println("-- undefined 返回值快速返回 --");
            long t0 = System.nanoTime();
            Object r1 = L3TestBridge.call(engine, ctx, "globalThis.__spider_ret = undefined;", "undef", TIMEOUT);
            long ms1 = (System.nanoTime() - t0) / 1_000_000;
            eq("undefined 返回 null", null, r1);
            ok("undefined 未跑满超时(<1500ms)", ms1 < 1500, "elapsed=" + ms1 + "ms");

            // ---------- 用例2：body 完全不设置 ret → 快速返回 null ----------
            System.out.println("-- 无返回值(纯副作用)快速返回 --");
            long t1 = System.nanoTime();
            Object r2 = L3TestBridge.call(engine, ctx, "var __unused = 1 + 1;", "noret", TIMEOUT);
            long ms2 = (System.nanoTime() - t1) / 1_000_000;
            eq("无返回值返回 null", null, r2);
            ok("无返回值未跑满超时(<1500ms)", ms2 < 1500, "elapsed=" + ms2 + "ms");

            // ---------- 用例3：await 一个返回 undefined 的 promise ----------
            System.out.println("-- await undefined 快速返回 --");
            long t2 = System.nanoTime();
            Object r3 = L3TestBridge.call(engine, ctx,
                    "globalThis.__spider_ret = await Promise.resolve(undefined);", "awaitundef", TIMEOUT);
            long ms3 = (System.nanoTime() - t2) / 1_000_000;
            eq("await undefined 返回 null", null, r3);
            ok("await undefined 未跑满超时(<1500ms)", ms3 < 1500, "elapsed=" + ms3 + "ms");

            // ---------- 用例4：正常返回值语义不变 ----------
            System.out.println("-- 正常返回值 --");
            eq("字符串返回", "hello", L3TestBridge.call(engine, ctx,
                    "globalThis.__spider_ret = 'hello';", "str", TIMEOUT));
            eqNum("数值返回", 42.0, L3TestBridge.call(engine, ctx,
                    "globalThis.__spider_ret = 42;", "num", TIMEOUT));
            Object map = L3TestBridge.call(engine, ctx,
                    "globalThis.__spider_ret = {code: 0, list: [1,2,3]};", "obj", TIMEOUT);
            ok("对象返回为 Map", map instanceof java.util.Map, "v=" + map);

            // ---------- 用例5：异常路径仍原样抛错 ----------
            System.out.println("-- 异常路径 --");
            try {
                L3TestBridge.call(engine, ctx, "throw new RangeError('ORCH-BOOM');", "throw", TIMEOUT);
                ok("同步 throw 被抛出", false, "未抛异常");
            } catch (RuntimeException e) {
                ok("同步 throw 被抛出", true, e.getClass().getSimpleName());
            }
            try {
                L3TestBridge.call(engine, ctx,
                        "await Promise.reject(new Error('ASYNC-BOOM')); globalThis.__spider_ret=1;",
                        "reject", TIMEOUT);
                ok("await rejected 被抛出", false, "未抛异常");
            } catch (RuntimeException e) {
                ok("await rejected 被抛出", true, e.getClass().getSimpleName());
            }

            // ---------- 用例6：异常后引擎可复用 + token 隔离 ----------
            System.out.println("-- 异常后复用 + token 隔离 --");
            eq("异常后求值", "recovered", L3TestBridge.call(engine, ctx,
                    "globalThis.__spider_ret = 'recovered';", "reuse", TIMEOUT));
            // 连续 20 次 undefined/null 混合，验证 token 不串扰、无一次卡满超时
            long worst = 0;
            for (int i = 0; i < 20; i++) {
                long ts = System.nanoTime();
                Object rr = L3TestBridge.call(engine, ctx,
                        i % 2 == 0 ? "globalThis.__spider_ret=undefined;" : "globalThis.__spider_ret=7;",
                        "mix" + i, TIMEOUT);
                long ems = (System.nanoTime() - ts) / 1_000_000;
                if (ems > worst) worst = ems;
                if (i % 2 == 0) eq("mix" + i + " null", null, rr);
                else eqNum("mix" + i + " 7", 7.0, rr);
            }
            ok("20 次混合无一次卡满超时", worst < 1500, "worst=" + worst + "ms");

            // ---------- 用例7：eval 阶段同步死循环被超时中断（打磨③）----------
            System.out.println("-- eval 阶段同步死循环被超时中断 --");
            long t3 = System.nanoTime();
            boolean interrupted = false;
            try {
                L3TestBridge.call(engine, ctx, "while(true){}", "eval-spin", 800L);
            } catch (Throwable e) {
                // 中断异常或包了一层的 RuntimeException 均可接受，关键是没永久卡死
                interrupted = e instanceof RuntimeException || e instanceof Error;
                System.out.println("     中断异常类型: " + e.getClass().getSimpleName());
            }
            long ms4 = (System.nanoTime() - t3) / 1_000_000;
            ok("同步死循环抛异常", interrupted, "no exception");
            ok("同步死循环未永久卡死(<3000ms)", ms4 < 3000, "elapsed=" + ms4 + "ms");
            eq("中断后引擎仍存活", Integer.valueOf(11), engine.evaluate(ctx, "11", "after-spin.js"));

            eq("引擎最终存活", Integer.valueOf(9), engine.evaluate(ctx, "9", "final.js"));
        } finally {
            engine.close();
        }
        System.out.println("RESULT: pass=" + pass + " fail=" + fail);
        if (fail > 0) System.exit(1);
    }
}
