package com.whl.quickjs.spider;

import com.whl.quickjs.spider.engine.QuickJsEngine;

import java.io.Closeable;

/**
 * 上传包 {@code com.whl.quickjs.spider.Startup} 的适配版启动入口：
 * 构造一个常驻单运行时引擎（单线程池启动 + 父上下文注入 + runtime 级 module loader）。
 * Android 端可在 androidx.startup Initializer 中调用 {@code QuickJSLoader.init()} 后持有本引擎单例。
 *
 * <p>按上传包原版结构：HTTP / 供源分别直走 {@code OkHttp.client} 与
 * {@code OkHttp.string/Asset.read}（安卓编 main.zip 真类、纯 Java 编同名 stub，classpath 切换），
 * 零自造 Provider 抽象。
 */
public final class Startup implements Closeable {
    private final QuickJsEngine engine;

    /** 启动引擎（默认 binding 宿主函数 Global/Local）。 */
    public Startup() {
        this.engine = new QuickJsEngine();
    }

    /**
     * app 对接入口：在默认宿主函数（binding 层 Global/Local，逻辑对齐原版同步框架）
     * 之上，追加或覆盖 app 自己的 {@code @Function} 宿主对象。同名函数覆盖默认，
     * 新名字追加，全部走父上下文共享注入、子 context 自动继承。
     *
     * @param hostObjects app 自定义宿主函数对象数组，可为 null
     */
    public Startup(Object[] hostObjects) {
        this.engine = new QuickJsEngine(hostObjects);
    }

    public QuickJsEngine engine() { return engine; }

    /** 便捷：为指定源创建 Spider 实例（每源一个子 context）。 */
    public com.whl.quickjs.spider.crawler.Spider spider(String key, String api) {
        return new com.whl.quickjs.spider.crawler.Spider(engine, key, api);
    }

    @Override
    public void close() { engine.close(); }
}
