import com.whl.quickjs.spider.*;
import com.whl.quickjs.spider.engine.QuickJsEngine;
import com.whl.quickjs.spider.crawler.Spider;
import com.whl.quickjs.wrapper.QuickJSIsolate;
import com.whl.quickjs.wrapper.QuickJSException;
import java.io.File;
import java.util.concurrent.*;

/**
 * JS 错误异常链路探针：实测各类 JS 代码错误在四层的表现。
 * 目标：确认位置信息(message+stack)是否保留、是否被吞、是否 native 崩溃。
 */
public class JsErrorProbe {
    static { System.loadLibrary("qjsiso"); }
    static String read(String p) throws Exception {
        return new String(java.nio.file.Files.readAllBytes(new File(p).toPath()), "UTF-8");
    }
    interface TS { Object get() throws Throwable; }
    static void probe(String label, TS f) {
        long t = System.nanoTime();
        try {
            Object r = f.get();
            System.out.printf("[%-34s] %6dms  返回=%s%n", label,
                    (System.nanoTime() - t) / 1000000, clip(r));
        } catch (Throwable e) {
            String cn = e.getClass().getName();
            boolean qjs = e instanceof QuickJSException;
            boolean jsErr = qjs && ((QuickJSException) e).isJSError();
            String msg = e.getMessage() == null ? "" : e.getMessage();
            boolean hasLoc = msg.contains(".js:") || msg.contains("at ") || msg.contains("SyntaxError")
                    || msg.contains("TypeError") || msg.contains("ReferenceError") || msg.contains("Error:");
            System.out.printf("[%-34s] %6dms  抛出=%s jsErr=%s hasLoc=%s%n       msg=%s%n", label,
                    (System.nanoTime() - t) / 1000000, cn, jsErr, hasLoc,
                    msg.replace("\n", " | ").substring(0, Math.min(200, msg.replace("\n", " | ").length())));
        }
    }
    static String clip(Object o) {
        if (o == null) return "null";
        String s = String.valueOf(o);
        return s.length() > 120 ? s.substring(0, 120) + "…" : s;
    }

    public static void main(String[] a) throws Exception {
        String base = System.getProperty("spider.adapt", ".");
        String assets = new File(base, "assets").getAbsolutePath();
        TestBackend backend = new TestBackend();
        backend.respond("66s6", "<html></html>");
        com.github.catvod.utils.Asset.put("js/lib/http.js", read(new File(assets, "js/lib/http_compat.js").getAbsolutePath())
                + "\nif(typeof console!=='undefined'){console.stdout=function(){};console.stderr=console.stdout;}\n"
                + "globalThis.$js={toString:function(fn){return typeof fn==='function'?fn.toString():String(fn);}};");
        Startup st = new Startup();
        try {
            final QuickJsEngine e = st.engine();
            final long ctx = e.createSourceContext();

            System.out.println("===== A. 同步求值层（isolate.evaluate） =====");
            probe("A1 语法错误", () -> {
                synchronized (e.lock()) { return e.evaluate(ctx, "var x = ;", "syntax_err.js"); }
            });
            probe("A2 运行时 TypeError", () -> {
                synchronized (e.lock()) { return e.evaluate(ctx, "var o=null; o.foo.bar;", "runtime_err.js"); }
            });
            probe("A3 显式 throw Error", () -> {
                synchronized (e.lock()) { return e.evaluate(ctx, "throw new Error('BOOM-A3');", "throw_err.js"); }
            });

            System.out.println("===== B. 异步求值层（isolate.evaluateAsync + pump） =====");
            probe("B1 async 顶层语法错误", () -> L3TestBridge.call(e, ctx,
                    "var x = ;", "async-syntax", 1500));
            probe("B2 async 顶层 throw", () -> L3TestBridge.call(e, ctx,
                    "throw new Error('BOOM-B2');", "async-throw", 1500));
            probe("B3 async 内 await rejected", () -> L3TestBridge.call(e, ctx,
                    "await Promise.reject(new Error('BOOM-B3')); globalThis.__spider_ret='after';", "async-reject", 1500));

            System.out.println("===== C. 业务事务层（callAsyncInline 包 async function） =====");
            probe("C1 body 同步 throw", () -> L3TestBridge.call(e, ctx,
                    "throw new Error('BOOM-C1');", "inline-throw", 1500));
            probe("C2 body await rejected", () -> L3TestBridge.call(e, ctx,
                    "await Promise.reject(new Error('BOOM-C2')); globalThis.__spider_ret='after';", "inline-reject", 1500));
            probe("C3 body 调不存在函数", () -> L3TestBridge.call(e, ctx,
                    "globalThis.__spider_ret = globalThis.__NO_SUCH_FN__();", "inline-undef", 1500));
            probe("C4 body 置 ret 后抛错", () -> L3TestBridge.call(e, ctx,
                    "globalThis.__spider_ret='SET'; throw new Error('BOOM-C4');", "inline-ret-then-throw", 1500));

            System.out.println("===== D. Spider 接口层（业务函数抛错） =====");
            Startup st2 = new Startup();
            try {
                Spider s = st2.spider("errSrc", "assets://cat/央视频.js");
                probe("D1 spider.init 正常", () -> s.initAsync("{}").get(20, TimeUnit.SECONDS));
                s.close();
            } finally { st2.close(); }

            System.out.println("===== E. 已知崩溃路径（二次 eval 闭包，单独隔离） =====");
            System.out.println("（该场景在独立探针运行，避免杀死主进程）");

        } finally {
            st.close();
            backend.close();
        }
        System.out.println("PROBE-DONE");
    }
}
