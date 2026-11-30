package com.whl.quickjs.spider.crawler;

import com.whl.quickjs.spider.engine.QuickJsEngine;
import com.whl.quickjs.spider.loader.SpiderBootstrap;
import com.whl.quickjs.spider.utils.JsErrorReport;
import com.whl.quickjs.spider.utils.SpiderUtils;
import com.whl.quickjs.wrapper.JSRef;
import com.whl.quickjs.wrapper.QuickJSException;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.atomic.AtomicBoolean;

/**
 * 上传包 {@code com.whl.quickjs.spider.crawler.Spider} 的适配版：
 * 每源一个子 context，执行接口异步化（CompletableFuture），源码走 ES module + loader。
 *
 * <p>原版每源 {@code QuickJSContext.create()}（每源一个 runtime + 单线程 executor），
 * 本版改为共享 {@link QuickJsEngine} 单运行时，每源仅建子 context，接口经
 * {@code await (async function(){...})()} → 泵 job → 读结果 的纯异步链路。
 */
public final class Spider implements AutoCloseable {

    private final QuickJsEngine engine;
    private final String key;
    private final String api;
    private final long ctx;
    private final AtomicBoolean closed = new AtomicBoolean(false);
    private volatile boolean cat = false;
    private volatile boolean drpy = false;
    private volatile String ruleSource = null;
    /** 源加载期的 JS 错误报告（含源码位置）；加载成功为 null。 */
    private volatile JsErrorReport loadError;

    public Spider(QuickJsEngine engine, String key, String api) {
        if (engine == null || api == null) throw new NullPointerException();
        this.engine = engine;
        this.key = key;
        this.api = api;
        this.ctx = engine.createSourceContext();
        initObject();
    }

    public String key() { return key; }
    public String api() { return api; }
    public long contextHandle() { return ctx; }
    public boolean isCat() { return cat; }
    public boolean isDrpy() { return drpy; }
    public boolean isClosed() { return closed.get(); }
    /** 源加载期 JS 错误报告（含源码位置）；无错误返回 null。 */
    public JsErrorReport loadError() { return loadError; }
    /** 引擎最近一次 JS 错误报告（含源码位置）。 */
    public JsErrorReport lastError() { return engine.lastError(); }

    /** 加载源模块并发布 __JS_SPIDER__（在引擎锁内，与异步事务同一串行域）。 */
    private void initObject() {
        // 判定源类型：drpy 源是普通脚本 var rule（无 import/export）；cat 源是 ES module。
        // 供源走上传包原版 Module.get().fetch()（OkHttp.string/Asset.read，双端 classpath 切换）。
        String srcCode = com.whl.quickjs.spider.utils.Module.get().fetch(api);
        drpy = srcCode != null && srcCode.contains("var rule")
                && !srcCode.matches("(?s).*\\bexport\\b.*") && !srcCode.matches("(?s).*\\bimport\\b.*");
        cat = !drpy;
        if (drpy) this.ruleSource = srcCode;
        final String bootstrap = drpy
                ? SpiderBootstrap.drpySource(srcCode)
                : SpiderBootstrap.source(api);
        CompletableFuture<Void> f = new CompletableFuture<>();
        engine.execute(() -> {
            synchronized (engine.lock()) {
                try {
                    engine.isolate().evaluateModule(ctx, bootstrap,
                            SpiderBootstrap.BOOTSTRAP_MODULE);
                    // cat 源以 __jsEvalReturn 为入口；drpy 源由引擎提供接口；default 导出形态兼容。
                    Object probe = engine.isolate().evaluate(ctx,
                            "typeof globalThis.__JS_SPIDER__ === 'object'", "probe.js");
                    if (!Boolean.TRUE.equals(probe)) {
                        engine.isolate().evaluate(ctx, "globalThis.__JS_SPIDER__ = {};", "probe.js");
                    }
                    f.complete(null);
                } catch (Throwable t) {
                    f.completeExceptionally(t);
                }
            }
        });
        try { f.get(); }
        catch (java.util.concurrent.ExecutionException e) {
            Throwable cause = e.getCause();
            // 铁律：JS 加载错误不吞——记录带位置的报告，供业务层可观测（不崩溃引擎）。
            loadError = JsErrorReport.from(cause);
            if (Boolean.getBoolean("spider.debug")) cause.printStackTrace();
            cat = true; // 兼容：加载失败也保留对象，由接口调用返回空
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
        }
    }

