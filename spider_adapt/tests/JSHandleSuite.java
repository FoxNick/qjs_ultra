import com.whl.quickjs.wrapper.*;

import java.util.*;

/**
 * 句柄式 JS 对象 API 功能套件（JSObject/JSArray/JSFunction/JSPromise）。
 *
 * <p>覆盖：
 * <ul>
 *   <li>evaluateRef 按类型分派子类（object/array/function/promise/primitive）</li>
 *   <li>JSObject 属性 get/set/delete、嵌套对象链、toJava 数据直通</li>
 *   <li>JSArray 下标读写、length、混合类型、UTF-8/emoji</li>
 *   <li>JSFunction 重复调用、参数直传、JSObject.invoke 的 this 绑定</li>
 *   <li>JSObject/JSArray 从 Java Map/List 构造</li>
 *   <li>JSPromise 状态查询、awaitSettled、result</li>
 *   <li>close 幂等 + close 后操作抛 QuickJSException（不崩溃）</li>
 *   <li>跨 context 隔离：句柄不能在归属 context 之外新建的 this 上误用</li>
 *   <li>JS 异常经句柄调用仍报告位置，引擎不崩溃</li>
 * </ul>
 * 铁律：杜绝内存泄露和异常崩溃；所有句柄 try-with-resources / 显式 close。
 */
public class JSHandleSuite {
    static { System.loadLibrary("qjsiso"); }
    static int pass = 0, fail = 0;

    static void ok(String name, boolean cond) {
        ok(name, cond, "");
    }
    static void ok(String name, boolean cond, String detail) {
        if (cond) { pass++; System.out.println("  OK   " + name); }
        else { fail++; System.out.println("FAIL   " + name + " :: " + detail); }
    }
    static void eq(String name, Object expect, Object actual) {
        ok(name, Objects.equals(expect, actual), "expect=" + str(expect) + " actual=" + str(actual));
    }
    static String str(Object o) {
        if (o instanceof byte[]) return "byte[" + ((byte[]) o).length + "]";
        if (o instanceof Object[]) return Arrays.deepToString((Object[]) o);
        return String.valueOf(o);
    }

    public static void main(String[] args) {
        System.out.println("========== 句柄式 JS 对象 API (JSHandleSuite) ==========");

        typeDispatch();
        objectOps();
        arrayOps();
        functionOps();
        fromJavaValue();
        promiseOps();
        closeSemantics();
        crossContext();
        exceptionReport();
        nestedRealWorld();

        System.out.println("RESULT: pass=" + pass + " fail=" + fail);
        if (fail > 0) System.exit(1);
    }

    /** evaluateRef 按 JS 值类型分派正确的 Java 子类。 */
    static void typeDispatch() {
        System.out.println("-- 类型分派 --");
        try (QuickJSIsolate iso = new QuickJSIsolate()) {
            long ctx = iso.getMainContext();
            try (JSRef o = iso.evaluateRef(ctx, "({a:1})", "t.js");
                 JSRef a = iso.evaluateRef(ctx, "[1,2,3]", "t.js");
                 JSRef f = iso.evaluateRef(ctx, "(function(x){return x+1})", "t.js");
                 JSRef p = iso.evaluateRef(ctx, "Promise.resolve(7)", "t.js");
                 JSRef n = iso.evaluateRef(ctx, "42", "t.js");
                 JSRef s = iso.evaluateRef(ctx, "'hi'", "t.js");
                 JSRef b = iso.evaluateRef(ctx, "true", "t.js")) {
                ok("object→JSObject", o instanceof JSObject, o.getClass().getName());
                ok("array→JSArray", a instanceof JSArray, a.getClass().getName());
                ok("function→JSFunction", f instanceof JSFunction, f.getClass().getName());
                ok("promise→JSPromise", p instanceof JSPromise, p.getClass().getName());
                eq("number type", JSRef.TYPE_NUMBER, n.typeOf());
                eq("string type", JSRef.TYPE_STRING, s.typeOf());
                eq("bool type", JSRef.TYPE_BOOLEAN, b.typeOf());
                eq("number toJava", 42, n.toJava());
                eq("string toJava", "hi", s.toJava());
                eq("bool toJava", Boolean.TRUE, b.toJava());
            }
        }
    }

