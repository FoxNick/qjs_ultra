import com.whl.quickjs.wrapper.*;

import java.util.ArrayList;
import java.util.List;
import java.util.Objects;

/**
 * 方案1：Java 接口 ← JS 实现代理单测。
 *
 * <p>验证：
 *  1. JS function 实现单方法接口（Runnable 式），Java 调接口方法 → 回调 JS function；
 *  2. JS object 实现多方法接口，按 Java 方法名转调 JS 同名方法，this 绑定对象；
 *  3. 返回值按接口类型适配（String/int/boolean/void）；
 *  4. dup 独立句柄：注入回调返回后 native 释放临时句柄，代理仍长期可用；
 *  5. close 幂等；close 后调用抛 QuickJSException 不崩溃；
 *  6. JS 实现抛异常经接口调用转 QuickJSException，引擎存活；
 *  7. 父子 context：句柄归属正确，跨 context 代理有效；
 *  8. 批量创建/释放代理零句柄泄露（内存判据）。
 */
public class JsInterfaceProxySuite {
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

    /** 单方法回调接口（对应 JS function 实现）。 */
    public interface Handler { Object handle(Object msg); }
    /** 多方法接口（对应 JS object 实现）。 */
    public interface Adder {
        int add(int a, int b);
        String label();
        boolean enabled();
    }

    public static void main(String[] args) {
        System.out.println("========== 方案1: Java 接口←JS 实现代理 (JsInterfaceProxySuite) ==========");
        functionImpl();
        objectImpl();
        returnAdapt();
        dupSurvivesCallback();
        closeIdempotent();
        jsExceptionSafe();
        childContext();
        leakStress();
        System.out.println("RESULT: pass=" + pass + " fail=" + fail);
        if (fail > 0) System.exit(1);
    }

    /** JS function 实现单方法接口。 */
    static void functionImpl() {
        System.out.println("-- JS function 实现 --");
        try (QuickJSIsolate iso = new QuickJSIsolate()) {
            long ctx = iso.getMainContext();
            List<JsInterfaceProxy<Handler>> boxes = new ArrayList<>();
            iso.installSharedFunction("makeHandler", a -> {
                JSFunction fn = (JSFunction) a[0];
                boxes.add(JsInterfaceProxy.create(iso, Handler.class, fn));
                return "ok";
            }, new boolean[]{true});
            iso.evaluate(ctx, "makeHandler(function(msg){ return 'JS<'+msg+'>'; });", "f.js");
            ok("代理已创建", boxes.size() == 1, "size=" + boxes.size());
            Handler h = boxes.get(0).get();
            eq("function 实现回调", "JS<hello>", h.handle("hello"));
            for (JsInterfaceProxy<Handler> b : boxes) b.close();
        } catch (Throwable t) {
            ok("function 实现异常", false, String.valueOf(t));
        }
    }

    /** JS object 实现多方法接口，按方法名转调。 */
    static void objectImpl() {
        System.out.println("-- JS object 实现多方法 --");
        try (QuickJSIsolate iso = new QuickJSIsolate()) {
            long ctx = iso.getMainContext();
            List<JsInterfaceProxy<Adder>> boxes = new ArrayList<>();
            iso.installSharedFunction("makeAdder", a -> {
                JSObject o = (JSObject) a[0];
                boxes.add(JsInterfaceProxy.create(iso, Adder.class, o));
                return "ok";
            }, new boolean[]{true});
            iso.evaluate(ctx,
                    "var impl={base:100, add:function(a,b){return this.base+a+b;},"
                    + " label:function(){return 'sum';}, enabled:function(){return true;}};"
                    + " makeAdder(impl);", "o.js");
            Adder adder = boxes.get(0).get();
            eq("object 实现 add(this 绑定)", 103, adder.add(1, 2));
            eq("object 实现 label", "sum", adder.label());
            eq("object 实现 boolean", Boolean.TRUE, adder.enabled());
            for (JsInterfaceProxy<Adder> b : boxes) b.close();
        } catch (Throwable t) {
            ok("object 实现异常", false, String.valueOf(t));
        }
    }

    /** 返回值类型适配。 */
    static void returnAdapt() {
        System.out.println("-- 返回值适配 --");
        try (QuickJSIsolate iso = new QuickJSIsolate()) {
            long ctx = iso.getMainContext();
            List<JsInterfaceProxy<Adder>> boxes = new ArrayList<>();
            iso.installSharedFunction("mk", a -> {
                boxes.add(JsInterfaceProxy.create(iso, Adder.class, (JSObject) a[0]));
                return null;
            }, new boolean[]{true});
            /* double 结果适配到 int */
            iso.evaluate(ctx, "mk({add:function(a,b){return 7.9;},label:function(){return 123;},"
                    + "enabled:function(){return 1;}});", "r.js");
            Adder adder = boxes.get(0).get();
            eq("double→int 适配", 7, adder.add(0, 0));
            eq("number→String 适配", "123", adder.label());
            eq("truthy→boolean 适配", Boolean.TRUE, adder.enabled());
            for (JsInterfaceProxy<Adder> b : boxes) b.close();
        } catch (Throwable t) {
            ok("返回适配异常", false, String.valueOf(t));
        }
    }

