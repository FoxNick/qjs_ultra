package com.whl.quickjs.android;

/**
 * Android 侧 native 库加载入口（纯异步框架）。
 *
 * <p>已移除同步框架 QuickJSContext 的 Console 转发方法；console 输出由
 * {@code com.whl.quickjs.spider.engine.QuickJsEngine} 承载的宿主函数
 * （{@code com.whl.quickjs.binding.Global} 等）或 {@code QuickJSIsolate} 承担。
 */
public final class QuickJSLoader {

    /** 加载 QuickJS 共享库（含纯异步 QuickJSIsolate JNI）。 */
    public static void init() {
        System.loadLibrary("quickjs-android-wrapper");
    }

    /** 启动线程把 stdout/stderr 重定向到 logcat。 */
    public static native void startRedirectingStdoutStderr(String tag);
}
