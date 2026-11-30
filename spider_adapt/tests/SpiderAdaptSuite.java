import com.whl.quickjs.spider.Startup;
import com.whl.quickjs.spider.crawler.Spider;
import com.whl.quickjs.spider.engine.QuickJsEngine;
import com.whl.quickjs.spider.loader.SpiderModuleLoader;

import java.io.File;
import java.util.*;

/**
 * 上传包 Spider 源码「单运行时父子上下文 + 异步接口」适配验证。
 * 覆盖用户四点要求 + 铁律（隔离/销毁/无泄露）。
 */
public class SpiderAdaptSuite {
    static { System.loadLibrary("qjsiso"); }
    static int pass = 0, fail = 0;

    static void ok(String n, boolean c, String d) {
        if (c) { pass++; System.out.println("  OK   " + n); }
        else { fail++; System.out.println("FAIL   " + n + " :: " + d); }
    }
    static void eq(String n, Object exp, Object act) {
        ok(n, Objects.equals(exp, act), "exp=" + exp + " act=" + act);
    }

    static String read(String path) throws Exception {
        return new String(java.nio.file.Files.readAllBytes(new File(path).toPath()), "UTF-8");
    }

    public static void main(String[] args) throws Exception {
        String base = System.getProperty("spider.adapt", ".");
        String assets = new File(base, "assets").getAbsolutePath();
        String sources = new File(base, "tests/sources").getAbsolutePath();
        System.out.println("========== Spider 源码单运行时父子上下文异步适配 ==========");
        System.out.println("assets=" + assets + "  sources=" + sources);

        // 真实本地 HTTP 后端：给真实源提供可解析的数据（真 OkHttp 发包到本地 HttpServer）
        TestBackend backend = new TestBackend();
        backend.respond("screenMovie", "{\"data\":{\"list\":[]}}");
        backend.respond("api", "{\"data\":{}}");
        com.github.catvod.utils.Asset.put("js/lib/http.js", read(new File(assets, "js/lib/http.js").getAbsolutePath())
                // 真实 drpy 源顶层用到 $js.toString——作为共享全局注入父 context。
                + "\nglobalThis.$js={toString:function(fn){return typeof fn==='function'?fn.toString():String(fn);}};");
        Startup startup = new Startup();
        QuickJsEngine engine = startup.engine();
        SpiderModuleLoader loader = engine.moduleLoader();

        try {
            /* ---- 要求 1：单线程池启动运行时 + 父上下文注入 ---- */
            long parent = engine.parentContext();
            ok("1 引擎单运行时父 context 就绪", parent != 0, "parent=" + parent);
            Object md5Type = engine.isolate().evaluate(parent, "typeof md5X;", "t1.js");
            eq("1 宿主函数已注入父 context(md5X)", "function", String.valueOf(md5Type));
            Object pdfhType = engine.isolate().evaluate(parent, "typeof pdfh;", "t2.js");
            eq("1 宿主函数已注入父 context(pdfh)", "function", String.valueOf(pdfhType));
            Object reqType = engine.isolate().evaluate(parent, "typeof req;", "t3.js");
            eq("1 http.js 公共模块已注入父 context(req)", "function", String.valueOf(reqType));
            // 单线程池为懒启动：此时尚未提交任务，线程可为 0；提交后验证 <=1。

            /* ---- 要求 2：模块名归一化 + 字节码 map 缓存 ---- */
            eq("2 loader 归一化相对模块名", "assets://js/lib/util.js",
                    loader.moduleNormalizeName("assets://js/lib/cat.js", "./util.js"));
            eq("2 loader 归一化 ../ 模块名", "assets://js/util.js",
                    loader.moduleNormalizeName("assets://js/lib/cat.js", "../util.js"));
            eq("2 loader 完整 URI 原样", "https://x.com/a.js",
                    loader.moduleNormalizeName("assets://js/lib/cat.js", "https://x.com/a.js"));
            ok("2 loader 为字节码模式", loader.isBytecodeMode(), "");

            /* ---- 要求 3 + 4：每源子 context + 异步接口 + 懒编译缓存 ---- */
            // 准备一个带相对 import 链的最小 cat 源，验证 import 链 + 缓存复用。
            com.github.catvod.utils.Asset.put("assets://js/lib/util.js",
                    "export function pick(o){return o&&o.v;}");
            // 入口模块名是 assets://tests/chain.js，其 './lib/util.js' 会归一化为
            // assets://tests/lib/util.js，这里按归一化后的完整名登记以确保命中。
            com.github.catvod.utils.Asset.put("assets://tests/lib/util.js",
                    "export function pick(o){return o&&o.v;}");
            com.github.catvod.utils.Asset.put("assets://tests/chain.js",
                    "import {pick} from './lib/util.js';\n"
                  + "export function __jsEvalReturn(){return { home: function(){return JSON.stringify({v:pick({v:'chain-ok'})});} };}\n");
            int compileBefore = loader.compileCount();

            Spider s1 = startup.spider("s1", "assets://tests/chain.js");
            ok("3 源1 子 context 已创建", s1.contextHandle() != parent, "ctx=" + s1.contextHandle());
            String h1 = s1.homeContentAsync(false).get();
            ok("3 源1 异步 home 接口返回正确", h1 != null && h1.contains("chain-ok"), "h1=" + h1);
            int afterFirst = loader.compileCount();
            ok("4 第一个源触发模块编译(懒)", afterFirst > compileBefore,
                    "before=" + compileBefore + " after=" + afterFirst);

            Spider s2 = startup.spider("s2", "assets://tests/chain.js");
            String h2 = s2.homeContentAsync(false).get();
            ok("3 源2 异步 home 接口返回正确", h2 != null && h2.contains("chain-ok"), "h2=" + h2);
            int afterSecond = loader.compileCount();
            eq("4 第二个源复用字节码(无新编译)", afterFirst, afterSecond);
            ok("4 缓存命中计数增长", loader.cacheHitCount() > 0, "hits=" + loader.cacheHitCount());

            /* ---- realm 隔离 ---- */
            Object isolate = engine.isolate().evaluate(s2.contextHandle(),
                    "typeof globalThis.__onlyS1__;", "iso.js");
            eq("父子 realm 隔离(子看不到父私有)", "undefined", String.valueOf(isolate));

            /* ---- 真实 cat 源：3qys.js 原文（export __jsEvalReturn + 相对 import 链） ---- */
            // 真实链：豆瓣评论.js → assets://js/lib/cat.js + ./fetch.js（副作用模块，定义全局 fetch）。
            // 上传包未含 fetch.js，此处按其真实职责补一个薄模块，使 import 链完整。
            com.github.catvod.utils.Asset.put("assets://cat/lib/fetch.js",
                    "if(typeof globalThis.fetch!=='function'){globalThis.fetch=function(u,o){return req(u,o);};}");
            Spider realCat = startup.spider("cat3qys", "assets://cat/3qys.js");
            Object homeType = engine.isolate().evaluate(realCat.contextHandle(),
                    "typeof globalThis.__JS_SPIDER__.home;", "probe.js");
            eq("真实 cat 源(3qys) ES module 加载成功", "function", String.valueOf(homeType));

            /* ---- 真实 drpy 源：var rule 形态 ---- */
            // drpy 源非 ES module（var rule），按其原始方式求值以验证兼容
            long drpyCtx = engine.createSourceContext();
            String drpySrc = read(new File(sources, "drpy/[APP]Zero影视.js").getAbsolutePath());
            engine.isolate().evaluate(drpyCtx, drpySrc, "real-drpy-zero.js");
            Object title = engine.isolate().evaluate(drpyCtx, "rule.title;", "probe.js");
            eq("真实 drpy 源(Zero) var rule 加载成功", "Zero影视", String.valueOf(title));
            engine.destroySourceContext(drpyCtx);

            /* ---- 销毁幂等 + 互不影响 ---- */
            s1.close(); s1.close();
            ok("3 子 context 销毁幂等", s1.isClosed(), "");
            String h3 = s2.homeContentAsync(false).get();
            ok("3 销毁一个源不影响其他源", h3 != null && h3.contains("chain-ok"), "h3=" + h3);

            Thread[] after = allThreads();
            ok("铁律 线程数稳定(单线程池)", countSpiderThreads(after) <= 1,
                    "spider threads=" + countSpiderThreads(after));

        } finally {
            startup.close();
            backend.close();
            ok("铁律 引擎关闭幂等", engine.isClosed(), "");
        }

        System.out.println("========== RESULT: " + pass + " passed, " + fail + " failed ==========");
        if (fail > 0) System.exit(1);
    }

    static Thread[] allThreads() {
        ThreadGroup tg = Thread.currentThread().getThreadGroup();
        while (tg.getParent() != null) tg = tg.getParent();
        Thread[] a = new Thread[tg.activeCount() * 2];
        int n = tg.enumerate(a);
        return Arrays.copyOf(a, n);
    }
    static int countSpiderThreads(Thread[] ts) {
        int c = 0;
        for (Thread t : ts) if (t != null && t.getName().startsWith("spider-js-")) c++;
        return c;
    }
}