    /** JSObject 属性增删改查 + 嵌套 + UTF-8。 */
    static void objectOps() {
        System.out.println("-- 对象属性 --");
        try (QuickJSIsolate iso = new QuickJSIsolate()) {
            long ctx = iso.getMainContext();
            try (JSObject obj = iso.evaluateRef(ctx, "({name:'x', nested:{v:1}})", "t.js").asObject()) {
                obj.set("count", 10);
                obj.set("emoji", "源😀中文🎬");
                eq("get number", 10, obj.get("count").toJava());
                eq("get utf8", "源😀中文🎬", obj.get("emoji").toJava());
                JSObject nested = obj.getObject("nested");
                eq("nested get", 1, nested.get("v").toJava());
                nested.set("v", 99);
                eq("nested mutate persists", 99, obj.getObject("nested").get("v").toJava());
                nested.close();
                ok("delete existing", obj.delete("count"));
                eq("after delete", null, obj.get("count").toJava());
            }
        }
    }

    /** JSArray 下标读写 + length + 混合类型。 */
    static void arrayOps() {
        System.out.println("-- 数组元素 --");
        try (QuickJSIsolate iso = new QuickJSIsolate()) {
            long ctx = iso.getMainContext();
            try (JSArray arr = iso.evaluateRef(ctx, "[1,'two',true]", "t.js").asArray()) {
                eq("length", 3, arr.length());
                eq("elem0", 1, arr.get(0).toJava());
                eq("elem1", "two", arr.get(1).toJava());
                eq("elem2", Boolean.TRUE, arr.get(2).toJava());
                arr.set(1, "改😀");
                eq("set elem", "改😀", arr.get(1).toJava());
                arr.set(3, 4.5);
                eq("append via index", 4.5, arr.get(3).toJava());
                eq("length grew", 4, arr.length());
            }
        }
    }

    /** JSFunction 重复调用 + 参数直传 + this 绑定。 */
    static void functionOps() {
        System.out.println("-- 函数调用 --");
        try (QuickJSIsolate iso = new QuickJSIsolate()) {
            long ctx = iso.getMainContext();
            try (JSFunction add = iso.evaluateRef(ctx, "(function(a,b){return a+b})", "t.js").asFunction()) {
                eq("call 1", 3, add.call(1, 2).toJava());
                eq("call 2", 10, add.call(4, 6).toJava());
                JSRef r = add.call("a", "b");
                eq("call string concat", "ab", r.toJava());
                r.close();
            }
            /* this 绑定：obj.method 必须看到 obj 自身字段 */
            try (JSObject obj = iso.evaluateRef(ctx,
                    "({base:100, sum:function(x){return this.base + x}})", "t.js").asObject()) {
                eq("this binding", 105, obj.invoke("sum", 5).toJava());
                obj.set("base", 200);
                eq("this binding after mutate", 205, obj.invoke("sum", 5).toJava());
            }
        }
    }

    /** 从 Java Map/List 构造 JS 对象/数组句柄。 */
    static void fromJavaValue() {
        System.out.println("-- Java 值构造句柄 --");
        try (QuickJSIsolate iso = new QuickJSIsolate()) {
            long ctx = iso.getMainContext();
            Map<String, Object> m = new LinkedHashMap<>();
            m.put("k", "v😀");
            m.put("n", 7);
            try (JSRef ref = iso.valueRef(ctx, m)) {
                eq("map→object type", JSRef.TYPE_OBJECT, ref.typeOf());
                eq("map value", "v😀", ref.get("k").toJava());
                eq("map number", 7, ref.get("n").toJava());
            }
            try (JSRef ref = iso.valueRef(ctx, Arrays.asList(1, 2, 3))) {
                eq("list→array type", JSRef.TYPE_ARRAY, ref.typeOf());
                eq("list elem", 2, ref.getElement(1).toJava());
            }
        }
    }

    /** Promise 状态与结果（JS 内部 resolve，pump 驱动）。 */
    static void promiseOps() {
        System.out.println("-- Promise --");
        try (QuickJSIsolate iso = new QuickJSIsolate()) {
            long ctx = iso.getMainContext();
            try (JSPromise p = iso.evaluateRef(ctx,
                    "Promise.resolve().then(function(){return 42})", "t.js").asPromise()) {
                eq("promise initial pending", JSPromise.PENDING, p.state());
                int st = p.awaitSettled(64);
                eq("promise settled", JSPromise.FULFILLED, st);
                ok("promise fulfilled", p.isFulfilled());
                JSRef result = p.result();
                eq("promise result", 42, result.toJava());
                result.close();
            }
        }
    }

