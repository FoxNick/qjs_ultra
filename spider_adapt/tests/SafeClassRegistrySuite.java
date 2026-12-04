import com.whl.quickjs.wrapper.*;

import java.util.Objects;

/**
 * 方案3（黑名单版）：高危类/方法过滤 importClass 单测。
 *
 * <p>安全模型：默认允许 + 黑名单拒绝 + 四层防绕过。验证：
 *  1. 普通类（非黑名单）可直接 importClass 并调静态方法；预置别名 register 仍可用；
 *  2. 高危类被拒：Runtime/ProcessBuilder/System/ClassLoader/java.lang.reflect.* /
 *     java.lang.invoke.* / javax.script.*，引擎不崩；
 *  3. 高危方法被拒：exec/exit/forName/getClass/invoke/setAccessible/... 即使类不在黑名单；
 *  4. 字符串绕过被拒：'ex'+'ec' 拼接、'\u0065xec' unicode 转义，最终串命中黑名单；
 *  5. 类型级封锁：返回/形参为 Class/ClassLoader/Method 句柄的方法被过滤（反射自举链断）；
 *  6. 运行时结果检查：声明返回 Object 但实际返回 Class 句柄也被拦；
 *  7. permitClass 放行 + 自定义 denyClass/denyMethod/forbidType；
 *  8. 受控实例 new/call/release、close 清空、父子 context 隔离、零泄露。
 */
public class SafeClassRegistrySuite {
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

    /** 供实例测试的 POJO（静态嵌套类，public 无参+带参构造）。 */
    public static class Pojo {
        private String v;
        public Pojo() { this.v = "default"; }
        public Pojo(String v) { this.v = v; }
        public String getValue() { return v; }
        public int len(String s) { return s.length(); }
    }

    /** 用于验证类型级封锁：返回/形参为句柄类型的方法必须被过滤。 */
    public static class HandlePojo {
        /** 返回 Class 句柄 —— 声明类型即命中类型封锁。 */
        public static Class<?> getClassHandle() { return String.class; }
        /** 形参为 Class 句柄 —— 命中类型封锁。 */
        public static String takeClassHandle(Class<?> c) { return "should-not-reach"; }
        /** 声明返回 Object 但实际返回 Class —— 命中运行时结果检查。 */
        public static Object getHiddenHandle() { return String.class; }
        /** 安全方法：对照，应可调用。 */
        public static String echo(String s) { return s; }
    }

    /** 用于验证方法名黑名单：exec/exit 等方法名在普通类上也应被拒。 */
    public static class MethodPojo {
        public static String exec(String cmd) { return "EXEC:" + cmd; }
        public static int exit(int code) { return code; }
        public static String forName(String n) { return n; }
        public static String safeOp(String s) { return "SAFE:" + s; }
    }

    public static void main(String[] args) {
        System.out.println("========== 方案3(黑名单版): 高危类/方法过滤 (SafeClassRegistrySuite) ==========");
        normalImport();
        blacklistedClassesDenied();
        blacklistedMethodsDenied();
        stringObfuscationDenied();
        handleTypeBlocked();
        runtimeResultBlocked();
        permitAndCustomDeny();
        managedInstance();
        closeAndLeak();
        childContext();
        System.out.println("RESULT: pass=" + pass + " fail=" + fail);
        if (fail > 0) System.exit(1);
    }

    static SafeClassRegistry base(QuickJSIsolate iso, long ctx) {
        return new SafeClassRegistry(iso, ctx)
                .register("Base64", java.util.Base64.class)   // 非黑名单，可注册
                .register("Integer", Integer.class)
                .register("Pojo", Pojo.class);
    }

    /** 抓取 JS 抛错消息（不崩溃）。 */
    static String caught(QuickJSIsolate iso, long ctx, String expr, String file) {
        Object r = iso.evaluate(ctx,
                "var m='';try{" + expr + ";}catch(e){m=String(e&&e.message||e);}m", file);
        return String.valueOf(r);
    }

