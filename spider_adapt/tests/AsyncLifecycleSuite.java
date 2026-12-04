import com.whl.quickjs.wrapper.QuickJSIsolate;

import java.util.Objects;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.atomic.AtomicReference;

/**
 * 异步生命周期加固验证套件（#107：PendingPromise 状态机 + 引擎优雅关闭）。
 *
 * <p>覆盖：
 * <ul>
 *   <li>once 门控：同一 PendingPromise 多次 resolve/reject/resolveObject 只有第一个生效，
 *       杜绝「正常回调 + 超时兜底」竞态导致的 double-settle 污染；</li>
 *   <li>并发争用：多线程同时 settle 不同值，结果确定为其中之一且引擎存活；</li>
 *   <li>关闭安全：引擎 close 幂等；close 后 Promise.resolve 静默不崩溃；close 后创建 Promise
 *       抛受检异常而非 native 崩溃；</li>
 *   <li>中断可复用：requestInterrupt 后引擎仍能正常求值。</li>
 * </ul>
 * 铁律：不崩溃、不卡死、不泄露。
 */
public class AsyncLifecycleSuite {
    static { System.loadLibrary("qjsiso"); }
    static int pass = 0, fail = 0;

    static void ok(String name, boolean cond, String detail) {
        if (cond) { pass++; System.out.println("  OK   " + name); }
        else { fail++; System.out.println("FAIL   " + name + " :: " + detail); }
    }
    static void eq(String name, Object expect, Object actual) {
        ok(name, Objects.equals(expect, actual), "expect=" + expect + " actual=" + actual);
    }

    /** 泵送事件循环直到 JS 全局 __r 达到非 null 或超时。 */
    static Object pumpFor(QuickJSIsolate iso, long ctx, String global, int maxTicks) {
        Object v = null;
        for (int i = 0; i < maxTicks; i++) {
            iso.pumpEventLoop(ctx, 64);
            v = iso.getProperty(ctx, global);
            if (v != null) break;
            try { Thread.sleep(1); } catch (InterruptedException e) { Thread.currentThread().interrupt(); break; }
        }
        return v;
    }

    /** 用例1：once 门控 —— 多次 resolve 只有第一个生效。 */
    static void caseOnceResolve() {
        System.out.println("-- once 门控：resolve 幂等 --");
        final QuickJSIsolate iso = new QuickJSIsolate();
        try {
            long ctx = iso.getMainContext();
            iso.registerFunction(ctx, "fireMulti", a -> {
                QuickJSIsolate.PendingPromise pp = iso.createPromise();
                pp.resolve(1.0);   // 第一个生效
                pp.resolve(2.0);   // 应被 CAS 拦截
                pp.reject("late"); // 应被 CAS 拦截
                return pp;
            });
            iso.evaluateAsync(ctx,
                    "globalThis.__r = null; fireMulti().then(function(v){globalThis.__r=v;})" +
                    ".catch(function(e){globalThis.__r='REJECT:'+e;});", "once1.js");
            Object v = pumpFor(iso, ctx, "__r", 300);
            eq("多次 resolve 取第一个值", Double.valueOf(1.0),
                    v instanceof Number ? Double.valueOf(((Number) v).doubleValue()) : v);
        } finally { iso.close(); }
    }

    /** 用例2：resolveObject 与后续 reject 争用。 */
    static void caseResolveObject() {
        System.out.println("-- once 门控：resolveObject 后再 reject --");
        final QuickJSIsolate iso = new QuickJSIsolate();
        try {
            long ctx = iso.getMainContext();
            iso.registerFunction(ctx, "fireObj", a -> {
                QuickJSIsolate.PendingPromise pp = iso.createPromise();
                java.util.Map<String, Object> m = new java.util.LinkedHashMap<>();
                m.put("code", 7);
                m.put("msg", "ok");
                pp.resolveObject(m);
                pp.resolve("overwritten");
                pp.reject("late-reject");
                return pp;
            });
            iso.evaluateAsync(ctx,
                    "globalThis.__r = null; fireObj().then(function(v){globalThis.__r=v;})" +
                    ".catch(function(e){globalThis.__r='REJECT:'+e;});", "once2.js");
            Object v = pumpFor(iso, ctx, "__r", 300);
            ok("resolveObject 结果未被覆盖", v instanceof java.util.Map, "v=" + v);
            if (v instanceof java.util.Map) {
                eq("对象字段 code", Integer.valueOf(7), ((java.util.Map<?, ?>) v).get("code"));
                eq("对象字段 msg", "ok", ((java.util.Map<?, ?>) v).get("msg"));
            }
        } finally { iso.close(); }
    }

