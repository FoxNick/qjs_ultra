import com.whl.quickjs.spider.Startup;
import com.whl.quickjs.spider.crawler.Spider;

import java.io.File;
import java.util.*;
import java.util.concurrent.*;

/**
 * 真实源探针：用真实网络调用上传包里的 cat/drpy 源各接口，观察当前框架的真实行为。
 * 不做断言，只打印：接口名 / 耗时 / 返回片段，用于诊断 req 语义是否兼容真实源。
 */
public class RealSourceProbe {
    static { System.loadLibrary("qjsiso"); }

    static String read(String p) throws Exception {
        return new String(java.nio.file.Files.readAllBytes(new File(p).toPath()), "UTF-8");
    }
    static String clip(String s) {
        if (s == null) return "<null>";
        return s.length() > 260 ? s.substring(0, 260) + "…(len=" + s.length() + ")" : s;
    }
    interface ThrowingSupplier { String get() throws Exception; }
    static void call(String label, ThrowingSupplier f) {
        long t0 = System.nanoTime();
        try {
            String r = f.get();
            System.out.printf("  %-28s %6dms  -> %s%n", label,
                    (System.nanoTime() - t0) / 1_000_000, clip(r));
        } catch (Throwable e) {
            System.out.printf("  %-28s %6dms  !! %s: %s%n", label,
                    (System.nanoTime() - t0) / 1_000_000,
                    e.getClass().getSimpleName(), e.getMessage());
        }
    }

    public static void main(String[] args) throws Exception {
        String base = System.getProperty("spider.adapt", ".");
        String assets = new File(base, "assets").getAbsolutePath();
        String sources = new File(base, "tests/sources").getAbsolutePath();
        System.out.println("========== 真实源探针（当前框架行为）==========");
        System.out.println("assets=" + assets + "  sources=" + sources);

        String shim = "\nif(typeof console!=='undefined'){console.stdout=function(){};console.stderr=console.stdout;}"
                + "\nglobalThis.$js={toString:function(fn){return typeof fn==='function'?fn.toString():String(fn);}};";
        com.github.catvod.utils.Asset.put("js/lib/http.js", read(new File(assets, "js/lib/http_compat.js").getAbsolutePath()) + shim);
        Startup startup = new Startup();

        try {
            // ---- 央视频（cat，同步 req 写法）----
            System.out.println("\n[央视频.js]  同步 res.content 写法");
            Spider cctv = startup.spider("央视频", "assets://cat/央视频.js");
            call("init", () -> cctv.initAsync("{}").get());
            call("home(false)", () -> cctv.homeContentAsync(false).get());
            call("homeVod", () -> cctv.homeVideoContentAsync().get());
            call("category", () -> cctv.categoryContentAsync("dsj", "1", false, new LinkedHashMap<>()).get());
            call("search(新闻)", () -> cctv.searchContentAsync("新闻", false).get());
            cctv.close();

            // ---- 央视片库（cat，await req 写法）----
            System.out.println("\n[央视片库[新qjs].js]  await req 写法");
            Spider cc = startup.spider("央视片库", "assets://cat/央视片库[新qjs].js");
            call("init", () -> cc.initAsync("{}").get());
            call("home(false)", () -> cc.homeContentAsync(false).get());
            call("category(dsj)", () -> cc.categoryContentAsync("dsj", "1", false, new LinkedHashMap<>()).get());
            call("search(新闻)", () -> cc.searchContentAsync("新闻", false, "1").get());
            cc.close();
        } finally {
            startup.close();
        }
        System.out.println("\n========== 探针结束 ==========");
    }
}