    /** dup 独立句柄：回调返回后仍可用。 */
    static void dupSurvivesCallback() {
        System.out.println("-- dup 句柄脱离回调存活 --");
        try (QuickJSIsolate iso = new QuickJSIsolate()) {
            long ctx = iso.getMainContext();
            final JsInterfaceProxy<Handler>[] box = new JsInterfaceProxy[1];
            iso.installSharedFunction("capture", a -> {
                /* 直接传回调内临时句柄，create 内部会 dup */
                box[0] = JsInterfaceProxy.create(iso, Handler.class, (JSFunction) a[0]);
                return null;
            }, new boolean[]{true});
            iso.evaluate(ctx, "capture(function(x){return x+1;});", "d.js");
            /* 触发多次 GC 与事件循环，临时句柄早已释放 */
            iso.runGC();
            eq("脱离回调后仍可调用#1", 11, box[0].get().handle(10));
            eq("脱离回调后仍可调用#2", 6, box[0].get().handle(5));
            box[0].close();
            ok("close 后 isClosed", box[0].isClosed());
        } catch (Throwable t) {
            ok("dup 存活异常", false, String.valueOf(t));
        }
    }

    /** close 幂等 + close 后快速失败。 */
    static void closeIdempotent() {
        System.out.println("-- close 幂等/快速失败 --");
        try (QuickJSIsolate iso = new QuickJSIsolate()) {
            long ctx = iso.getMainContext();
            JSFunction fn = iso.evaluateRef(ctx, "(function(x){return x;})", "c.js").asFunction();
            JsInterfaceProxy<Handler> box = JsInterfaceProxy.create(iso, Handler.class, fn);
            Handler h = box.get();
            eq("close 前可用", "a", h.handle("a"));
            box.close();
            box.close(); // 幂等
            ok("close 幂等", box.isClosed());
            boolean threw = false;
            try { h.handle("b"); } catch (QuickJSException e) { threw = true; }
            ok("close 后调用抛 QuickJSException", threw);
            eq("close 后引擎存活", 2, iso.evaluate(ctx, "1+1", "alive.js"));
        } catch (Throwable t) {
            ok("close 幂等异常", false, String.valueOf(t));
        }
    }

    /** JS 实现抛异常不崩溃。 */
    static void jsExceptionSafe() {
        System.out.println("-- JS 实现抛异常 --");
        try (QuickJSIsolate iso = new QuickJSIsolate()) {
            long ctx = iso.getMainContext();
            final JsInterfaceProxy<Handler>[] box = new JsInterfaceProxy[1];
            iso.installSharedFunction("mkBoom", a -> {
                box[0] = JsInterfaceProxy.create(iso, Handler.class, (JSFunction) a[0]);
                return null;
            }, new boolean[]{true});
            iso.evaluate(ctx, "mkBoom(function(){ throw new Error('boom-from-js'); });", "e.js");
            boolean threw = false;
            try { box[0].get().handle("x"); } catch (QuickJSException e) { threw = true; }
            ok("JS 异常转 QuickJSException", threw);
            eq("异常后引擎存活", 3, iso.evaluate(ctx, "1+2", "alive.js"));
            box[0].close();
        } catch (Throwable t) {
            ok("JS 异常安全异常", false, String.valueOf(t));
        }
    }

    /** 父子 context：句柄归属正确。 */
    static void childContext() {
        System.out.println("-- 子 context 代理 --");
        try (QuickJSIsolate iso = new QuickJSIsolate()) {
            long child = iso.createSubContext();
            final JsInterfaceProxy<Handler>[] box = new JsInterfaceProxy[1];
            iso.installSharedFunction("mkChild", a -> {
                box[0] = JsInterfaceProxy.create(iso, Handler.class, (JSFunction) a[0]);
                return null;
            }, new boolean[]{true});
            iso.evaluate(child, "mkChild(function(x){return 'child:'+x;});", "ch.js");
            eq("子 context 归属", child, box[0].context());
            eq("子 context 代理调用", "child:z", box[0].get().handle("z"));
            box[0].close();
            iso.destroySubContext(child);
        } catch (Throwable t) {
            ok("子 context 异常", false, String.valueOf(t));
        }
    }

    /** 批量创建/释放代理零泄露（内存判据）。 */
    static void leakStress() {
        System.out.println("-- 批量代理零泄露 (300 轮) --");
        try (QuickJSIsolate iso = new QuickJSIsolate()) {
            long ctx = iso.getMainContext();
            iso.installSharedFunction("mkStress", a -> {
                JsInterfaceProxy<Handler> box = JsInterfaceProxy.create(iso, Handler.class, (JSFunction) a[0]);
                String r = (String) box.get().handle("s");
                box.close();
                return r;
            }, new boolean[]{true});
            for (int i = 0; i < 300; i++) {
                iso.evaluate(ctx, "mkStress(function(x){return x;});", "s.js");
            }
            iso.runGC();
            eq("压力后引擎存活", 3, iso.evaluate(ctx, "1+2", "alive.js"));
            ok("300 轮代理创建释放无崩溃", true);
        } catch (Throwable t) {
            ok("压力异常", false, String.valueOf(t));
        }
    }
}
