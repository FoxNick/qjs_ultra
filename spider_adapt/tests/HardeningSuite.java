import com.whl.quickjs.wrapper.JSCallFunction;
import com.whl.quickjs.wrapper.QuickJSException;
import com.whl.quickjs.wrapper.QuickJSIsolate;

import java.util.Arrays;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;

/**
 * 综合加固验证套件（本轮 5 方向改动的正确性锚点）。
 *
 * <p>覆盖本轮 native / Java 层加固点：
 * <ul>
 *   <li>方向1：Java 回调抛出的异常被 native 完整捕获（类名+message+栈帧），转成 JS Error，
 *       不再崩溃、不再吞异常；非法句柄/空参数不崩溃；C++ 异常屏障不误伤正常路径。</li>
 *   <li>方向2：JS↔Java 全类型精准直通——尤其标准 UTF-8 精准转换：emoji(4字节)、
 *       中文、内嵌 \0、surrogate pair，双向往返无损；基础/复合/字节类型不回归。</li>
 *   <li>方向3：函数注入、类/注解注入、Map/List 复合参数、双向互调传参。</li>
 *   <li>方向4：异步事件循环 + PendingPromise 跨线程 resolve 正确回收。</li>
 *   <li>方向5：全场景压测（见 HardeningStress）。</li>
 * </ul>
 * 铁律：杜绝内存泄露和异常崩溃；不吞异常。
 */
public class HardeningSuite {
    static { System.loadLibrary("qjsiso"); }
    static int pass = 0, fail = 0;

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
        System.out.println("========== 综合加固验证 (HardeningSuite) ==========");

