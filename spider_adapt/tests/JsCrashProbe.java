import com.whl.quickjs.spider.*;
import com.whl.quickjs.spider.engine.QuickJsEngine;
import java.io.File;

/**
 * JS 崩溃路径探针（隔离 JVM：每次只跑一个场景）。
 * 用法: java ... JsCrashProbe <场景号>
 */
public class JsCrashProbe {
    static { System.loadLibrary("qjsiso"); }
    static String read(String p) throws Exception {
        return new String(java.nio.file.Files.readAllBytes(new File(p).toPath()), "UTF-8");
    }
    public static void main(String[] a) throws Exception {
        String base = System.getProperty("spider.adapt", ".");
        String assets = new File(base, "assets").getAbsolutePath();
        TestBackend backend = new TestBackend();
        backend.respond("66s6", "<html></html>");
        com.github.catvod.utils.Asset.put("js/lib/http.js", read(new File(assets, "js/lib/http_compat.js").getAbsolutePath())
                + "\nif(typeof console!=='undefined'){console.stdout=function(){};console.stderr=console.stdout;}\n"
                + "globalThis.$js={toString:function(fn){return typeof fn==='function'?fn.toString():String(fn);}};");
        String scene = a.length > 0 ? a[0] : "1";
        Startup st = new Startup();
        try {
            final QuickJsEngine e = st.engine();
            final long ctx = e.createSourceContext();
            switch (scene) {
                case "1": // 原生 throw
                    System.out.println("S1: " + e.callAsyncInline(ctx, "throw new Error('S1')", "s1", 1000, 1));
                    break;
                case "2": // 深度递归（栈溢出）
                    System.out.println("S2: " + e.callAsyncInline(ctx,
                            "function f(n){return f(n+1);} globalThis.__spider_ret=f(0);", "s2", 1500, 1));
                    break;
                case "3": // 超大数组分配（OOM 压力）
                    System.out.println("S3: " + e.callAsyncInline(ctx,
                            "var a=[]; for(var i=0;i<1000000;i++)a.push(i); globalThis.__spider_ret=a.length;", "s3", 3000, 1));
                    break;
                case "4": // Function 构造器 eval（危险动态代码）
                    System.out.println("S4: " + e.callAsyncInline(ctx,
                            "globalThis.__spider_ret = new Function('return 1+2')();", "s4", 1000, 1));
                    break;
                case "5": // 二次 eval 闭包（上一轮 SIGSEGV 路径）
                    System.out.println("S5: " + e.callAsyncInline(ctx,
                            "var s='(()=>{return 42;})'; var fn=eval(s); globalThis.__spider_ret=fn();", "s5", 1000, 1));
                    break;
                case "6": // Java 回调里抛错（Global._http 边界）
                    System.out.println("S6: " + e.callAsyncInline(ctx,
                            "globalThis.__spider_ret = _http('x',{promise:false});", "s6", 1000, 1));
                    break;
                default:
                    System.out.println("unknown scene " + scene);
            }
        } catch (Throwable t) {
            System.out.println("CAUGHT: " + t.getClass().getName() + ": " + t.getMessage());
        } finally {
            st.close();
            backend.close();
        }
        System.out.println("SCENE-" + scene + "-DONE");
    }
}