    /** 用例3：并发 settle 争用，结果确定且引擎存活。 */
    static void caseConcurrentSettle() {
        System.out.println("-- 并发 settle：多线程争用 --");
        final QuickJSIsolate iso = new QuickJSIsolate();
        try {
            long ctx = iso.getMainContext();
            final AtomicReference<QuickJSIsolate.PendingPromise> ref = new AtomicReference<>();
            iso.registerFunction(ctx, "race", a -> {
                QuickJSIsolate.PendingPromise pp = iso.createPromise();
                ref.set(pp);
                return pp;
            });
            iso.evaluateAsync(ctx,
                    "globalThis.__r = null; race().then(function(v){globalThis.__r=v;});", "race.js");
            int N = 8;
            final CountDownLatch start = new CountDownLatch(1);
            final CountDownLatch done = new CountDownLatch(N);
            for (int i = 0; i < N; i++) {
                final double val = i + 1;
                new Thread(() -> {
                    try { start.await(); } catch (InterruptedException e) { Thread.currentThread().interrupt(); }
                    ref.get().resolve(val);
                    done.countDown();
                }).start();
            }
            start.countDown();
            try { done.await(); } catch (InterruptedException e) { ok("并发 settle 线程收敛", false, "interrupted"); }
            Object v = pumpFor(iso, ctx, "__r", 300);
            ok("并发 settle 得到确定数值", v instanceof Number, "v=" + v);
            if (v instanceof Number) {
                double d = ((Number) v).doubleValue();
                ok("结果在 [1..8] 范围", d >= 1.0 && d <= 8.0, "v=" + d);
            }
            eq("并发后 isSettled=true", Boolean.TRUE, ref.get().isSettled());
            eq("并发后引擎存活", Integer.valueOf(5), iso.evaluate(ctx, "5"));
        } finally { iso.close(); }
    }

    /** 用例4：close 后 Promise.resolve 静默不崩溃。 */
    static void caseResolveAfterClose() {
        System.out.println("-- 关闭安全：close 后 resolve 不崩溃 --");
        QuickJSIsolate iso = new QuickJSIsolate();
        QuickJSIsolate.PendingPromise orphan = iso.createPromise(iso.getMainContext());
        iso.close();
        try {
            orphan.resolve(9.0);
            orphan.resolveObject(java.util.Collections.singletonMap("k", "v"));
            orphan.reject("after-close");
            ok("close 后多次 resolve 不崩溃", true, "no throw");
        } catch (Throwable t) {
            ok("close 后多次 resolve 不崩溃", false, t.toString());
        }
        ok("close 后 isSettled 已置位", orphan.isSettled(), "settled=false");
    }

    /** 用例5：close 幂等 + close 后 createPromise 受控异常。 */
    static void caseCloseIdempotent() {
        System.out.println("-- 关闭安全：幂等与受控异常 --");
        QuickJSIsolate iso = new QuickJSIsolate();
        iso.close();
        iso.close();
        ok("close 幂等不崩溃", true, "two close ok");
        try {
            iso.createPromise();
            ok("close 后 createPromise 抛异常", false, "未抛异常");
        } catch (RuntimeException e) {
            ok("close 后 createPromise 抛异常", true, e.getClass().getSimpleName());
        }
    }

    /** 用例6：requestInterrupt 后引擎可复用。 */
    static void caseInterruptReusable() {
        System.out.println("-- 中断可复用 --");
        QuickJSIsolate iso = new QuickJSIsolate();
        try {
            long ctx = iso.getMainContext();
            iso.requestInterrupt();
            eq("中断后仍可求值", Integer.valueOf(6), iso.evaluate(ctx, "6"));
        } finally { iso.close(); }
    }

    public static void main(String[] args) {
        System.out.println("========== 异步生命周期加固 (AsyncLifecycleSuite / #107) ==========");
        caseOnceResolve();
        caseResolveObject();
        caseConcurrentSettle();
        caseResolveAfterClose();
        caseCloseIdempotent();
        caseInterruptReusable();
        System.out.println("RESULT: pass=" + pass + " fail=" + fail);
        if (fail > 0) System.exit(1);
    }
}
