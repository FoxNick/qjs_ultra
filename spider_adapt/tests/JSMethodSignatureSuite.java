import com.whl.quickjs.wrapper.*;

import java.util.Objects;

/**
 * 方案2：@JSMethod(signature) 多态签名消歧单测。
 *
 * <p>验证：
 *  1. 同名重载各自声明 signature，注入为同一 JS 名，按实参运行时类型精确选中；
 *  2. signature 名可与 Java 方法名不同（注入名取签名名）；
 *  3. 无签名单方法行为完全不变（向后兼容）；
 *  4. 无签名同名重载走宽松匹配；
 *  5. 无匹配重载抛 QuickJSException 而非崩溃，引擎仍存活；
 *  6. 父子 context 重放后重载分发仍正确。
 */
public class JSMethodSignatureSuite {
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

    /** 带签名重载的宿主对象；每个重载返回带标记的字符串以验证选中了谁。 */
    public static class OverloadHost {
        @JSMethod(signature = "putExtra(String,int)")
        public String putExtra(String k, int v) { return "int|" + k + "|" + v; }

        @JSMethod(signature = "putExtra(String,boolean)")
        public String putExtra(String k, boolean v) { return "bool|" + k + "|" + v; }

        @JSMethod(signature = "putExtra(String,String)")
        public String putExtra(String k, String v) { return "str|" + k + "|" + v; }

        /* 签名名与 Java 方法名不同 */
        @JSMethod(signature = "setNum(int)")
        public void number(int n) { this.lastNum = n; }
        int lastNum = -1;

        /* 无签名单方法：向后兼容 */
        @Function
        public String plain(String s) { return "plain:" + s; }
    }

    /** 无签名同名重载：宽松匹配。 */
    public static class LooseHost {
        @Function public String pick(int v) { return "I:" + v; }
        @Function public String pick(String v) { return "S:" + v; }
    }

    public static void main(String[] args) {
        System.out.println("========== 方案2: @JSMethod 多态签名消歧 (JSMethodSignatureSuite) ==========");
        signatureOverloads();
        signatureAliasName();
        backwardCompatible();
        looseOverloads();
        noMatchNoCrash();
        childContextReplay();
        System.out.println("RESULT: pass=" + pass + " fail=" + fail);
        if (fail > 0) System.exit(1);
    }

    static void signatureOverloads() {
        System.out.println("-- 签名重载精确分发 --");
        try (QuickJSIsolate iso = new QuickJSIsolate()) {
            long ctx = iso.getMainContext();
            int n = iso.bind(ctx, new OverloadHost());
            // putExtra 3 个重载合并为 1 个, setNum 1 个, plain 1 个 => 3 个函数
            ok("重载组合并为单一函数(计数=3)", n == 3, "n=" + n);
            eq("int 重载", "int|k|7", iso.evaluate(ctx, "putExtra('k',7)", "o.js"));
            eq("boolean 重载", "bool|k|true", iso.evaluate(ctx, "putExtra('k',true)", "o.js"));
            eq("String 重载", "str|k|hi", iso.evaluate(ctx, "putExtra('k','hi')", "o.js"));
        } catch (Throwable t) {
            ok("签名重载异常", false, String.valueOf(t));
        }
    }

    static void signatureAliasName() {
        System.out.println("-- 签名名与 Java 方法名不同 --");
        try (QuickJSIsolate iso = new QuickJSIsolate()) {
            long ctx = iso.getMainContext();
            OverloadHost host = new OverloadHost();
            iso.bind(ctx, host);
            iso.evaluate(ctx, "setNum(42)", "n.js");
            ok("setNum 注入成功并调用 Java", host.lastNum == 42, "lastNum=" + host.lastNum);
        } catch (Throwable t) {
            ok("签名别名异常", false, String.valueOf(t));
        }
    }

    static void backwardCompatible() {
        System.out.println("-- 无签名单方法向后兼容 --");
        try (QuickJSIsolate iso = new QuickJSIsolate()) {
            long ctx = iso.getMainContext();
            iso.bind(ctx, new OverloadHost());
            eq("plain 无签名方法", "plain:abc", iso.evaluate(ctx, "plain('abc')", "b.js"));
        } catch (Throwable t) {
            ok("向后兼容异常", false, String.valueOf(t));
        }
    }

    static void looseOverloads() {
        System.out.println("-- 无签名同名重载宽松匹配 --");
        try (QuickJSIsolate iso = new QuickJSIsolate()) {
            long ctx = iso.getMainContext();
            int n = iso.bind(ctx, new LooseHost());
            ok("两个同名重载合并为 1 个函数", n == 1, "n=" + n);
            eq("数字实参选 int 版", "I:9", iso.evaluate(ctx, "pick(9)", "l.js"));
            eq("字符串实参选 String 版", "S:txt", iso.evaluate(ctx, "pick('txt')", "l.js"));
        } catch (Throwable t) {
            ok("宽松重载异常", false, String.valueOf(t));
        }
    }

    static void noMatchNoCrash() {
        System.out.println("-- 无匹配重载不崩溃 --");
        try (QuickJSIsolate iso = new QuickJSIsolate()) {
            long ctx = iso.getMainContext();
            iso.bind(ctx, new OverloadHost());
            Object r = iso.evaluate(ctx,
                    "var m=''; try{ putExtra('k', [1,2]); }catch(e){ m=e.message||''; } m", "e.js");
            ok("无匹配被 JS catch 捕获", r != null && String.valueOf(r).contains("No overload"),
                    "r=" + r);
            eq("异常后引擎存活", 3, iso.evaluate(ctx, "1+2", "alive.js"));
        } catch (Throwable t) {
            ok("无匹配异常", false, String.valueOf(t));
        }
    }

    static void childContextReplay() {
        System.out.println("-- 子 context 重载分发 --");
        try (QuickJSIsolate iso = new QuickJSIsolate()) {
            long child = iso.createSubContext();
            iso.installSharedFunction("__noop", a -> null);
            // bind 是 per-context 的，克隆一个宿主到子 context（无 @ContextSetter 依赖）
            iso.bind(child, new OverloadHost());
            eq("子 context int 重载", "int|x|5", iso.evaluate(child, "putExtra('x',5)", "c.js"));
            eq("子 context bool 重载", "bool|x|false", iso.evaluate(child, "putExtra('x',false)", "c.js"));
            iso.destroySubContext(child);
        } catch (Throwable t) {
            ok("子 context 异常", false, String.valueOf(t));
        }
    }
}
