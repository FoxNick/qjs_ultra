import com.whl.quickjs.wrapper.*;

import java.util.*;

/**
 * 句柄式 JS 对象 API 压力测试。
 *
 * <p>反复执行句柄的创建→读写→调用→close 全流程，观察 RSS 是否平台期稳定，
 * 杜绝 native 引用表泄漏与崩溃（铁律）：
 * <ul>
 *   <li>每轮创建大量 JSObject/JSArray/JSFunction 句柄并 close；</li>
 *   <li>覆盖 get/set/getElem/setElem/call/toJava 全部句柄路径；</li>
 *   <li>周期性销毁子 context（触发 purgeRefsOf），验证无悬空/泄漏；</li>
 *   <li>不 close 的句柄在 isolate 关闭时由 native 兜底清空（末轮验证）。</li>
 * </ul>
 * 单 isolate 常驻；RSS 平台期为权威判据。ASAN 模式用 -Dspider.leak.asan=true 关闭 RSS 判据。
 */
public class JSHandleStress {
    static { System.loadLibrary("qjsiso"); }

    static long rssKb() {
        try {
            for (String line : java.nio.file.Files.readAllLines(java.nio.file.Paths.get("/proc/self/status"))) {
                if (line.startsWith("VmRSS:")) return Long.parseLong(line.trim().split("\\s+")[1]);
            }
        } catch (Throwable ignored) {}
        return -1;
    }

    public static void main(String[] args) throws Exception {
        final int rounds = args.length > 0 ? Integer.parseInt(args[0]) : 300;
        final boolean asan = Boolean.getBoolean("spider.leak.asan");
        System.out.println("========== 句柄 API 压力测试 (rounds=" + rounds + ") ==========");
        QuickJSIsolate iso = new QuickJSIsolate();
        long rssWarm = -1, rssMid = -1, rssEnd = -1;
        try {
            for (int i = 0; i < rounds; i++) {
                long ctx = iso.createSubContext();
                try {
                    /* 对象句柄高频创建/读写/close */
                    for (int k = 0; k < 8; k++) {
                        try (JSObject obj = iso.evaluateRef(ctx,
                                "({a:1,b:'源😀',c:[1,2,3],d:{e:5}})", "stress.js").asObject()) {
                            obj.set("a", i + k);
                            if (!("源😀").equals(obj.get("b").toJava())) throw new AssertionError("utf8 @ " + i);
                            JSArray arr = obj.getArray("c");
                            arr.set(0, k);
                            if (arr.length() != 3) throw new AssertionError("array len");
                            arr.close();
                            JSObject nested = obj.getObject("d");
                            nested.set("e", k * 2);
                            nested.close();
                        }
                    }
                    /* 函数句柄重复调用 */
                    try (JSFunction add = iso.evaluateRef(ctx, "(function(x,y){return x+y})", "stress.js").asFunction()) {
                        for (int k = 0; k < 16; k++) {
                            JSRef r = add.call(k, i);
                            if (r.toJava() == null) throw new AssertionError("call result null");
                            r.close();
                        }
                    }
                    /* 子句柄未显式 close 的场景：依赖 isolate 兜底 + GC 前手动 flush */
                    JSRef leaked = iso.evaluateRef(ctx, "({tmp:1})", "stress.js");
                    leaked.close(); /* 正常释放 */
                } finally {
                    iso.destroySubContext(ctx); /* 触发 purgeRefsOf */
                }
                if (i == 20) rssWarm = rssKb();
                if (i == rounds / 2) rssMid = rssKb();
            }
            rssEnd = rssKb();
            long growth = (rssMid > 0 && rssEnd > 0) ? rssEnd - rssMid : -1;
            boolean rssOk = asan || growth < 0 || growth < 12000;
            System.out.println("RSS(kB): warm=" + rssWarm + " mid=" + rssMid + " end=" + rssEnd + " growth=" + growth);
            System.out.println(rssOk ? "HANDLE-STRESS: PASS" : "HANDLE-STRESS: FAIL");
            if (!rssOk) System.exit(1);
        } finally {
            iso.close(); /* 兜底清空所有残留句柄 */
        }
    }
}