    static void normalImport() {
        System.out.println("-- 普通类直接 import + 预置别名 --");
        try (QuickJSIsolate iso = new QuickJSIsolate()) {
            long ctx = iso.getMainContext();
            base(iso, ctx).install();
            /* 非黑名单类无需 register 即可 import */
            eq("importClass 非黑名单类返回 true", Boolean.TRUE,
                    iso.evaluate(ctx, "importClass('java.lang.Math','Math')", "n.js"));
            eq("Math.abs 调用", 5, iso.evaluate(ctx, "Math.abs(-5)", "n.js"));
            eq("预置别名 Integer.parseInt", 42, iso.evaluate(ctx, "Integer.parseInt('42')", "n.js"));
            eq("URLEncoder 静态方法", "a+b",
                    iso.evaluate(ctx, "importClass('java.net.URLEncoder','URLEncoder'); URLEncoder.encode('a b','UTF-8')", "n.js"));
        } catch (Throwable t) {
            ok("普通类导入异常", false, String.valueOf(t));
        }
    }

    static void blacklistedClassesDenied() {
        System.out.println("-- 高危类黑名单拒绝 --");
        try (QuickJSIsolate iso = new QuickJSIsolate()) {
            long ctx = iso.getMainContext();
            base(iso, ctx).install();
            String[] dangerous = {
                    "java.lang.Runtime", "java.lang.ProcessBuilder",
                    "java.lang.System", "java.lang.ClassLoader",
                    "java.lang.reflect.Field", "java.lang.invoke.MethodHandle",
                    "javax.script.ScriptEngineManager", "sun.misc.Unsafe"
            };
            for (String c : dangerous) {
                String msg = caught(iso, ctx, "importClass(" + q(c) + ",'X')", "bc.js");
                ok("高危类被拒: " + c, msg.contains("denied") || msg.contains("blacklist"), "msg=" + msg);
            }
            /* 绕过 importClass 直调底层回调也被类黑名单拦截 */
            String m2 = caught(iso, ctx,
                    "__safeCallStatic(" + q("java.lang.Runtime") + "," + q("getRuntime") + ")", "bc.js");
            ok("直调 callStatic 访问 Runtime 被拒", m2.contains("denied"), "msg=" + m2);
            eq("拒绝后引擎存活", 3, iso.evaluate(ctx, "1+2", "alive.js"));
        } catch (Throwable t) {
            ok("高危类拒绝异常", false, String.valueOf(t));
        }
    }

    static void blacklistedMethodsDenied() {
        System.out.println("-- 高危方法名黑名单拒绝（即使类不在黑名单）--");
        try (QuickJSIsolate iso = new QuickJSIsolate()) {
            long ctx = iso.getMainContext();
            new SafeClassRegistry(iso, ctx)
                    .register("MP", MethodPojo.class).install();
            String[] bad = {"exec", "exit", "forName", "getClass", "invoke", "setAccessible", "loadLibrary"};
            for (String m : bad) {
                String msg = caught(iso, ctx,
                        "__safeCallStatic('MP'," + q(m) + ",'x')", "bm.js");
                ok("高危方法被拒: " + m, msg.contains("blacklisted") || msg.contains("denied"), "msg=" + msg);
            }
            eq("同类的安全方法可用", "SAFE:ok",
                    iso.evaluate(ctx, "MP.safeOp('ok')", "bm.js"));
        } catch (Throwable t) {
            ok("高危方法拒绝异常", false, String.valueOf(t));
        }
    }

    static void stringObfuscationDenied() {
        System.out.println("-- 字符串拼接/unicode 混淆绕过被拒 --");
        try (QuickJSIsolate iso = new QuickJSIsolate()) {
            long ctx = iso.getMainContext();
            new SafeClassRegistry(iso, ctx)
                    .register("MP", MethodPojo.class).install();
            /* 'ex'+'ec' 拼接 → 最终串 exec */
            String concat = caught(iso, ctx,
                    "__safeCallStatic('MP','ex'+'ec','calc')", "ob.js");
            ok("拼接 ex+ec 被拒", concat.contains("blacklisted"), "msg=" + concat);
            /* \u0065xec → 最终串 exec（JS 源码在 Java 中需双反斜杠） */
            String uni = caught(iso, ctx,
                    "__safeCallStatic('MP','\\u0065xec','calc')", "ob.js");
            ok("unicode 转义被拒", uni.contains("blacklisted"), "msg=" + uni);
            /* 高危类名同样可被拼接绕过 → 类黑名单按解析后的真实类拦截 */
            String clsConcat = caught(iso, ctx,
                    "importClass('java.lang.Run'+'time','R')", "ob.js");
            ok("类名拼接 Runtime 被拒", clsConcat.contains("denied"), "msg=" + clsConcat);
        } catch (Throwable t) {
            ok("混淆绕过拒绝异常", false, String.valueOf(t));
        }
    }

