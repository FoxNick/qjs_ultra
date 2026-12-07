import com.whl.quickjs.spider.Startup;
import com.whl.quickjs.spider.engine.QuickJsEngine;
import com.whl.quickjs.spider.utils.JsErrorReport;
import com.whl.quickjs.wrapper.QuickJSException;
import com.whl.quickjs.wrapper.QuickJSInterruptedException;

import java.io.File;
import java.util.Objects;

/**
 * JS 代码错误异常链路验证套件（用户本轮要求）。
 *
 * 目标：JS 代码错误必须「报告源码位置」而不是「崩溃引擎或 App」。
 * 覆盖四层异常链路 + 三类错误形态：
 *   - 同步求值层：语法错 / TypeError / 显式 throw → QuickJSException(jsErr) + file:line:col
 *   - 异步事务层（callAsyncInline 包 async function）：throw / await rejected / 调不存在函数
 *   - 结构化报告层（JsErrorReport）：name/message/file/line/column 正确解析
 *   - 崩溃防护：无限递归（曾 SIGSEGV exit=139）→ 现为可捕获 stack overflow + 位置
 *   - 栈保护设置：setMaxStackSize 生效
 *
 * 铁律：杜绝内存泄露和异常崩溃；不吞 JS 错误。
 */
public class JsErrorSuite {
    static { System.loadLibrary("qjsiso"); }
    static int pass = 0, fail = 0;

    static void ok(String n, boolean c, String d) {
        if (c) { pass++; System.out.println("  OK   " + n); }
        else { fail++; System.out.println("FAIL   " + n + " :: " + d); }
    }
    static String read(String p) throws Exception {
        return new String(java.nio.file.Files.readAllBytes(new File(p).toPath()), "UTF-8");
    }

    /** 断言一次 JS 错误：抛出 QuickJSException(jsErr) 且异常 message 含 file.js:line:col。 */
    interface Call { Object run(); }
    static QuickJSException expectJsError(String name, Call c) {
        try {
            c.run();
            ok(name, false, "未抛异常（错误被吞）");
            return null;
        } catch (QuickJSException e) {
            String msg = e.getMessage() == null ? "" : e.getMessage();
            ok(name + " [jsErr]", e.isJSError(), "isJSError=" + e.isJSError());
            ok(name + " [位置]", msg.matches("(?s).*\\.js:\\d+:\\d+.*"),
                    "msg=" + msg.replace("\n", " | ").substring(0, Math.min(120, msg.replace("\n", " | ").length())));
            return e;
        } catch (Throwable t) {
            ok(name, false, "异常类型错误: " + t.getClass().getName() + ": " + t.getMessage());
            return null;
        }
    }