    /* ---------- 异步接口 ---------- */

    /**
     * 调用 JS 接口函数（句柄式新链路）。
     *
     * <p>旧实现把接口调用拼成 {@code __spider_ret=await o.xxx(...)} 字符串再轮询全局变量；
     * 本版改为 evaluateRef 拿 __JS_SPIDER__ 对象句柄 → JSObject.invoke 取方法并以对象为 this
     * 调用 → JSPromise.awaitSettled 泵 job → result().toJava 取结果，全程句柄 try-with-resources
     * 释放。RawJs（drpy init 原始 JS 表达式）在锁内先 evaluateRef 求值再作实参直传。
     */
    private CompletableFuture<Object> call(String func, Object... args) {
        CompletableFuture<Object> out = new CompletableFuture<>();
        if (closed.get()) { out.complete(null); return out; }
        String safe = SpiderUtils.sanitizeFuncName(func);
        engine.execute(() -> {
            synchronized (engine.lock()) {
                try {
                    Object[] cooked = cookArgs(args); /* RawJs → Java 值 */
                    out.complete(engine.callAsyncRefInline(ctx,
                            "globalThis.__JS_SPIDER__", safe, cooked));
                } catch (Throwable t) {
                    // callAsyncRefInline 内已记录带源码位置的 lastError，这里原样上抛。
                    out.completeExceptionally(t);
                }
            }
        });
        return out;
    }

    /** 把实参里的 RawJs（原始 JS 表达式）在锁内求值为 Java 值，其余原样直传。 */
    private Object[] cookArgs(Object[] args) {
        Object[] out = new Object[args.length];
        for (int i = 0; i < args.length; i++) {
            Object a = args[i];
            if (a instanceof RawJs) {
                try (JSRef r = engine.isolate().evaluateRef(ctx, ((RawJs) a).expr, "arg.js")) {
                    out[i] = r.toJava();
                }
            } else {
                out[i] = a;
            }
        }
        return out;
    }

    /** cat 源 init 需 {stype,skey,ext}；drpy 源 init 需 rule（源码字符串或 JSON），作为原始 JS 表达式注入。 */
    private String initArg(String extend) {
        if (drpy) {
            // drpy 引擎 init 接受规则源码字符串（内部 eval var rule）。bootstrap 已 init 过，
            // 这里用同一份 rule 源码幂等重入，绝不能传 {stype,skey}（会覆盖 rule 为空配置）。
            return ruleSource != null ? SpiderUtils.jsString(ruleSource) : "''";
        }
        String extJs = SpiderUtils.tryParseJson(extend);
        return "{stype:3,skey:" + SpiderUtils.jsString(key) + ",ext:" + extJs + "}";
    }

