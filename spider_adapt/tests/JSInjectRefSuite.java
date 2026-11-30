import com.whl.quickjs.wrapper.*;

import java.util.*;
import java.util.concurrent.atomic.AtomicReference;

/**
 * 注入函数 JSRef 形参（句柄式传参）功能套件。
 *
 * <p>验证：注入的 Java 回调可声明 JSRef 子类形参（JSObject/JSArray/JSFunction/JSPromise），
 * native 按掩码把复杂 JSValue retain 成句柄传入，Java 侧可原地读写/调用；
 * 回调返回后句柄由 native + Java 双保险释放，零泄露；基础类型仍值直通；
 * 无 JSRef 形参时走原值直通路径（向后兼容）。
 *
 * <p>铁律：杜绝内存泄露和异常崩溃；Java 业务层无泄露（句柄不逃逸引用表）。
 */
public class JSInjectRefSuite {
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
        System.out.println("========== 注入函数 JSRef 形参 (JSInjectRefSuite) ==========");
        objectParam();
        arrayParam();
        functionParam();
        promiseParam();
        mixedParams();
        autoCloseOnException();
        noRefMaskCompatible();
        multiContextReplay();
        System.out.println("RESULT: pass=" + pass + " fail=" + fail);
        if (fail > 0) System.exit(1);
    }

    /** JSObject 形参：Java 注入函数拿句柄原地改属性。 */
    static void objectParam() {
        System.out.println("-- JSObject 形参 --");
        try (QuickJSIsolate iso = new QuickJSIsolate()) {
            long ctx = iso.getMainContext();
            iso.installSharedFunction("bumpBase", args -> {
                JSObject o = (JSObject) args[0];
                int base = ((Number) o.get("base").toJava()).intValue();
                o.set("base", base + 1);
                return o.get("base").toJava();
            }, new boolean[]{true});
            Object r = iso.evaluate(ctx,
                    "var cfg={base:10}; var n=bumpBase(cfg); cfg.base+','+n", "o.js");
            eq("JSObject 形参原地改并回写", "11,11", r);
        } catch (Throwable t) {
            ok("JSObject 形参异常", false, String.valueOf(t));
        }
    }

    /** JSArray 形参：按下标读写 + length。 */
    static void arrayParam() {
        System.out.println("-- JSArray 形参 --");
        try (QuickJSIsolate iso = new QuickJSIsolate()) {
            long ctx = iso.getMainContext();
            iso.installSharedFunction("sumArr", args -> {
                JSArray a = (JSArray) args[0];
                int s = 0;
                for (int i = 0; i < a.length(); i++) s += ((Number) a.get(i).toJava()).intValue();
                a.set(0, 99);
                return s;
            }, new boolean[]{true});
            Object r = iso.evaluate(ctx,
                    "var a=[1,2,3]; var s=sumArr(a); s+','+a[0]", "a.js");
            eq("JSArray 形参读写", "6,99", r);
        } catch (Throwable t) {
            ok("JSArray 形参异常", false, String.valueOf(t));
        }
    }

    /** JSFunction 形参：Java 注入函数回调 JS 传入的函数（深度互调）。 */
    static void functionParam() {
        System.out.println("-- JSFunction 形参 --");
        try (QuickJSIsolate iso = new QuickJSIsolate()) {
            long ctx = iso.getMainContext();
            iso.installSharedFunction("applyFn", args -> {
                JSFunction fn = (JSFunction) args[0];
                int x = ((Number) args[1]).intValue();
                JSRef r = fn.call(x);
                Object v = r.toJava();
                r.close();
                return v;
            }, new boolean[]{true, false});
            Object r = iso.evaluate(ctx,
                    "applyFn(function(x){return x*3;}, 7)", "f.js");
            eq("JSFunction 形参回调", 21, r);
        } catch (Throwable t) {
            ok("JSFunction 形参异常", false, String.valueOf(t));
        }
    }

    /** JSPromise 形参：注入函数拿 Promise 句柄查状态（异步场景）。 */
    static void promiseParam() {
        System.out.println("-- JSPromise 形参 --");
        try (QuickJSIsolate iso = new QuickJSIsolate()) {
            long ctx = iso.getMainContext();
            AtomicReference<Integer> seen = new AtomicReference<>();
            iso.installSharedFunction("peekPromise", args -> {
                JSPromise p = (JSPromise) args[0];
                seen.set(p.state());
                int st = p.awaitSettled(32);
                Object v = p.result().toJava();
                return st + ":" + v;
            }, new boolean[]{true});
            Object r = iso.evaluate(ctx,
                    "peekPromise(Promise.resolve(5))", "p.js");
            eq("JSPromise 形参状态+结果", "1:5", r);
            ok("Promise 状态合法(非-1)", seen.get() >= JSPromise.PENDING && seen.get() <= JSPromise.REJECTED,
                    "seen=" + seen.get());
        } catch (Throwable t) {
            ok("JSPromise 形参异常", false, String.valueOf(t));
        }
    }

    /** 混合形参：基础值 + JSRef 句柄 + 值，掩码精准对应。 */
    static void mixedParams() {
        System.out.println("-- 混合形参 --");
        try (QuickJSIsolate iso = new QuickJSIsolate()) {
            long ctx = iso.getMainContext();
            iso.installSharedFunction("mix", args -> {
                String tag = (String) args[0];
                JSObject o = (JSObject) args[1];
                int n = ((Number) args[2]).intValue();
                o.set("tag", tag + n);
                return o.get("tag").toJava();
            }, new boolean[]{false, true, false});
            Object r = iso.evaluate(ctx,
                    "var o={}; mix('v',o,8);", "m.js");
            eq("混合形参掩码对齐", "v8", iso.getProperty(ctx, "o") instanceof Map
                    ? ((Map<?, ?>) iso.getProperty(ctx, "o")).get("tag") : r);
        } catch (Throwable t) {
            ok("混合形参异常", false, String.valueOf(t));
        }
    }

    /** 异常路径：Java 回调抛异常时句柄仍被释放，引擎不崩。 */
    static void autoCloseOnException() {
        System.out.println("-- 异常路径句柄释放 --");
        try (QuickJSIsolate iso = new QuickJSIsolate()) {
            long ctx = iso.getMainContext();
            iso.installSharedFunction("boomWithObj", args -> {
                JSObject o = (JSObject) args[0];
                o.get("x"); /* 取一个子句柄后抛异常 */
                throw new RuntimeException("BOOM-ref");
            }, new boolean[]{true});
            Object r = iso.evaluate(ctx,
                    "var caught=''; try{boomWithObj({x:1});}catch(e){caught=e.message;} caught", "e.js");
            ok("异常经 JS catch 捕获", r != null && String.valueOf(r).contains("BOOM-ref"), "r=" + r);
            // 异常后引擎仍可用
            eq("异常后引擎存活", 3, iso.evaluate(ctx, "1+2", "alive.js"));
        } catch (Throwable t) {
            ok("异常路径异常", false, String.valueOf(t));
        }
    }

    /** 无 JSRef 形参：走原值直通，行为完全不变（向后兼容）。 */
    static void noRefMaskCompatible() {
        System.out.println("-- 无句柄形参值直通 --");
        try (QuickJSIsolate iso = new QuickJSIsolate()) {
            long ctx = iso.getMainContext();
            iso.installSharedFunction("plainMap", args -> {
                @SuppressWarnings("unchecked")
                Map<String, Object> m = (Map<String, Object>) args[0];
                return m.get("k");
            });
            eq("Map 形参值直通", "hello",
                    iso.evaluate(ctx, "plainMap({k:'hello'})", "c.js"));
        } catch (Throwable t) {
            ok("无掩码兼容异常", false, String.valueOf(t));
        }
    }

    /** 父子上下文：句柄注入自动重放到子 context，且在子 context 内正确操作。 */
    static void multiContextReplay() {
        System.out.println("-- 父子上下文重放 --");
        try (QuickJSIsolate iso = new QuickJSIsolate()) {
            iso.installSharedFunction("touch", args -> {
                JSObject o = (JSObject) args[0];
                o.set("touched", true);
                return o.get("touched").toJava();
            }, new boolean[]{true});
            long child = iso.createSubContext();
            try {
                Object r = iso.evaluate(child,
                        "var c={}; touch(c); c.touched", "child.js");
                eq("子 context 句柄注入重放", Boolean.TRUE, r);
            } finally {
                iso.destroySubContext(child);
            }
        } catch (Throwable t) {
            ok("父子重放异常", false, String.valueOf(t));
        }
    }
}