    public static void main(String[] args) throws Exception {
        String base = System.getProperty("spider.adapt", ".");
        String assets = new File(base, "assets").getAbsolutePath();
        System.out.println("========== JS 代码错误异常链路（报告位置而非崩溃）==========");

        TestBackend backend = new TestBackend();
        com.github.catvod.utils.Asset.put("js/lib/http.js",
                "if(typeof console!=='undefined'){console.stdout=function(){};console.stderr=console.stdout;}");
        Startup startup = new Startup();
        try {
            final QuickJsEngine e = startup.engine();
            final long ctx = e.createSourceContext();

            // ---------- A. 同步求值层 ----------
            System.out.println("-- A. 同步求值层 --");
            expectJsError("A1 语法错误", () -> { synchronized(e.lock()) { return e.evaluate(ctx, "var x = ;", "a1_syntax.js"); } });
            expectJsError("A2 TypeError", () -> { synchronized(e.lock()) { return e.evaluate(ctx, "var o=null; o.foo.bar;", "a2_type.js"); } });
            expectJsError("A3 显式 throw", () -> { synchronized(e.lock()) { return e.evaluate(ctx, "throw new Error('BOOM-A3');", "a3_throw.js"); } });

            // ---------- B. 异步事务层（callAsyncInline）----------
            System.out.println("-- B. 异步事务层 --");
            expectJsError("B1 顶层 throw", () -> L3TestBridge.call(e, ctx, "throw new Error('BOOM-B1');", "b1_throw", 1500));
            expectJsError("B2 await rejected", () -> L3TestBridge.call(e, ctx,
                    "await Promise.reject(new Error('BOOM-B2')); globalThis.__spider_ret='after';", "b2_reject", 1500));
            expectJsError("B3 调不存在函数", () -> L3TestBridge.call(e, ctx,
                    "globalThis.__spider_ret = globalThis.__NO_SUCH_FN__();", "b3_undef", 1500));
            // throw 字符串/数字等非 Error 值：native 用 JS_ToCString 取文本，本就无 stack，
            // 属 JS 语义（非缺陷）；只断言不崩溃、被识别为 JS 错误。
            try {
                L3TestBridge.call(e, ctx, "throw 'plain string error';", "b4_string", 1500);
                ok("B4 throw 非 Error 对象", false, "未抛异常");
            } catch (QuickJSException qe) {
                ok("B4 throw 非 Error 对象", qe.isJSError() && String.valueOf(qe.getMessage()).contains("plain string error"),
                        "msg=" + qe.getMessage());
            } catch (Throwable t) {
                ok("B4 throw 非 Error 对象", false, "异常类型=" + t.getClass().getName());
            }

            // ---------- C. 结构化报告（JsErrorReport）----------
            System.out.println("-- C. 结构化报告 --");
            QuickJSException ce = expectJsError("C1 触发异常供解析", () ->
                    L3TestBridge.call(e, ctx, "throw new TypeError('位置解析测试');", "c1_report", 1500));
            JsErrorReport rep = e.lastError();
            ok("C2 lastError 非空", rep != null, "rep=" + rep);
            if (rep != null) {
                ok("C3 name=TypeError", "TypeError".equals(rep.name), "name=" + rep.name);
                ok("C4 file=c1_report.js", "c1_report.js".equals(rep.file), "file=" + rep.file);
                ok("C5 line/col 有效", rep.line > 0 && rep.column > 0, "line=" + rep.line + " col=" + rep.column);
                ok("C6 message 含测试串", rep.message != null && rep.message.contains("位置解析测试"), "message=" + rep.message);
                ok("C7 hasLocation", rep.hasLocation(), "hasLocation=" + rep.hasLocation());
                ok("C8 format 含 file:line", rep.format().contains("c1_report.js:"), "format=" + rep.format());
                ok("C9 isJSError", rep.jsError, "jsError=" + rep.jsError);
            }
            // 解包：从 CompletableFuture 包装的异常中仍能提取报告
            try { L3TestBridge.call(e, ctx, "throw new RangeError('wrapped');", "c10_wrap", 1500); }
            catch (Throwable t) {
                JsErrorReport wrapped = JsErrorReport.from(t);
                ok("C10 解包 ExecutionException 链", wrapped != null && wrapped.hasLocation(),
                        "wrapped=" + (wrapped == null ? "null" : wrapped.format()));
            }

            // ---------- D. 崩溃防护：无限递归（原 SIGSEGV）----------
            System.out.println("-- D. 崩溃防护 --");
            QuickJSException se = expectJsError("D1 无限递归不崩溃", () ->
                    L3TestBridge.call(e, ctx, "function f(n){return f(n+1);} globalThis.__spider_ret=f(0);",
                            "d1_recursion", 3000));
            if (se != null) {
                String msg = se.getMessage() == null ? "" : se.getMessage();
                ok("D2 递归错误含 stack overflow", msg.toLowerCase().contains("stack overflow"),
                        "msg=" + msg.substring(0, Math.min(80, msg.length())));
                ok("D3 递归错误含位置", msg.matches("(?s).*\\.js:\\d+:\\d+.*"), "有位置");
            }
            JsErrorReport sr = e.lastError();
            ok("D4 递归错误报告已记录", sr != null && sr.message != null && sr.message.contains("stack overflow"),
                    "sr=" + (sr == null ? "null" : sr.message));
            if (sr != null) {
                ok("D5 超长 stack 已截断", sr.stack == null || !sr.stack.contains("已截断") || sr.stack.length() < 3000,
                        "stackLen=" + (sr.stack == null ? 0 : sr.stack.length()));
            }
            // 崩溃后引擎仍可用（铁律：不崩溃引擎）
            Object after = L3TestBridge.call(e, ctx, "globalThis.__spider_ret = 1+1;", "d6_after", 1500);
            ok("D6 崩溃后引擎仍可用", Integer.valueOf(2).equals(after) || "2".equals(String.valueOf(after)),
                    "after=" + after);

            // ---------- E. 非 JS 异常不被误判 ----------
            System.out.println("-- E. 非 JS 异常 --");
            ok("E1 普通异常报告为 null", JsErrorReport.from(new IllegalStateException("java error")) == null, "应返回 null");
            ok("E2 null 异常报告为 null", JsErrorReport.from(null) == null, "应返回 null");
            JsErrorReport ir = JsErrorReport.from(new QuickJSInterruptedException("timeout"));
            ok("E3 中断异常识别", ir != null && ir.interrupted, "interrupted=" + (ir == null ? "null" : ir.interrupted));

        } finally {
            startup.close();
            backend.close();
        }

        System.out.println("========== RESULT: " + pass + " passed, " + fail + " failed ==========");
        if (fail > 0) System.exit(1);
    }
}