    static void handleTypeBlocked() {
        System.out.println("-- 第3层：句柄类型返回/形参过滤（断反射自举）--");
        try (QuickJSIsolate iso = new QuickJSIsolate()) {
            long ctx = iso.getMainContext();
            new SafeClassRegistry(iso, ctx)
                    .register("HP", HandlePojo.class).install();
            /* 返回 Class 句柄的方法不在 spec.methods → 调用报 not a function / 无匹配 */
            String r1 = caught(iso, ctx, "HP.getClassHandle()", "ht.js");
            ok("返回 Class 句柄的方法被过滤",
                    r1.contains("not a function") || r1.contains("No ") || r1.contains("denied"), "msg=" + r1);
            /* 形参为 Class 句柄的方法同样被过滤 */
            String r2 = caught(iso, ctx, "__safeCallStatic('HP','takeClassHandle','x')", "ht.js");
            ok("形参为 Class 句柄的方法被过滤",
                    r2.contains("No ") || r2.contains("denied") || r2.contains("not a function"), "msg=" + r2);
            eq("同类安全方法 echo 可用", "hi", iso.evaluate(ctx, "HP.echo('hi')", "ht.js"));
        } catch (Throwable t) {
            ok("句柄类型过滤异常", false, String.valueOf(t));
        }
    }

    static void runtimeResultBlocked() {
        System.out.println("-- 第4层：运行时结果检查（声明 Object 实际返回 Class）--");
        try (QuickJSIsolate iso = new QuickJSIsolate()) {
            long ctx = iso.getMainContext();
            new SafeClassRegistry(iso, ctx)
                    .register("HP", HandlePojo.class).install();
            /* getHiddenHandle 声明返回 Object，能通过 spec 与类型声明检查，
               但运行时返回 Class 实例 → checkResult 拦截 */
            String msg = caught(iso, ctx, "__safeCallStatic('HP','getHiddenHandle')", "rr.js");
            ok("运行时返回句柄被拦", msg.contains("forbidden") || msg.contains("denied"), "msg=" + msg);
            eq("拦截后引擎存活", 3, iso.evaluate(ctx, "1+2", "alive.js"));
        } catch (Throwable t) {
            ok("运行时结果检查异常", false, String.valueOf(t));
        }
    }

    static void permitAndCustomDeny() {
        System.out.println("-- permitClass 放行 + 自定义 deny --");
        try (QuickJSIsolate iso = new QuickJSIsolate()) {
            long ctx = iso.getMainContext();
            /* permitClass 放行 Runtime：类黑名单豁免，但 exec 方法名黑名单仍生效 */
            SafeClassRegistry reg = new SafeClassRegistry(iso, ctx)
                    .permitClass("java.lang.Runtime")
                    .denyMethod("identityHashCode");
            reg.install();
            eq("放行后 importClass Runtime 成功", Boolean.TRUE,
                    iso.evaluate(ctx, "importClass('java.lang.Runtime','Runtime')", "pd.js"));
            String m = caught(iso, ctx,
                    "__safeCallStatic('java.lang.Runtime','getRuntime')", "pd.js");
            ok("放行类后 exec 方法名黑名单仍拦",
                    m.contains("blacklisted") || m.contains("denied") || m.contains("filter"), "msg=" + m);
            /* 自定义 denyClass 对普通类生效 */
            try {
                reg.denyClass("java.lang.Math");
                String m2 = caught(iso, ctx, "importClass('java.lang.Math','Math2')", "pd.js");
                ok("自定义 denyClass 生效", m2.contains("denied"), "msg=" + m2);
            } catch (Throwable t) {
                ok("自定义 denyClass 生效", false, String.valueOf(t));
            }
        } catch (Throwable t) {
            ok("permit/deny 异常", false, String.valueOf(t));
        }
    }