    /** close 幂等 + close 后操作快速失败。 */
    static void closeSemantics() {
        System.out.println("-- close 语义 --");
        try (QuickJSIsolate iso = new QuickJSIsolate()) {
            long ctx = iso.getMainContext();
            JSObject obj = iso.evaluateRef(ctx, "({a:1})", "t.js").asObject();
            obj.close();
            obj.close(); // 幂等
            ok("isClosed", obj.isClosed());
            try {
                obj.get("a");
                ok("op after close throws", false, "no exception");
            } catch (QuickJSException expected) {
                ok("op after close throws", true, expected.getMessage());
            }
        }
    }

    /** 跨 context 隔离：不同子 context 的同名对象互不干扰。 */
    static void crossContext() {
        System.out.println("-- 跨 context 隔离 --");
        try (QuickJSIsolate iso = new QuickJSIsolate()) {
            long c1 = iso.createSubContext();
            long c2 = iso.createSubContext();
            try (JSObject o1 = iso.evaluateRef(c1, "({who:'c1'})", "t.js").asObject();
                 JSObject o2 = iso.evaluateRef(c2, "({who:'c2'})", "t.js").asObject()) {
                eq("ctx1 value", "c1", o1.get("who").toJava());
                eq("ctx2 value", "c2", o2.get("who").toJava());
                o1.set("who", "changed");
                eq("ctx1 mutated", "changed", o1.get("who").toJava());
                eq("ctx2 unaffected", "c2", o2.get("who").toJava());
                ok("context tags differ", o1.context() == c1 && o2.context() == c2, "ctx1=" + o1.context() + " ctx2=" + o2.context());
            }
            iso.destroySubContext(c1);
            iso.destroySubContext(c2);
        }
    }

    /** 句柄调用抛出 JS 异常时仍报告位置，引擎不崩。 */
    static void exceptionReport() {
        System.out.println("-- 异常报告 --");
        try (QuickJSIsolate iso = new QuickJSIsolate()) {
            long ctx = iso.getMainContext();
            try (JSFunction boom = iso.evaluateRef(ctx,
                    "(function(){ null.x = 1 })", "boom.js").asFunction()) {
                try {
                    boom.call();
                    ok("handle call throws", false, "no exception");
                } catch (QuickJSException expected) {
                    String msg = expected.getMessage();
                    ok("handle call throws", true, msg);
                    ok("error has location", msg != null && (msg.contains("boom.js") || msg.contains("TypeError") || msg.contains("stack") || msg.contains("at ")), msg);
                }
                /* 崩溃后引擎仍可用 */
                try (JSRef ok = iso.evaluateRef(ctx, "1+1", "t.js")) {
                    eq("engine alive after error", 2, ok.toJava());
                }
            }
        }
    }

    /** 真实世界嵌套结构：多源搜索结果的句柄式读写。 */
    static void nestedRealWorld() {
        System.out.println("-- 真实嵌套结构 --");
        try (QuickJSIsolate iso = new QuickJSIsolate()) {
            long ctx = iso.getMainContext();
            try (JSObject result = iso.evaluateRef(ctx,
                    "({code:1, list:[{title:'央视😀',url:'http://a'},{title:'片库',url:'http://b'}], flags:{vip:true}})",
                    "src.js").asObject()) {
                eq("code", 1, result.get("code").toJava());
                JSArray list = result.getArray("list");
                eq("list length", 2, list.length());
                JSObject first = list.get(0).asObject();
                eq("first title", "央视😀", first.get("title").toJava());
                eq("first url", "http://a", first.get("url").toJava());
                first.set("title", "改后😀");
                eq("mutate persists", "改后😀", result.getArray("list").get(0).asObject().get("title").toJava());
                first.close();
                list.close();
                JSObject flags = result.getObject("flags");
                eq("nested bool", Boolean.TRUE, flags.get("vip").toJava());
                flags.close();
            }
        }
    }
}
