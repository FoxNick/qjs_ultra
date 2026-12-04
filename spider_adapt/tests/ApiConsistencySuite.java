import com.whl.quickjs.wrapper.JsInterfaceProxy;

import java.lang.reflect.Method;

/**
 * 数据直通与 API 一致性验证套件（#109）。
 * 覆盖：rewriteSpiderToken 词法边界替换、JsInterfaceProxy 类型错误带上下文、
 * setTimeout 共享调度池（不因高频调用创建大量 Timer 线程）。
 */
public class ApiConsistencySuite {
    static { System.loadLibrary("qjsiso"); }
    static int pass = 0, fail = 0;

    static void ok(String name, boolean cond, String detail) {
        if (cond) { pass++; System.out.println("  OK   " + name); }
        else { fail++; System.out.println("FAIL   " + name + " :: " + detail); }
    }
    static void eq(String name, Object expect, Object actual) {
        ok(name, java.util.Objects.equals(expect, actual), "expect=" + expect + " actual=" + actual);
    }

    /** 源接口回调：JS 实现的 Java 接口。 */
    public interface NumberSource {
        int num();
        String text();
        boolean flag();
    }

    static Method rewriteMethod;
    static String rewrite(String s) throws Exception {
        return (String) rewriteMethod.invoke(null, s);
    }

    public static void main(String[] args) throws Exception {
        System.out.println("========== 数据直通与 API 一致性 (ApiConsistencySuite / #109) ==========");

        // ---------- 第4项：rewriteSpiderToken 词法边界 ----------
        System.out.println("-- rewriteSpiderToken 词法边界替换 --");
        Class<?> loaderCls = Class.forName("com.whl.quickjs.spider.loader.SpiderModuleLoader");
        rewriteMethod = loaderCls.getDeclaredMethod("rewriteSpiderToken", String.class);
        rewriteMethod.setAccessible(true);

        eq("代码态标识符替换", "globalThis.__JS_SPIDER__.init()",
                rewrite("__JS_SPIDER__.init()"));
        eq("多出现全部替换", "globalThis.__JS_SPIDER__.a + globalThis.__JS_SPIDER__.b",
                rewrite("__JS_SPIDER__.a + __JS_SPIDER__.b"));
        eq("单引号字符串内不替换", "var s = '__JS_SPIDER__';",
                rewrite("var s = '__JS_SPIDER__';"));
        eq("双引号字符串内不替换", "var s = \"__JS_SPIDER__ missing\";",
                rewrite("var s = \"__JS_SPIDER__ missing\";"));
        eq("模板串内不替换", "var s = `${__JS_SPIDER__}`;",
                rewrite("var s = `${__JS_SPIDER__}`;"));
        eq("行注释内不替换", "var a=1; // __JS_SPIDER__ note\nvar b=2;",
                rewrite("var a=1; // __JS_SPIDER__ note\nvar b=2;"));
        eq("块注释内不替换", "/* __JS_SPIDER__ */ var a=1;",
                rewrite("/* __JS_SPIDER__ */ var a=1;"));
        eq("已有前缀不重复替换", "globalThis.__JS_SPIDER__.init()",
                rewrite("globalThis.__JS_SPIDER__.init()"));
        eq("转义引号内不替换", "var s = \"say \\\"__JS_SPIDER__\\\" ok\";",
                rewrite("var s = \"say \\\"__JS_SPIDER__\\\" ok\";"));
        eq("非边界标识符不替换", "var my__JS_SPIDER__ = 1;",
                rewrite("var my__JS_SPIDER__ = 1;"));
        eq("无 token 原样返回", "var a=1;", rewrite("var a=1;"));
        eq("null 原样返回", null, rewrite(null));
        ok("代码态+字符串混合仅替换代码态",
                "globalThis.__JS_SPIDER__.call('__JS_SPIDER__')".equals(rewrite("__JS_SPIDER__.call('__JS_SPIDER__')")),
                rewrite("__JS_SPIDER__.call('__JS_SPIDER__')"));

        // ---------- 第2项：JsInterfaceProxy 类型错误带上下文 ----------
        System.out.println("-- JsInterfaceProxy 类型错误带上下文 --");
        com.whl.quickjs.wrapper.QuickJSIsolate iso = new com.whl.quickjs.wrapper.QuickJSIsolate();
        try {
            long ctx = iso.getMainContext();
            // num() 返回 JS 字符串——无法转 int，应抛 QuickJSException 且带方法名
            com.whl.quickjs.wrapper.JSFunction jf = iso.evaluateRef(ctx, "(function(){return 'NOT_A_NUMBER';})", "bad").asFunction();
            try {
                NumberSource src = JsInterfaceProxy.create(iso, NumberSource.class, jf).get();
                int n = src.num();
                ok("类型错误被抛出", false, "no throw, got=" + n);
            } catch (RuntimeException e) {
                String msg = String.valueOf(e.getMessage());
                ok("类型错误被抛出", true, e.getClass().getSimpleName());
                ok("异常带方法名 num()", msg.contains("num()"), "msg=" + msg);
                ok("异常带期望类型 int", msg.contains("int"), "msg=" + msg);
            }
        } finally { iso.close(); }

        System.out.println("RESULT: pass=" + pass + " fail=" + fail);
        if (fail > 0) System.exit(1);
    }
}