    static void managedInstance() {
        System.out.println("-- 受控实例 new/call/release --");
        try (QuickJSIsolate iso = new QuickJSIsolate()) {
            long ctx = iso.getMainContext();
            SafeClassRegistry reg = base(iso, ctx);
            reg.install();
            Object r = iso.evaluate(ctx,
                    "var h=__safeNew('Pojo','hello');"
                    + " var v=__safeCallInstance(h,'getValue');"
                    + " var n=__safeCallInstance(h,'len','abc');"
                    + " var ok=__safeRelease(h);"
                    + " v+'|'+n+'|'+ok", "n.js");
            eq("实例构造+方法+释放", "hello|3|true", r);
            ok("release 后实例表清空", reg.instanceCount() == 0, "count=" + reg.instanceCount());
            Object r2 = iso.evaluate(ctx, "__safeRelease(999)", "n.js");
            eq("无效句柄 release 返回 false", Boolean.FALSE, r2);
            /* 实例上的 getClass 方法名黑名单 */
            String m = caught(iso, ctx,
                    "var h=__safeNew('Pojo'); __safeCallInstance(h,'getClass')", "n.js");
            ok("实例 getClass 被方法黑名单拦", m.contains("blacklisted"), "msg=" + m);
        } catch (Throwable t) {
            ok("受控实例异常", false, String.valueOf(t));
        }
    }

    static void closeAndLeak() {
        System.out.println("-- close 清空实例表 / 压力 --");
        try (QuickJSIsolate iso = new QuickJSIsolate()) {
            long ctx = iso.getMainContext();
            SafeClassRegistry reg = base(iso, ctx);
            reg.install();
            for (int i = 0; i < 200; i++) {
                iso.evaluate(ctx,
                        "var h=__safeNew('Pojo'); __safeCallInstance(h,'getValue'); __safeRelease(h);", "p.js");
            }
            ok("200 轮 new/call/release 无残留", reg.instanceCount() == 0, "count=" + reg.instanceCount());
            iso.evaluate(ctx, "var h=__safeNew('Pojo');", "p.js");
            ok("close 前有实例", reg.instanceCount() == 1, "count=" + reg.instanceCount());
            reg.close();
            reg.close();
            ok("close 后实例表清空", reg.instanceCount() == 0, "count=" + reg.instanceCount());
            eq("close 后引擎存活", 3, iso.evaluate(ctx, "1+2", "alive.js"));
        } catch (Throwable t) {
            ok("close/压力异常", false, String.valueOf(t));
        }
    }

    static void childContext() {
        System.out.println("-- 父子 context 隔离 --");
        try (QuickJSIsolate iso = new QuickJSIsolate()) {
            long child = iso.createSubContext();
            SafeClassRegistry regChild = base(iso, child);
            regChild.install();
            eq("子 context importClass", Boolean.TRUE,
                    iso.evaluate(child, "importClass('java.lang.Math','Math')", "c.js"));
            eq("子 context 静态方法", 7, iso.evaluate(child, "Math.abs(-7)", "c.js"));
            /* 子 context 同样拦截黑名单类 */
            String m = caught(iso, child, "importClass('java.lang.Runtime','R')", "c.js");
            ok("子 context 黑名单生效", m.contains("denied"), "msg=" + m);
            regChild.close();
            iso.destroySubContext(child);
        } catch (Throwable t) {
            ok("子 context 异常", false, String.valueOf(t));
        }
    }

    /** JS 字符串字面量转义。 */
    static String q(String s) {
        StringBuilder b = new StringBuilder("\"");
        for (int i = 0; i < s.length(); i++) {
            char c = s.charAt(i);
            if (c == '\\' || c == '"') b.append('\\');
            b.append(c);
        }
        return b.append('"').toString();
    }
}