    public CompletableFuture<String> initAsync(String extend) {
        if (drpy) {
            // drpy 源的 rule 已在 bootstrap 里经 drpy2 引擎 init 完成（原版壳层行为）；
            // 此处幂等返回，不做二次 init——二次 eval rule 里的 $js.toString 闭包会触发
            // native JSValue 生命周期问题。extend 仅作扩展参数，不重载规则。
            CompletableFuture<String> ok = new CompletableFuture<>();
            ok.complete("");
            return ok;
        }
        return call("init", new RawJs(initArg(extend))).thenApply(SpiderUtils::asString);
    }
    public CompletableFuture<String> homeContentAsync(boolean filter) {
        return call("home", filter).thenApply(SpiderUtils::asString);
    }
    public CompletableFuture<String> homeVideoContentAsync() {
        return call("homeVod").thenApply(SpiderUtils::asString);
    }
    public CompletableFuture<String> categoryContentAsync(String tid, String pg, boolean filter, Map<String, String> extend) {
        return call("category", tid, pg, filter, extend == null ? new HashMap<>() : extend)
                .thenApply(SpiderUtils::asString);
    }
    public CompletableFuture<String> detailContentAsync(List<String> ids) {
        return call("detail", ids == null || ids.isEmpty() ? "" : ids.get(0)).thenApply(SpiderUtils::asString);
    }
    public CompletableFuture<String> searchContentAsync(String k, boolean quick) {
        return call("search", k, quick).thenApply(SpiderUtils::asString);
    }
    public CompletableFuture<String> searchContentAsync(String k, boolean quick, String pg) {
        return call("search", k, quick, pg).thenApply(SpiderUtils::asString);
    }
    public CompletableFuture<String> playerContentAsync(String flag, String id, List<String> vipFlags) {
        return call("play", flag, id, vipFlags == null ? new ArrayList<>() : vipFlags)
                .thenApply(SpiderUtils::asString);
    }
    public CompletableFuture<String> actionAsync(String action) {
        return call("action", action).thenApply(SpiderUtils::asString);
    }

    /** 代理接口（对齐原版 proxyLocal）：cat 源 proxy({url,header})，drpy 源 proxy(params)。返回 JSON 数组字符串。 */
    public CompletableFuture<String> proxyAsync(Map<String, Object> params) {
        return call("proxy", params == null ? new HashMap<>() : params).thenApply(v -> {
            if (v == null) return "[]";
            if (v instanceof String) return SpiderUtils.asString(v);
            try { return new com.google.gson.Gson().toJson(v); }
            catch (Throwable t) { return SpiderUtils.asString(v); }
        });
    }

    /* ---------- 阻塞外观（兼容 catvod 同步接口） ---------- */

    public String init(String extend) { return join(initAsync(extend)); }
    public String homeContent(boolean filter) { return join(homeContentAsync(filter)); }
    public String homeVideoContent() { return join(homeVideoContentAsync()); }
    public String categoryContent(String tid, String pg, boolean filter, Map<String, String> extend) {
        return join(categoryContentAsync(tid, pg, filter, extend));
    }
    public String detailContent(List<String> ids) { return join(detailContentAsync(ids)); }
    public String searchContent(String k, boolean quick) { return join(searchContentAsync(k, quick)); }
    public String searchContent(String k, boolean quick, String pg) { return join(searchContentAsync(k, quick, pg)); }
    public String playerContent(String flag, String id, List<String> vipFlags) { return join(playerContentAsync(flag, id, vipFlags)); }
    public String action(String action) { return join(actionAsync(action)); }

    private static <T> T join(CompletableFuture<T> f) {
        try { return f.get(); }
        catch (java.util.concurrent.ExecutionException e) {
            Throwable c = e.getCause();
            // 铁律：JS 错误原样透传（保留 isJSError 与 stack 位置），不降级、不吞。
            if (c instanceof QuickJSException) throw (QuickJSException) c;
            if (c instanceof RuntimeException) throw (RuntimeException) c;
            throw new RuntimeException(c);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new RuntimeException("interrupted", e);
        }
    }

    /** 源码原始 JS 表达式参数，argToJs 时不再二次序列化。 */
    public static final class RawJs {
        public final String expr;
        public RawJs(String expr) { this.expr = expr; }
    }

    /** 销毁该源子 context（幂等，不影响其他源与 runtime）。 */
    @Override
    public void close() {
        if (!closed.compareAndSet(false, true)) return;
        engine.destroySourceContext(ctx);
    }
}
