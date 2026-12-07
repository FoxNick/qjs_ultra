import com.whl.quickjs.spider.Startup;
import com.whl.quickjs.spider.engine.QuickJsEngine;
import com.whl.quickjs.spider.utils.Module;
import com.whl.quickjs.wrapper.QuickJSIsolate;
import com.whl.quickjs.wrapper.JSRef;
import com.whl.quickjs.wrapper.JSFunction;

import java.io.File;
import java.util.*;

/**
 * 「恢复原版 sp 结构」功能套件：验证按上传包原版补齐的类名/职责/注入函数。
 * <ul>
 *   <li>Module.get().fetch() 单例 + LRU（原版 Module 调用链）；</li>
 *   <li>Global 补齐的原版注入函数：setTimeout / batchFetch / gbkDecode / pd；</li>
 *   <li>JSRef.dup() 独立句柄（setTimeout 跨回调持有 JSFunction 的基础）；</li>
 *   <li>句柄释放：setTimeout 回调句柄不泄露（Stress 由外部压力套件覆盖）。</li>
 * </ul>
 */
public class SpiderRestoreSuite {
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
    static String read(String p) throws Exception {
        return new String(java.nio.file.Files.readAllBytes(new File(p).toPath()), "UTF-8");
    }

    public static void main(String[] args) throws Exception {
        String base = System.getProperty("spider.adapt", ".");
        String assets = new File(base, "assets").getAbsolutePath();
        String sources = new File(base, "tests/sources").getAbsolutePath();
        System.out.println("========== 恢复原版 sp 结构 (SpiderRestoreSuite) ==========");

        // 真实本地 HTTP 后端：Java 端代理端口 Proxy.getPort() 指向本 server（真 OkHttp 发包）
        TestBackend backend = new TestBackend();
        backend.respond("/bf", "[\"a\",\"b\"]");
        // 源与 http.js 通过 Asset 注册表注入（纯 Java 端唯一的路径模拟）
        com.github.catvod.utils.Asset.put("js/lib/http.js", read(new File(assets, "js/lib/http.js").getAbsolutePath()));
        Startup startup = new Startup();
        QuickJsEngine engine = startup.engine();
        long ctx = engine.parentContext();

        try {
            /* ---- 注入函数存在性（对齐原版 Global 19 项函数集合） ---- */
            String[] fns = {"s2t", "t2s", "getProxy", "js2Proxy", "setTimeout", "batchFetch",
                    "_http", "praseHost", "pd", "pdfh", "pdfa", "pdfl", "joinUrl",
                    "gbkDecode", "gzipDecompress", "brDecompress", "getRandomValues",
                    "md5X", "aesX", "rsaX", "rsaEncrypt", "rsaDecrypt"};
            int present = 0;
            for (String fn : fns) {
                Object t = engine.isolate().evaluate(ctx, "typeof " + fn + ";", "chk.js");
                if ("function".equals(String.valueOf(t))) present++;
                else System.out.println("     missing fn: " + fn + " -> " + t);
            }
            eq("原版 Global 注入函数齐全(22 项，含补齐的 4 项)", fns.length, present);

            /* ---- pd：原版 createCtx 单独 set 的 pd(html,rule,urlKey) ---- */
            Object pd = engine.isolate().evaluate(ctx,
                    "pd('<div class=\"t\">Hello</div>', '.t&&Text', '');", "pd.js");
            ok("pd 返回解析文本 Hello", pd != null && String.valueOf(pd).contains("Hello"), "pd=" + pd);

            /* ---- gbkDecode：GB2312 字节解码（原版入参 JSArray） ---- */
            Object gbk = engine.isolate().evaluate(ctx,
                    "gbkDecode([0xC4,0xE3,0xBA,0xC3]);", "gbk.js"); // "你好" GBK
            eq("gbkDecode 解码 GBK 字节", "你好", gbk);

            /* ---- batchFetch：走 Java 端本地代理接口（Proxy.getPort()/bf → 本 server，返回 list 直通） ---- */
            Object bf = L3TestBridge.call(engine, ctx,
                    "var r=batchFetch({url:'" + backend.base() + "/bf'}); globalThis.__bf=JSON.stringify(r); r;",
                    "bf.js", 128);
            Object bfStr = engine.isolate().getProperty(ctx, "__bf");
            ok("batchFetch 返回列表数据直通", bfStr != null && String.valueOf(bfStr).contains("a"),
                    "bf=" + bfStr);

            /* ---- setTimeout：延迟回调执行（句柄 dup 跨回调持有） ---- */
            engine.isolate().evaluate(ctx,
                    "globalThis.__timerFired=0; setTimeout(function(){globalThis.__timerFired=1;}, 30);",
                    "timer.js");
            long deadline = System.nanoTime() + 3_000_000_000L;
            Object fired = null;
            while (System.nanoTime() < deadline) {
                fired = engine.isolate().getProperty(ctx, "__timerFired");
                if (fired instanceof Number && ((Number) fired).intValue() == 1) break;
                Thread.sleep(20);
            }
            eq("setTimeout 延迟回调执行", 1, fired instanceof Number ? ((Number) fired).intValue() : -1);

            /* ---- Module.get().fetch() 单例 + LRU（原版调用链） ---- */
            com.github.catvod.utils.Asset.put("assets://restore/mod.js", "export const v=42;");
            String m1 = Module.get().fetch("assets://restore/mod.js");
            eq("Module.get().fetch 取源", "export const v=42;", m1);
            String m2 = Module.get().fetch("assets://restore/mod.js");
            eq("Module.get().fetch LRU 命中", m1, m2);
            ok("Module 单例唯一", Module.get() == Module.get(), "");

            /* ---- JSRef.dup() 独立句柄：close 原句柄后副本仍可用 ---- */
            try (QuickJSIsolate iso = new QuickJSIsolate()) {
                long c = iso.getMainContext();
                JSFunction fn = (JSFunction) iso.evaluateRef(c, "(function(){return 7;})", "dup.js");
                JSRef copy = fn.dup();
                ok("dup 产生不同句柄", copy.handle() != fn.handle(), "a=" + fn.handle() + " b=" + copy.handle());
                fn.close();
                Object r = copy.call().toJava();
                eq("原句柄 close 后副本仍可调用", 7, r);
                copy.close();
            }
        } catch (Throwable t) {
            ok("SpiderRestoreSuite 异常", false, String.valueOf(t));
            t.printStackTrace();
        } finally {
            startup.close();
            backend.close();
        }
        System.out.println("RESULT: pass=" + pass + " fail=" + fail);
        if (fail > 0) System.exit(1);
    }
}