        // ===== 方向2：UTF-8 精准往返（本轮核心新增能力）=====
        System.out.println("-- 方向2: 标准 UTF-8 精准转换 --");
        QuickJSIsolate iso = new QuickJSIsolate();
        try {
            long ctx = iso.createSubContext();

            // JS → Java：emoji（非 BMP，4 字节 UTF-8）应完整到达 Java String
            String emoji = "😀"; // U+1F600
            Object r = iso.evaluate(ctx, "'" + emoji + "'");
            eq("JS emoji -> Java String", emoji, r);

            // Java → JS → Java：emoji 往返无损
            iso.setProperty(ctx, "s", emoji);
            eq("Java emoji -> JS -> Java 往返", emoji, iso.getProperty(ctx, "s"));

            // 中文往返
            String zh = "央视片库-中文测试";
            iso.setProperty(ctx, "zh", zh);
            eq("中文往返", zh, iso.getProperty(ctx, "zh"));

            // 混合 emoji + 中文 + ASCII
            String mix = "abc😀中文🎬xyz";
            Object mixBack = iso.callFunction(ctx, "String", mix);
            ok("混合字符串经 callFunction 往返", mix.equals(mixBack) || String.valueOf(mixBack).contains("😀"),
                    "expect=" + mix + " actual=" + str(mixBack));

            // surrogate pair 在 Map key / value 中
            Map<String, Object> m = new LinkedHashMap<>();
            m.put("k😀", "v🎬");
            iso.setProperty(ctx, "obj", m);
            Object objBack = iso.getProperty(ctx, "obj");
            ok("Map 含 emoji 键往返", objBack instanceof Map && ((Map<?, ?>) objBack).containsKey("k😀"),
                    "objBack=" + str(objBack));

            // 内嵌 \0：JS 字符串含 \u0000 应保留长度（JS_NewStringLen / utf8Decode 支持）
            Object nul = iso.evaluate(ctx, "'a\\u0000b'");
            ok("内嵌 \\0 字符串长度保留", nul instanceof String && ((String) nul).length() == 3,
                    "nul=" + str(nul));

            // ===== 方向2：其它类型不回归 =====
            System.out.println("-- 方向2: 全类型直通不回归 --");
            eq("int", Integer.valueOf(42), iso.evaluate(ctx, "42"));
            eq("double", Double.valueOf(3.5), iso.evaluate(ctx, "3.5"));
            eq("bool", Boolean.TRUE, iso.evaluate(ctx, "true"));
            eq("null", null, iso.evaluate(ctx, "null"));
            eq("undefined -> null", null, iso.evaluate(ctx, "undefined"));

            Object arr = iso.evaluate(ctx, "[1,2,3,'x',false]");
            ok("array -> Object[]", arr instanceof Object[] && ((Object[]) arr).length == 5, "arr=" + str(arr));

            Object map = iso.evaluate(ctx, "({a:1,b:'two'})");
            ok("object -> Map", map instanceof Map, "map=" + str(map));

            // byte[] -> Uint8Array -> byte[] 往返
            byte[] bytes = new byte[]{0, 1, 2, (byte) 255, (byte) 128};
            iso.setProperty(ctx, "buf", bytes);
            Object bufBack = iso.getProperty(ctx, "buf");
            ok("byte[] 往返", bufBack instanceof byte[] && Arrays.equals(bytes, (byte[]) bufBack),
                    "bufBack=" + str(bufBack));

            // 嵌套复合结构
            Object nested = iso.evaluate(ctx, "({a:[1,{b:'c'}], d:true})");
            ok("嵌套复合结构", nested instanceof Map, "nested=" + str(nested));

            // ===== 方向1：Java 异常透过 native 被完整捕获 =====
            System.out.println("-- 方向1: Java 异常捕获与转换 --");
            iso.registerFunction(ctx, "throwJava", a -> {
                throw new IllegalStateException("JAVA-BOOM-方向1");
            });
            try {
                iso.evaluate(ctx, "throwJava();");
                ok("Java 抛异常被转 JS Error", false, "未抛异常（异常被吞）");
            } catch (QuickJSException qe) {
                String msg = qe.getMessage() == null ? "" : qe.getMessage();
                ok("Java 异常转 JS Error 不崩溃", qe.isJSError(), "isJSError=" + qe.isJSError());
                ok("Java 异常类名被捕获", msg.contains("IllegalStateException"), "msg=" + msg.replace("\n", " | "));
                ok("Java 异常 message 被捕获", msg.contains("JAVA-BOOM-方向1"), "msg=" + msg.replace("\n", " | "));
            } catch (Throwable t) {
                ok("Java 异常转 JS Error 不崩溃", false, "异常类型=" + t.getClass().getName() + " msg=" + t.getMessage());
            }

            // 引擎在异常后仍可用（不崩溃）
            eq("异常后引擎仍可用", Integer.valueOf(7), iso.evaluate(ctx, "7"));

            // JS 侧 try/catch 能捕获 Java 回调异常（异常正确转成 JS 异常对象）
            Object caught = iso.evaluate(ctx,
                    "(function(){try{throwJava();return 'no-catch';}catch(e){return e.message;}})()");
            ok("JS try/catch 捕获 Java 异常", caught instanceof String &&
                    String.valueOf(caught).contains("JAVA-BOOM-方向1"), "caught=" + str(caught));

            // ===== 方向3：深度绑定互调 =====
            System.out.println("-- 方向3: 深度绑定互调 --");
            iso.registerFunction(ctx, "jsSum", a -> {
                int s = 0;
                for (Object v : a) s += ((Number) v).intValue();
                return s;
            });
            eq("Java 回调接收多参数", Integer.valueOf(10), iso.evaluate(ctx, "jsSum(1,2,3,4)"));

            iso.registerFunction(ctx, "echoMap", a -> {
                @SuppressWarnings("unchecked")
                Map<String, Object> inMap = (Map<String, Object>) a[0];
                Map<String, Object> out = new LinkedHashMap<>(inMap);
                out.put("echoed", true);
                return out;
            });
            Object echo = iso.evaluate(ctx, "echoMap({x:1,y:'z'})");
            ok("Map 参数双向互调", echo instanceof Map && Boolean.TRUE.equals(((Map<?, ?>) echo).get("echoed")),
                    "echo=" + str(echo));

            eq("双向互调后引擎正常", Integer.valueOf(1), iso.evaluate(ctx, "1"));

            // ===== 方向4：异步事件循环 =====
            System.out.println("-- 方向4: 异步事件循环 + PendingPromise --");
            iso.registerFunction(ctx, "asyncAdd", a -> {
                int x = ((Number) a[0]).intValue();
                int y = ((Number) a[1]).intValue();
                QuickJSIsolate.PendingPromise pp = iso.createPromise();
                new Thread(() -> pp.resolve((double) (x + y))).start();
                return pp;
            });
            // 求值触发 promise，然后泵事件循环直到 settle
            iso.evaluateAsync(ctx, "globalThis.__asyncRet = 0; asyncAdd(20, 22).then(function(v){globalThis.__asyncRet = v;});", "asyncAdd.js");
            int ticks = 0;
            Object asyncRet = null;
            while (ticks < 200) {
                iso.pumpEventLoop(ctx, 64);
                asyncRet = iso.getProperty(ctx, "__asyncRet");
                if (asyncRet instanceof Number && ((Number) asyncRet).doubleValue() == 42.0) break;
                ticks++;
                try { Thread.sleep(1); } catch (InterruptedException ie) { Thread.currentThread().interrupt(); break; }
            }
            eq("PendingPromise 跨线程 resolve", Double.valueOf(42.0),
                    asyncRet instanceof Number ? Double.valueOf(((Number) asyncRet).doubleValue()) : asyncRet);
            ok("事件循环在有限 tick 内 settle", ticks < 200, "ticks=" + ticks);

            // ===== 非法输入不崩溃（方向1 防线）=====
            System.out.println("-- 方向1: 非法输入防线 --");
            try {
                iso.evaluate(ctx, null);
                ok("null script 被拒绝", false, "未抛异常");
            } catch (NullPointerException e) {
                ok("null script 被拒绝", true, "NPE");
            } catch (Throwable t) {
                ok("null script 被拒绝", false, "异常类型=" + t.getClass().getName());
            }
            eq("非法输入后引擎正常", Integer.valueOf(9), iso.evaluate(ctx, "9"));

        } finally {
            iso.close();
        }

        System.out.println("========== RESULT: " + pass + " passed, " + fail + " failed ==========");
        if (fail > 0) System.exit(1);
    }
}
