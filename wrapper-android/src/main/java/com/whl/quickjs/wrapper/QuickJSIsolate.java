package com.whl.quickjs.wrapper;

import java.io.Closeable;
import java.lang.reflect.InvocationTargetException;
import java.lang.reflect.Method;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.atomic.AtomicInteger;

/**
 * 独立运行时（isolate）：一个 JSRuntime 下持有主 realm 与若干子 realm（父子上下文），
 * 它们共享 runtime 级中断/内存/模块加载配置，但各有独立 global。
 *
 * 真异步：脚本中的 Promise/async 不在 evaluate 时同步泵空，而是由宿主事件循环
 * 反复调用 {@link #pumpEventLoop(long)} 单步驱动 JS_ExecutePendingJob。
 *
 * 稳定性契约（铁律：杜绝内存泄露与异常崩溃）：
 *   1. {@link #close()} 幂等，且先中断运行中的 JS，再释放 native 资源；
 *   2. native 侧只持有 Java 对象的【弱引用】，本对象不会被 native 长期强引用，
 *      但调用方仍应在不用时 close()（native runtime 依赖显式释放）；
 *   3. Java 回调通过 {@link #registerCallback(long, JSCallFunction)} 注册，
 *      native 仅持弱引用；回调对象由本类的 {@link #callbacks} 强引用，
 *      close() 时统一解绑，杜绝悬空回调；
 *   4. 所有 native 错误经 QuickJSException / QuickJSInterruptedException 抛出，
 *      含 message + stack，不吞异常、不跨 JNI 边界传播原始 JS 值；
 *   5. 超时与中断跨线程安全：{@link #requestInterrupt()} 可在任意线程调用。
 *
 * native 库加载沿用既有约定（Android 侧 QuickJSLoader.init() /
 * JVM 侧 System.loadLibrary），本类不重复加载。
 */
public final class QuickJSIsolate implements Closeable {

    /** 异步 Promise 句柄：由 JS 侧 PendingPromise 返回，供 Java 侧稍后完成。 */
    public static final class PendingPromise {
        private final QuickJSIsolate owner;
        private final long handle;
        /**
         * once 门控：Promise 只能 settle 一次。异步 HTTP 的「正常回调」与「超时兜底」
         * 可能竞态同时到达，若无门控会 double-settle——第二次 enqueueResolution 会把
         * 迟到的结果投递到已完成的 resolver，轻则浪费一次跨线程投递，重则污染后续事务。
         * CAS 保证 resolve/reject/resolveObject 全局只有第一个生效。
         */
        private final java.util.concurrent.atomic.AtomicBoolean settled =
                new java.util.concurrent.atomic.AtomicBoolean(false);

        PendingPromise(QuickJSIsolate owner, long handle) {
            this.owner = owner;
            this.handle = handle;
        }

        /** 以 undefined 完成。 */
        public void resolve() { if (trySettle()) owner.resolvePending(handle, 0, false, 0, null); }

        /** 以布尔值完成。 */
        public void resolve(boolean v) { if (trySettle()) owner.resolvePending(handle, 2, v, 0, null); }

        /** 以数值完成。 */
        public void resolve(double v) { if (trySettle()) owner.resolvePending(handle, 3, false, v, null); }

        /** 以字符串完成。 */
        public void resolve(String v) { if (trySettle()) owner.resolvePending(handle, 4, false, 0, v); }

        /** 以任意 Java 对象完成（Map/Collection/数组/基础类型的数据直通，供异步 HTTP 响应等复合值）。 */
        public void resolveObject(Object v) { if (trySettle()) owner.resolvePendingObject(handle, v); }

        /** 拒绝该 Promise，reason 为字符串。 */
        public void reject(String reason) { if (trySettle()) owner.resolvePending(handle, 5, false, 0, reason); }

        /** 是否已 settle（供诊断/测试观察；正常业务无需关心）。 */
        public boolean isSettled() { return settled.get(); }

        /** CAS 抢占 settle 权：只有第一个调用者返回 true。 */
        private boolean trySettle() { return settled.compareAndSet(false, true); }

        /** 供 native 读出该 Promise 的句柄，以返回真正的 JS Promise。 */
        public long getHandle() { return handle; }
    }

    /** 共享函数模板：注入一次，自动重放到父 context 及每个（含未来创建的）子 context。 */
    private static final class SharedFunction {
        final String name;
        final JSCallFunction callback;
        /** 句柄形参掩码（可为 null=全值直通），随模板重放到每个 context。 */
        final boolean[] refMask;
        SharedFunction(String name, JSCallFunction callback) {
            this(name, callback, null);
        }
        SharedFunction(String name, JSCallFunction callback, boolean[] refMask) {
            this.name = name; this.callback = callback; this.refMask = refMask;
        }
    }

    /** 共享模块源码模板：以 IIFE 形式注入的公共 JS 模块，语义同共享函数。 */
    private static final class SharedModule {
        final String source;
        final String fileName;
        SharedModule(String source, String fileName) {
            this.source = source; this.fileName = fileName;
        }
    }

    private long nativeHandle;
    private volatile boolean closed = false;

    /**
     * 异步结果入队后的唤醒回调（L2 条件唤醒）：由 QuickJsEngine 注入。
     * resolvePending/resolvePendingObject 在 worker 线程把结果交到 native 队列后调用，
     * 唤醒正在等待的事件循环线程，替代固定 sleep(1ms) 忙轮询。
     * 仅作信号，不持有引擎锁，避免与 pump 线程死锁。
     */
    private volatile Runnable resolutionNotifier;

    /** 注入 resolution 唤醒器（引擎构造时设置一次）。 */
    public void setResolutionNotifier(Runnable notifier) { this.resolutionNotifier = notifier; }

    /** 主 context（父 realm）句柄，生命周期与 isolate 一致。 */
    private final long mainContext;

    /** 回调 id -> JSCallFunction（强引用，生命周期与 isolate 一致）。 */
    private final Map<Integer, JSCallFunction> callbacks = new ConcurrentHashMap<>();

    /** 具名注入函数 -> 回调 id（用于类/注解注入的幂等覆盖与解绑）。 */
    private final Map<String, Integer> functionIds = new ConcurrentHashMap<>();

    /**
     * 每个 context 内「具名函数 -> 回调 id」的精确映射（方向2/铁律：杜绝 Java 业务层泄露）。
     * native 的 registerCallbackNamed 会在【同一 context 内】按名覆盖并解绑旧弱引用；
     * 这里同步移除旧 id 的 Java 强引用，避免同名重注入时 callbacks/contextCallbackIds
     * 无限累加（多源长驻场景下真实存在）。key 含 context，支持共享函数重放到多个子 context。
     */
    private final Map<Long, Map<String, Integer>> contextFunctionIds = new ConcurrentHashMap<>();

    /** context 句柄 -> 该 context 上注册的回调 id 集合（销毁子 context 时精准清理，杜绝强引用泄露）。 */
    private final Map<Long, List<Integer>> contextCallbackIds = new ConcurrentHashMap<>();

    /** 当前存活的子 context 句柄集合（用于共享注入重放）。 */
    private final Set<Long> subContexts = ConcurrentHashMap.newKeySet();

    /** 共享注入模板（父 context 注入，子 context 自动继承）。 */
    private final List<SharedFunction> sharedFunctions = new CopyOnWriteArrayList<>();
    private final List<SharedModule> sharedModules = new CopyOnWriteArrayList<>();

    /** 当前 JS 回调所处的 context 句柄（每线程独立；供共享回调内创建 Promise/互调）。 */
    private final ThreadLocal<Long> currentContextHandle = new ThreadLocal<>();

    /** ES 模块加载器（runtime 级，父/子 context 共享；native 通过弱引用回调本对象）。 */
    private volatile ModuleLoader moduleLoader;

    /** 是否在错误信息中附带 JS 堆栈（对齐同步框架 setEnableStackTrace）。 */
    private volatile boolean enableStackTrace = true;

    public QuickJSIsolate() {
        nativeHandle = nativeCreate();
        if (nativeHandle == 0) {
            throw new QuickJSException("Failed to create QuickJS isolate");
        }
        mainContext = nativeGetMainContext(nativeHandle);
        if (mainContext == 0) {
            nativeDestroy(nativeHandle);
            nativeHandle = 0;
            throw new QuickJSException("Failed to obtain main context");
        }
    }

    /* ---------- 生命周期 ---------- */

    /** 返回主 context（父 realm）句柄；可用于父上下文求值/注入。 */
    public long getMainContext() {
        checkOpen();
        return mainContext;
    }

    /** 在同一 runtime 创建子 realm，返回 context 句柄。
     *  创建后自动重放所有已安装的共享函数与共享模块。 */
    public long createSubContext() {
        checkOpen();
        long ctx = nativeCreateSubContext(nativeHandle);
        if (ctx == 0) throw new QuickJSException("Failed to create sub context");
        subContexts.add(ctx);
        replaySharedInto(ctx); /* 子 context 继承父 context 的共享注入 */
        return ctx;
    }

    /** 单独销毁子 context（幂等；主 context 不可单独销毁）。
     *  同步清理 Java 侧该 context 的回调强引用，杜绝泄露。 */
    public void destroySubContext(long contextHandle) {
        if (contextHandle == mainContext) return; /* 主 context 不可单独销毁 */
        long h = nativeHandle;
        if (h != 0) nativeDestroySubContext(h, contextHandle);
        subContexts.remove(contextHandle);
        List<Integer> ids = contextCallbackIds.remove(contextHandle);
        if (ids != null) {
            for (Integer id : ids) callbacks.remove(id);
        }
        contextFunctionIds.remove(contextHandle); /* 同步清理该 context 的具名映射 */
    }

    /**
     * 关闭 isolate：幂等。先中断运行中的 JS，解绑所有回调，
     * 再释放 native runtime。关闭后所有操作抛出 QuickJSException。
     */
    @Override
    public void close() {
        if (closed) return;
        synchronized (this) {
            if (closed) return;
            closed = true; /* 先置位，阻止重入 */
            long h = nativeHandle;
            nativeHandle = 0;
            if (h != 0) {
                try {
                    nativeRequestInterrupt(h); /* 先中断，避免 native 析构卡在长循环 */
                } catch (Throwable ignored) {
                    /* 中断失败不阻止销毁 */
                }
                /* 解绑所有回调（释放 native 弱引用） */
                for (Integer id : callbacks.keySet()) {
                    try { nativeUnregisterCallback(h, id); } catch (Throwable ignored) {}
                }
                callbacks.clear();
                functionIds.clear();
                contextFunctionIds.clear();
                contextCallbackIds.clear();
                subContexts.clear();
                sharedFunctions.clear();
                sharedModules.clear();
                nativeDestroy(h);
            }
        }
    }

    /* ---------- 异步求值 / 事件循环 ---------- */

    /**
     * 异步求值：立即返回，不等待 Promise settle。
     * 脚本可通过 registerCallback 注册的宿主函数挂起，随后由 pumpEventLoop 驱动。
     *
     * @throws QuickJSException 脚本语法/运行时错误，含 message + stack
     * @throws QuickJSInterruptedException 超时或中断
     */
    public void evaluateAsync(long contextHandle, String script) {
        evaluateAsync(contextHandle, script, "unknown.js");
    }

    public void evaluateAsync(long contextHandle, String script, String fileName) {
        checkOpen();
        if (script == null) throw new NullPointerException("script");
        nativeEvaluateAsync(nativeHandle, contextHandle, script,
                fileName == null ? "unknown.js" : fileName);
    }

    /* ---------- 数据直通 / 互调传参（同步求值） ---------- */

    /** 求值脚本并返回最后一条语句的值（数据直通：JS 对象→Map、数组→Object[]、字节→byte[]）。 */
    public Object evaluate(long contextHandle, String script) {
        return evaluate(contextHandle, script, "unknown.js");
    }

    public Object evaluate(long contextHandle, String script, String fileName) {
        checkOpen();
        if (script == null) throw new NullPointerException("script");
        return nativeEvaluateValue(nativeHandle, contextHandle, script,
                fileName == null ? "unknown.js" : fileName);
    }

    /** 调用 JS 全局函数，参数逐项直传（Java Map/List/byte[] → JS 对象/数组/字节），返回值直传回 Java。 */
    public Object callFunction(long contextHandle, String funcName, Object... args) {
        checkOpen();
        if (funcName == null) throw new NullPointerException("funcName");
        return nativeCallFunction(nativeHandle, contextHandle, funcName, args);
    }

    /** 读取 JS 全局属性（数据直通）。 */
    public Object getProperty(long contextHandle, String name) {
        checkOpen();
        if (name == null) throw new NullPointerException("name");
        return nativeGetProperty(nativeHandle, contextHandle, name);
    }

    /** 写入 JS 全局属性（支持复合类型直传）。 */
    public void setProperty(long contextHandle, String name, Object value) {
        checkOpen();
        if (name == null) throw new NullPointerException("name");
        nativeSetProperty(nativeHandle, contextHandle, name, value);
    }

    /* ---------- 编译 / 字节码（对齐同步框架） ---------- */

    /** 把脚本编译为字节码（仅编译不执行）。fileName 以 .json/.json5 结尾时按 JSON 编译。 */
    public byte[] compile(long contextHandle, String script, String fileName) {
        checkOpen();
        if (script == null) throw new NullPointerException("script");
        return nativeCompile(nativeHandle, contextHandle, script,
                fileName == null ? "unknown.js" : fileName, false);
    }

    /** 把 ES 模块编译为字节码（供 bytecode 模式 ModuleLoader 使用）。 */
    public byte[] compileModule(long contextHandle, String script, String fileName) {
        checkOpen();
        if (script == null) throw new NullPointerException("script");
        return nativeCompile(nativeHandle, contextHandle, script,
                fileName == null ? "unknown.js" : fileName, true);
    }

    /** 执行预编译字节码并返回结果（数据直通）。字节码可跨 context 执行。 */
    public Object execute(long contextHandle, byte[] bytecode) {
        checkOpen();
        if (bytecode == null) throw new NullPointerException("bytecode");
        return nativeExecute(nativeHandle, contextHandle, bytecode);
    }

    /** 以 ES 模块方式求值（会触发 ModuleLoader 回调）。 */
    public Object evaluateModule(long contextHandle, String script, String moduleName) {
        checkOpen();
        if (script == null) throw new NullPointerException("script");
        return nativeEvaluateModule(nativeHandle, contextHandle, script,
                moduleName == null ? "unknown.js" : moduleName);
    }

    /**
     * 事件循环单步。
     *
     * @return 本次执行的 job 数；0 表示队列已空
     * @throws QuickJSException job 执行出错或未处理的 Promise 拒绝
     * @throws QuickJSInterruptedException 超时或中断
     */
    public int pumpEventLoop(long contextHandle) {
        return pumpEventLoop(contextHandle, 64);
    }

    public int pumpEventLoop(long contextHandle, int maxJobs) {
        checkOpen();
        boolean[] hadError = new boolean[1];
        int done = nativePumpJobs(nativeHandle, contextHandle, maxJobs, hadError);
        /* 错误已由 native 抛为 Java 异常；hadError 仅作双重保险 */
        if (done < 0 || hadError[0]) {
            throw new QuickJSException("Pending job failed in event loop");
        }
        return done;
    }

    /**
     * 驱动事件循环直到队列空或达到 maxTicks（防止无限循环）。
     *
     * <p>方向4「紧密高效」：整段循环在<b>单次 JNI 调用</b>内完成，避免逐 tick
     * 往返 JNI 与反复分配 boolean[1]。语义与逐 tick 调用 {@link #pumpEventLoop} 完全一致：
     * 队列空提前退出，错误经 QuickJSException 回传。
     */
    public int pumpUntilIdle(long contextHandle, int maxTicks) {
        checkOpen();
        return nativePumpUntilIdle(nativeHandle, contextHandle, maxTicks, 64);
    }

    /**
     * deadline 驱动的批量泵送：单次 JNI 调用内以 {@code budgetMs}（相对毫秒）约束整个
     * 泵送循环。某个 job 内含死循环时，C 层 interrupt handler 会在预算耗尽处中断 JS，
     * 本次调用不再无限挂起。
     *
     * <p>返回的 status 数组：{@code status[0]=true} 表示因预算耗尽/外部中断提前退出
     * （非 JS 错误，调用方应判定事务超时）；真正的 JS 错误仍抛 {@link QuickJSException}。
     *
     * @return 本次执行的 job 数
     */
    public int pumpUntilIdleBudget(long contextHandle, int maxTicks, long budgetMs, boolean[] status) {
        checkOpen();
        if (status == null || status.length < 1) throw new IllegalArgumentException("status must be boolean[1]");
        return nativePumpUntilIdleBudget(nativeHandle, contextHandle, maxTicks, 64,
                Math.max(1L, budgetMs), status);
    }

    /* ---------- 错误捕捉 / 中断 ---------- */

    /** 设置超时（毫秒，<=0 禁用）。在下一次求值/泵 job 时生效。 */
    public void setEvaluationTimeout(long timeoutMs) {
        checkOpen();
        nativeSetEvaluationTimeout(nativeHandle, timeoutMs);
    }

    /** 请求中断当前执行（跨线程安全，仅置标志位）。 */
    public void requestInterrupt() {
        long h = nativeHandle;
        if (h != 0) nativeRequestInterrupt(h);
    }

    /* ---------- ES 模块加载（runtime 级，注册一次，全 context 共享） ---------- */

    /**
     * 设置 ES 模块加载器。回调挂在 <b>JSRuntime</b> 上，整个 isolate 只需注册一次：
     * 父 context 及所有子 context 的 {@code import} 都会走同一个 loader。
     * 每个 context 首次加载某模块时分别触发回调、各自编译独立的 JSModuleDef，
     * 因此行为共享而 realm 状态隔离。
     *
     * <p>重复设置会覆盖旧 loader（旧弱引用由 native 安全替换）。
     */
    public void setModuleLoader(ModuleLoader moduleLoader) {
        checkOpen();
        if (moduleLoader == null) throw new NullPointerException("moduleLoader");
        this.moduleLoader = moduleLoader;
        nativeSetModuleLoader(nativeHandle, moduleLoader);
    }

    /** 供 native 回调取用当前 loader（JNI 入口，请勿主动调用）。 */
    private ModuleLoader getModuleLoader() {
        return moduleLoader;
    }

    /* ---------- 运行时操作（runtime 级，一次配置全 context 生效） ---------- */

    /** 设置内存上限（字节，<=0 使用引擎默认）。runtime 级，影响所有 context。 */
    public void setMemoryLimit(long bytes) {
        checkOpen();
        nativeSetMemoryLimit(nativeHandle, bytes);
    }

    /** 设置 JS 栈大小上限（字节，<=0 使用引擎默认）。runtime 级。 */
    public void setMaxStackSize(int bytes) {
        checkOpen();
        nativeSetMaxStackSize(nativeHandle, bytes);
    }

    /** 触发一次 GC（runtime 级，回收所有 context 的不可达对象）。 */
    public void runGC() {
        checkOpen();
        nativeRunGC(nativeHandle);
    }

    /** 返回当前 runtime 已用内存字节数（runtime 级，所有 context 合计）。 */
    public long getMemoryUsedSize() {
        checkOpen();
        return nativeGetMemoryUsedSize(nativeHandle);
    }

    /** 打印内存使用报告到 stdout（fileName 为 null 时）或指定文件。 */
    public void dumpMemoryUsage(String fileName) {
        checkOpen();
        nativeDumpMemoryUsage(nativeHandle, fileName);
    }

    /** 是否在异常信息中附带 JS 堆栈，默认 true（对齐同步框架）。 */
    public void setEnableStackTrace(boolean enable) {
        this.enableStackTrace = enable;
        long h = nativeHandle;
        if (h != 0) nativeSetEnableStackTrace(h, enable);
    }

    /** 在指定 context 主动抛出一条 JS 错误（对齐同步框架 throwJSException）。 */
    public void throwJSException(long contextHandle, String error) {
        evaluate(contextHandle, "throw " + quote(error) + ";", "throw.js");
    }

    private static String quote(String s) {
        if (s == null) s = "";
        StringBuilder b = new StringBuilder(s.length() + 2).append('"');
        for (int i = 0; i < s.length(); i++) {
            char c = s.charAt(i);
            switch (c) {
                case '"': b.append("\\\""); break;
                case '\\': b.append("\\\\"); break;
                case '\n': b.append("\\n"); break;
                case '\r': b.append("\\r"); break;
                case '\t': b.append("\\t"); break;
                default: b.append(c);
            }
        }
        return b.append('"').toString();
    }

    /* ---------- Java 深度交互 ---------- */

    /**
     * 注册 Java 回调到指定 context 的 global（函数名 hostCallback_&lt;id&gt;）。
     * JS 中可直接调用该函数，参数为基础类型（number/string/boolean）；
     * 回调返回值支持基础类型，或返回 {@link PendingPromise} 实现异步完成。
     *
     * @return 注册 id（>0）
     */
    public int registerCallback(long contextHandle, JSCallFunction callback) {
        checkOpen();
        if (callback == null) throw new NullPointerException("callback");
        int id = nativeRegisterCallback(nativeHandle, contextHandle, callback);
        if (id <= 0) throw new QuickJSException("Failed to register Java callback");
        callbacks.put(id, callback); /* 强引用，防止被 GC */
        contextCallbackIds.computeIfAbsent(contextHandle, k -> new ArrayList<>()).add(id);
        return id;
    }

    /** 解绑 Java 回调（幂等）。 */
    public void unregisterCallback(int callbackId) {
        long h = nativeHandle;
        if (h != 0) nativeUnregisterCallback(h, callbackId);
        callbacks.remove(callbackId);
        for (List<Integer> ids : contextCallbackIds.values()) ids.remove(Integer.valueOf(callbackId));
        for (Map<String, Integer> perCtx : contextFunctionIds.values()) {
            perCtx.values().removeIf(id -> id == callbackId);
        }
    }

    /* ---------- 父上下文共享注入 ---------- */

    /**
     * 在父 context 安装一个共享函数，并自动重放到所有子 context（含未来创建的）。
     *
     * <p>由于 QuickJS 的 JSValue 无法跨 context 传递，共享通过"模板 + 重放"实现：
     * 每个 context 拥有独立的宿主函数实例，但都指向同一个 Java callback，
     * 既共享了行为，又保持了 realm 隔离，杜绝跨 context 悬空指针。
     *
     * <p>同名重复安装会覆盖（父 context 的旧函数由 native 安全解绑；子 context
     * 下一次创建/重建时使用最新 callback）。
     *
     * @return 当前共享函数数量
     */
    public int installSharedFunction(String name, JSCallFunction callback) {
        return installSharedFunction(name, callback, null);
    }

    /**
     * 共享函数注入（句柄形参版）：refMask[i]=true 的形参以 JSRef 句柄传入 Java 回调。
     * 掩码随模板重放到父 context 与所有现存/未来子 context，回调返回后句柄自动释放。
     */
    public int installSharedFunction(String name, JSCallFunction callback, boolean[] refMask) {
        checkOpen();
        if (name == null || name.isEmpty()) throw new IllegalArgumentException("name");
        if (callback == null) throw new NullPointerException("callback");
        /* 覆盖同名模板项 */
        for (int i = 0; i < sharedFunctions.size(); i++) {
            if (sharedFunctions.get(i).name.equals(name)) { sharedFunctions.remove(i); break; }
        }
        sharedFunctions.add(new SharedFunction(name, callback, refMask));
        /* 重放到父 context 与所有现存子 context */
        registerFunction(mainContext, name, callback, refMask);
        for (long ctx : subContexts) registerFunction(ctx, name, callback, refMask);
        return sharedFunctions.size();
    }

    /**
     * 在父 context 安装一个共享模块源码（应以 IIFE 形式把能力挂到 globalThis），
     * 并自动重放到所有子 context（含未来创建的）。
     *
     * @return 当前共享模块数量
     */
    public int installSharedModule(String source, String fileName) {
        checkOpen();
        if (source == null) throw new NullPointerException("source");
        String name = fileName == null ? "shared-module.js" : fileName;
        /* 幂等：相同文件名+源码视为同一模板，避免多源场景下重复累加与重复执行
           （SpiderRuntime.create 每源都会调用，必须去重）。 */
        for (SharedModule m : sharedModules) {
            if (m.fileName.equals(name) && m.source.equals(source)) return sharedModules.size();
        }
        sharedModules.add(new SharedModule(source, name));
        evaluate(mainContext, source, name);
        for (long ctx : subContexts) evaluate(ctx, source, name);
        return sharedModules.size();
    }

    /** 卸载共享函数：解绑所有 context 上的同名函数并移除模板。 */
    public void uninstallSharedFunction(String name) {
        checkOpen();
        for (int i = sharedFunctions.size() - 1; i >= 0; i--) {
            if (sharedFunctions.get(i).name.equals(name)) sharedFunctions.remove(i);
        }
        Integer id = functionIds.remove(name);
        if (id != null) unregisterCallback(id);
    }

    /** 把当前所有共享函数与模块重放到指定 context（新建子 context 时调用）。 */
    private void replaySharedInto(long ctx) {
        for (SharedFunction f : sharedFunctions) {
            try { registerFunction(ctx, f.name, f.callback, f.refMask); }
            catch (Throwable t) { throw new QuickJSException("replay shared function '" + f.name + "' failed: " + t); }
        }
        for (SharedModule m : sharedModules) {
            evaluate(ctx, m.source, m.fileName);
        }
    }

    /* ---------- 函数注入 / 类注入 / 注解注入 ---------- */

    /**
     * 函数注入：把 Java 回调绑定为 JS global 上指定名称的函数。
     * 同名重复注入会覆盖旧函数（旧弱引用安全解绑）。
     */
    public int registerFunction(long contextHandle, String name, JSCallFunction callback) {
        return registerFunction(contextHandle, name, callback, null);
    }

    /**
     * 函数注入（句柄形参版）：refMask[i]=true 的形参以 JSRef 句柄传入。
     * 掩码为 null 或全 false 时退化为普通值直通注册。
     */
    public int registerFunction(long contextHandle, String name, JSCallFunction callback, boolean[] refMask) {
        checkOpen();
        if (name == null || name.isEmpty()) throw new IllegalArgumentException("name");
        if (callback == null) throw new NullPointerException("callback");
        boolean anyRef = refMask != null;
        if (anyRef) {
            anyRef = false;
            for (boolean b : refMask) if (b) { anyRef = true; break; }
        }
        int id = anyRef
            ? nativeRegisterFunctionMasked(nativeHandle, contextHandle, name, callback, refMask)
            : nativeRegisterFunction(nativeHandle, contextHandle, name, callback);
        if (id <= 0) throw new QuickJSException("Failed to register function: " + name);
        /* 同名覆盖：native 已解绑该 context 内旧弱引用，这里同步清除旧 id 的强引用，
           杜绝 Java 层 callbacks/contextCallbackIds 因重复注入而泄露。 */
        Map<String, Integer> perCtx = contextFunctionIds.computeIfAbsent(contextHandle, k -> new ConcurrentHashMap<>());
        Integer old = perCtx.put(name, id);
        if (old != null && old != id) {
            callbacks.remove(old);
            List<Integer> ids = contextCallbackIds.get(contextHandle);
            if (ids != null) ids.remove(Integer.valueOf(old));
        }
        callbacks.put(id, callback); /* 强引用，生命周期与 isolate 一致 */
        contextCallbackIds.computeIfAbsent(contextHandle, k -> new ArrayList<>()).add(id);
        functionIds.put(name, id);
        return id;
    }

    /**
     * 类注入（注解驱动）：扫描 receiver 的 public 方法，按 {@link Function} /
     * {@link JSMethod} 注入为 JS 全局函数；{@link ContextSetter} 方法在注入前
     * 被调用，用于把 QuickJSIsolate / context 句柄注入业务对象（深度交互）。
     *
     * <p>注入名规则：{@code @JSMethod(signature="f(String,int)")} 用签名中的方法名并按类型
     * 签名精确消歧同名重载；否则 {@code @Function(name="x")} 用 x；空名用 Java 方法名。
     * 同名多个重载会合并为一个 JS 函数，由重载分发器按实参类型选最佳匹配；无签名的
     * 单方法与原有行为完全一致（向后兼容）。返回值/参数走完整数据直通。
     *
     * @return 注入的函数数量（重载组计为一个）
     */
    public int bind(long contextHandle, Object receiver) {
        checkOpen();
        if (receiver == null) throw new NullPointerException("receiver");
        Class<?> cls = receiver.getClass();
        Method[] methods;
        try {
            methods = cls.getMethods();
        } catch (SecurityException e) {
            throw new QuickJSException("Cannot inspect class: " + e.getMessage());
        }

        /* @ContextSetter：注入宿主句柄，供业务代码反向调用 JS */
        for (Method m : methods) {
            if (m.isAnnotationPresent(ContextSetter.class)) {
                invokeSetter(m, receiver, contextHandle);
            }
        }

        /* 计算每个方法的注入名与显式 signature，按注入名分组以支持同名重载消歧。 */
        java.util.Map<String, java.util.List<OverloadDispatcher.Candidate>> groups =
                new java.util.LinkedHashMap<>();
        for (Method m : methods) {
            Function fn = m.getAnnotation(Function.class);
            JSMethod jm = m.getAnnotation(JSMethod.class);
            if (fn == null && jm == null) continue;
            OverloadDispatcher.Sig sig = jm == null ? null : OverloadDispatcher.parse(jm.signature());
            String jsName = jsNameOf(fn, jm, m);
            if (sig == null) {
                /* 无显式签名：记录为单方法候选（宽松匹配），同名出现多个即启用重载分发。 */
                groups.computeIfAbsent(jsName, k -> new java.util.ArrayList<>())
                      .add(new OverloadDispatcher.Candidate(m, m.getParameterTypes(), false));
            } else {
                /* 显式签名：按 token 解析声明形参，标记 explicit 优先。 */
                Class<?>[] formals = new Class<?>[sig.types.length];
                for (int i = 0; i < sig.types.length; i++) formals[i] = OverloadDispatcher.typeOf(sig.types[i]);
                groups.computeIfAbsent(jsName, k -> new java.util.ArrayList<>())
                      .add(new OverloadDispatcher.Candidate(m, formals, true));
            }
        }

        final AtomicInteger bound = new AtomicInteger();
        for (java.util.Map.Entry<String, java.util.List<OverloadDispatcher.Candidate>> e : groups.entrySet()) {
            final String jsName = e.getKey();
            final java.util.List<OverloadDispatcher.Candidate> cands = e.getValue();
            bound.incrementAndGet();
            if (cands.size() == 1 && !cands.get(0).explicit) {
                /* 无签名单方法：走原有简单路径，行为完全不变（向后兼容）。 */
                final Method m = cands.get(0).method;
                registerFunction(contextHandle, jsName, args -> invokeMethod(receiver, m, args));
            } else {
                /* 重载组 / 显式签名：注册单一分发器，按实参选最佳重载。 */
                registerFunction(contextHandle, jsName, args -> {
                    Method chosen = OverloadDispatcher.resolve(cands, args);
                    if (chosen == null) {
                        throw new QuickJSException("No overload of " + jsName + " matches args: "
                                + java.util.Arrays.toString(args));
                    }
                    return invokeMethod(receiver, chosen, args);
                });
            }
        }
        return bound.get();
    }

    /** 统一计算注解方法的 JS 注入名：signature 名 > @Function.name > Java 方法名。 */
    private static String jsNameOf(Function fn, JSMethod jm, Method m) {
        OverloadDispatcher.Sig sig = jm == null ? null : OverloadDispatcher.parse(jm.signature());
        if (sig != null && !sig.name.isEmpty()) return sig.name;
        if (fn != null && !fn.name().isEmpty()) return fn.name();
        return m.getName();
    }

    /** 反射调用单个方法并统一异常转译（QuickJSException 原样透传，其余包装）。 */
    private static Object invokeMethod(Object receiver, Method m, Object[] args) {
        try {
            return m.invoke(receiver, adaptArgs(m.getParameterTypes(), args));
        } catch (IllegalAccessException e) {
            throw new QuickJSException("Access denied: " + m.getName() + " - " + e.getMessage());
        } catch (InvocationTargetException e) {
            Throwable cause = e.getCause();
            if (cause instanceof QuickJSException) throw (QuickJSException) cause;
            if (cause instanceof RuntimeException) throw (RuntimeException) cause;
            throw new QuickJSException(m.getName() + " threw: " + cause);
        }
    }

    /** 取消类注入：解绑该 receiver 注入的所有具名函数。 */
    public void unbind(long contextHandle, Object receiver) {
        checkOpen();
        for (Method m : receiver.getClass().getMethods()) {
            Function fn = m.getAnnotation(Function.class);
            JSMethod jm = m.getAnnotation(JSMethod.class);
            if (fn == null && jm == null) continue;
            String jsName = jsNameOf(fn, jm, m);
            Integer id = functionIds.remove(jsName);
            if (id != null) unregisterCallback(id);
        }
    }

    private void invokeSetter(Method m, Object receiver, long contextHandle) {
        Class<?>[] pt = m.getParameterTypes();
        Object[] argv;
        try {
            if (pt.length == 0) {
                argv = new Object[0];
            } else if (pt.length == 1 && pt[0] == long.class) {
                argv = new Object[]{contextHandle};
            } else if (pt.length == 1 && pt[0] == QuickJSIsolate.class) {
                argv = new Object[]{this};
            } else if (pt.length == 2 && pt[0] == QuickJSIsolate.class && pt[1] == long.class) {
                argv = new Object[]{this, contextHandle};
            } else {
                throw new QuickJSException("Unsupported @ContextSetter signature: " + m);
            }
            m.invoke(receiver, argv);
        } catch (IllegalAccessException e) {
            throw new QuickJSException("ContextSetter access denied: " + e.getMessage());
        } catch (InvocationTargetException e) {
            Throwable c = e.getCause();
            if (c instanceof RuntimeException) throw (RuntimeException) c;
            throw new QuickJSException("ContextSetter threw: " + c);
        }
    }

    /** 按形参类型把 JS→Java 直传得到的 Object[] 适配为反射调用参数（包可见，供重载分发/类桥复用）。 */
    static Object[] adaptArgs(Class<?>[] formals, Object[] actual) {
        if (formals.length == 0) return new Object[0];
        Object[] out = new Object[formals.length];
        for (int i = 0; i < formals.length; i++) {
            Object v = i < actual.length ? actual[i] : null;
            Class<?> t = formals[i];
            if (v == null) {
                out[i] = t.isPrimitive() ? primitiveDefault(t) : null;
            } else if (t.isInstance(v)) {
                out[i] = v;
            } else if (t.isArray() && v instanceof Object[]) {
                out[i] = adaptArray(t.getComponentType(), (Object[]) v);
            } else if (v instanceof byte[] && t == byte[].class) {
                out[i] = v;
            } else if (v instanceof Number) {
                /* 精准数值适配（方向3）：long/float 走原始值，不用 double 中转丢精度。 */
                Number num = (Number) v;
                if (t == int.class || t == Integer.class) out[i] = num.intValue();
                else if (t == long.class || t == Long.class) out[i] = num.longValue();
                else if (t == float.class || t == Float.class) out[i] = num.floatValue();
                else if (t == double.class || t == Double.class) out[i] = num.doubleValue();
                else if (t == short.class || t == Short.class) out[i] = num.shortValue();
                else if (t == byte.class || t == Byte.class) out[i] = num.byteValue();
                else if (t == char.class || t == Character.class) out[i] = (char) num.intValue();
                else out[i] = v;
            } else if (v instanceof Character) {
                out[i] = v;
            } else if (v instanceof CharSequence && (t == char.class || t == Character.class)) {
                /* JS 单字符字符串 -> Java char/Character（深度绑定常见场景）。 */
                CharSequence cs = (CharSequence) v;
                out[i] = cs.length() > 0 ? Character.valueOf(cs.charAt(0)) : primitiveDefault(t);
            } else if (v instanceof Boolean && (t == boolean.class || t == Boolean.class)) {
                out[i] = v;
            } else {
                out[i] = v;
            }
        }
        return out;
    }

    /** 把 Object[] 转为指定原始/引用类型的数组。 */
    private static Object adaptArray(Class<?> comp, Object[] src) {
        int n = src.length;
        if (comp == int.class) { int[] a = new int[n]; for (int i=0;i<n;i++) a[i] = src[i]==null?0:((Number)src[i]).intValue(); return a; }
        if (comp == long.class) { long[] a = new long[n]; for (int i=0;i<n;i++) a[i] = src[i]==null?0L:((Number)src[i]).longValue(); return a; }
        if (comp == double.class) { double[] a = new double[n]; for (int i=0;i<n;i++) a[i] = src[i]==null?0d:((Number)src[i]).doubleValue(); return a; }
        if (comp == float.class) { float[] a = new float[n]; for (int i=0;i<n;i++) a[i] = src[i]==null?0f:((Number)src[i]).floatValue(); return a; }
        if (comp == short.class) { short[] a = new short[n]; for (int i=0;i<n;i++) a[i] = src[i]==null?0:((Number)src[i]).shortValue(); return a; }
        if (comp == byte.class) { byte[] a = new byte[n]; for (int i=0;i<n;i++) a[i] = src[i]==null?0:((Number)src[i]).byteValue(); return a; }
        if (comp == boolean.class) { boolean[] a = new boolean[n]; for (int i=0;i<n;i++) a[i] = src[i]==null?false:(Boolean)src[i]; return a; }
        Object[] a = (Object[]) java.lang.reflect.Array.newInstance(comp, n);
        System.arraycopy(src, 0, a, 0, n);
        return a;
    }

    private static Object primitiveDefault(Class<?> t) {
        if (t == int.class) return 0;
        if (t == long.class) return 0L;
        if (t == float.class) return 0f;
        if (t == double.class) return 0d;
        if (t == boolean.class) return false;
        if (t == byte.class) return (byte) 0;
        if (t == short.class) return (short) 0;
        if (t == char.class) return (char) 0;
        return null;
    }

    /**
     * 由 native 回调：分发 JS 调用到 Java callback。
     * 本方法为 JNI 入口，请勿主动调用。
     *
     * @param contextHandle 当前 JS 调用所处的 context，存入 ThreadLocal 供回调内 createPromise()/互调使用
     */
    public Object dispatchCallback(int callbackId, long contextHandle, Object[] args) {
        return dispatchCallback(callbackId, contextHandle, args, null);
    }

    /**
     * 由 native 回调：带 JSRef 句柄形参的分发入口。
     *
     * <p>refHandles 与 args 一一对应：非 0 位置是 native 为复杂 JSValue retain 的句柄，
     * 这里包装成对应 JSRef 子类替换进参数数组再交给业务回调；回调结束（含异常）后
     * 统一 close 全部句柄，native 侧也会幂等释放，双保险杜绝泄露。
     * 句柄归属 native 传入的 contextHandle，禁止跨 context。
     */
    public Object dispatchCallback(int callbackId, long contextHandle, Object[] args, long[] refHandles) {
        JSCallFunction fn = callbacks.get(callbackId);
        if (fn == null) throw new QuickJSException("Java callback not registered: " + callbackId);
        Long prev = currentContextHandle.get();
        currentContextHandle.set(contextHandle);
        Object[] effective = args;
        java.util.List<JSRef> wrapped = null;
        try {
            if (refHandles != null) {
                int n = Math.min(refHandles.length, args.length);
                for (int i = 0; i < n; i++) {
                    long h = refHandles[i];
                    if (h == 0) continue;
                    JSRef ref = wrapRef(contextHandle, h);
                    if (wrapped == null) wrapped = new ArrayList<>();
                    wrapped.add(ref);
                    effective[i] = ref;
                }
            }
            Object ret = fn.call(effective);
            if (ret instanceof PendingPromise) return ret; /* native 识别为异步 */
            return normalizeReturn(ret);
        } catch (QuickJSException e) {
            throw e;
        } catch (Throwable t) {
            /* 不吞异常：包装为 QuickJSException，由 native 转回 JS */
            throw new QuickJSException("Java callback threw: " + t);
        } finally {
            if (wrapped != null) {
                for (JSRef r : wrapped) {
                    try { r.close(); } catch (Throwable ignored) {}
                }
            }
            if (prev == null) currentContextHandle.remove();
            else currentContextHandle.set(prev);
        }
    }

    /** 当前 JS 回调所处的 context 句柄；仅在 callback 执行线程内有效，否则返回主 context。 */
    public long currentContext() {
        Long h = currentContextHandle.get();
        return h != null ? h : mainContext;
    }

    /* ============================================================================
     * 句柄式 JS 对象 API（方向3：JS 对象与 Java 类深度绑定的另一条路径）
     *
     * 数据直通模型（evaluate/getProperty）每次把 JS 值拷成 Java 值，无法「持有同一个
     * JS 对象反复读写」。句柄模型让 Java 长期持有一个 JSValue 引用（JSRef 子类），
     * 对同一对象做 get/set/call。native 用 JS_DupValue 持有、close() 时 JS_FreeValue。
     * 铁律：JSRef 必须 close（try-with-resources），否则引用表长驻；isolate close 会
     *       兜底清空全部句柄。JSValue 禁止跨 context，句柄归属创建时的 context。
     * ==========================================================================*/

    /** 在指定 context 求值并把结果包装为 JSRef 句柄（自动按类型分派子类）。 */
    public JSRef evaluateRef(long contextHandle, String script, String fileName) {
        checkOpen();
        if (script == null) throw new NullPointerException("script");
        long h = nativeRefEval(nativeHandle, contextHandle, script,
                fileName == null ? "unknown.js" : fileName);
        if (h == 0) throw new QuickJSException("Failed to evaluate to JS ref");
        return wrapRef(contextHandle, h);
    }

    /** 求值并把结果包装为 JSRef 句柄（使用主 context）。 */
    public JSRef evaluateRef(String script) {
        return evaluateRef(getMainContext(), script, "unknown.js");
    }

    /** 把任意 Java 值（Map/List/byte[]/基础类型）包装为 JSRef 句柄。 */
    public JSRef valueRef(long contextHandle, Object value) {
        checkOpen();
        long h = nativeRefFromValue(nativeHandle, contextHandle, value);
        if (h == 0) throw new QuickJSException("Failed to create JS ref from value");
        return wrapRef(contextHandle, h);
    }

    /** 新建空 JSObject 句柄。 */
    public JSObject newObjectRef(long contextHandle) {
        checkOpen();
        long h = nativeRefCreate(nativeHandle, contextHandle, JSRef.TYPE_OBJECT);
        if (h == 0) throw new QuickJSException("Failed to create JSObject ref");
        return new JSObject(this, contextHandle, h);
    }

    /** 新建空 JSArray 句柄。 */
    public JSArray newArrayRef(long contextHandle) {
        checkOpen();
        long h = nativeRefCreate(nativeHandle, contextHandle, JSRef.TYPE_ARRAY);
        if (h == 0) throw new QuickJSException("Failed to create JSArray ref");
        return new JSArray(this, contextHandle, h);
    }

    /** 根据 native 类型码把句柄包装为正确的 JSRef 子类（primitive 也返回 JSRef 基类）。 */
    JSRef wrapRef(long contextHandle, long refHandle) {
        int type = nativeRefTypeOf(nativeHandle, refHandle);
        switch (type) {
            case JSRef.TYPE_OBJECT:  return new JSObject(this, contextHandle, refHandle);
            case JSRef.TYPE_ARRAY:   return new JSArray(this, contextHandle, refHandle);
            case JSRef.TYPE_FUNCTION:return new JSFunction(this, contextHandle, refHandle);
            case JSRef.TYPE_PROMISE: return new JSPromise(this, contextHandle, refHandle);
            default:                 return new JSRef(this, contextHandle, refHandle);
        }
    }

    /* ---- 供 JSRef 子类调用的 package-private 句柄操作（统一 checkOpen + 句柄有效性） ---- */

    long refCreate(long contextHandle, int type) {
        checkOpen();
        return nativeRefCreate(nativeHandle, contextHandle, type);
    }
    /** 复制一份独立句柄（跨回调长期持有用），返回新句柄或 0。 */
    long refDup(long refHandle) {
        checkOpen();
        return nativeRefDup(nativeHandle, refHandle);
    }
    long refEvalValue(long contextHandle, String script, String fileName) {
        checkOpen();
        return nativeRefEval(nativeHandle, contextHandle, script, fileName);
    }
    long refFromValue(long contextHandle, Object value) {
        checkOpen();
        return nativeRefFromValue(nativeHandle, contextHandle, value);
    }
    int refTypeOf(long refHandle) {
        checkOpen();
        return nativeRefTypeOf(nativeHandle, refHandle);
    }
    long refGetProp(long refHandle, String name) {
        checkOpen();
        return nativeRefGetProp(nativeHandle, refHandle, name);
    }
    void refSetProp(long refHandle, String name, Object value) {
        checkOpen();
        nativeRefSetProp(nativeHandle, refHandle, name, value);
    }
    long refGetElem(long refHandle, int index) {
        checkOpen();
        return nativeRefGetElem(nativeHandle, refHandle, index);
    }
    void refSetElem(long refHandle, int index, Object value) {
        checkOpen();
        nativeRefSetElem(nativeHandle, refHandle, index, value);
    }
    int refLength(long refHandle) {
        checkOpen();
        return nativeRefLength(nativeHandle, refHandle);
    }
    int refPromiseState(long refHandle) {
        checkOpen();
        return nativeRefPromiseState(nativeHandle, refHandle);
    }
    long refPromiseResult(long refHandle) {
        checkOpen();
        return nativeRefPromiseResult(nativeHandle, refHandle);
    }
    long refCall(long refHandle, long thisRefHandle, Object[] args) {
        checkOpen();
        return nativeRefCall(nativeHandle, refHandle, thisRefHandle, args);
    }
    Object refToJava(long refHandle) {
        checkOpen();
        return nativeRefToJava(nativeHandle, refHandle);
    }
    boolean refDeleteProp(long refHandle, String name) {
        checkOpen();
        return nativeRefDeleteProp(nativeHandle, refHandle, name);
    }
    void refRelease(long refHandle) {
        long h = nativeHandle;
        if (h == 0) return; /* 已关闭：native 已兜底清空，幂等忽略 */
        nativeRefRelease(h, refHandle);
    }

    /** 在当前 JS 回调所处的 context 创建异步 Promise（共享回调内用此版本，Promise 归属正确的 context）。 */
    public PendingPromise createPromise() {
        return createPromise(currentContext());
    }

    /** 在指定 context 创建一个异步 Promise（供 Java 主动发起异步操作）。 */
    public PendingPromise createPromise(long contextHandle) {
        checkOpen();
        long h = nativeCreatePendingPromise(nativeHandle, contextHandle);
        if (h == 0) throw new QuickJSException("Failed to create pending promise");
        return new PendingPromise(this, h);
    }

    private void resolvePending(long handle, int kind, boolean b, double d, String text) {
        long h = nativeHandle;
        if (h == 0) return; /* 已关闭，静默忽略 */
        nativeResolvePending(h, handle, kind, b, d, text);
        signalResolution();
    }

    private void resolvePendingObject(long handle, Object value) {
        long h = nativeHandle;
        if (h == 0) return; /* 已关闭，静默忽略 */
        nativeResolvePendingObject(h, handle, value);
        signalResolution();
    }

    /** 通知事件循环：有新异步结果已入队，可唤醒泵送线程。 */
    private void signalResolution() {
        Runnable n = resolutionNotifier;
        if (n != null) {
            try { n.run(); } catch (Throwable ignored) { /* 唤醒失败不应影响结果投递 */ }
        }
    }

    /**
     * 把返回值规范化为 native 可转换的类型。
     * native 的 javaObjectToJSValue 支持：String/Number/Boolean/byte[]/Map/Collection/Object[]，
     * 因此这些类型原样透传（数据直通）；其余对象 native 会走 toString 兜底。
     */
    private static Object normalizeReturn(Object ret) {
        return ret; /* 完整直通，由 native javaObjectToJSValue 统一转换 */
    }

    private void checkOpen() {
        if (closed) throw new QuickJSException("QuickJSIsolate has been closed");
    }

    /* ---------- native 方法 ---------- */
    private native long nativeCreate();
    private native long nativeGetMainContext(long isolateHandle);
    private native long nativeCreateSubContext(long isolateHandle);
    private native void nativeDestroySubContext(long isolateHandle, long contextHandle);
    private native int nativePumpJobs(long isolateHandle, long contextHandle, int maxJobs,
                                      boolean[] hadErrorOut);
    private native int nativePumpUntilIdle(long isolateHandle, long contextHandle,
                                           int maxTicks, int maxJobsPerTick);
    /** deadline 驱动的批量泵送：单次 JNI 调用内用相对预算约束整个循环，超时经 timedOut[0] 回传（不抛异常）。 */
    private native int nativePumpUntilIdleBudget(long isolateHandle, long contextHandle,
                                                 int maxTicks, int maxJobsPerTick,
                                                 long budgetMs, boolean[] timedOut);
    private native void nativeEvaluateAsync(long isolateHandle, long contextHandle,
                                            String script, String fileName);
    private native void nativeSetEvaluationTimeout(long isolateHandle, long timeoutMs);
    private native void nativeRequestInterrupt(long isolateHandle);
    /* ES 模块加载 / 运行时操作 / 字节码 */
    private native void nativeSetModuleLoader(long isolateHandle, Object moduleLoader);
    private native void nativeSetMemoryLimit(long isolateHandle, long bytes);
    private native void nativeSetMaxStackSize(long isolateHandle, int bytes);
    private native void nativeRunGC(long isolateHandle);
    private native long nativeGetMemoryUsedSize(long isolateHandle);
    private native void nativeDumpMemoryUsage(long isolateHandle, String fileName);
    private native void nativeSetEnableStackTrace(long isolateHandle, boolean enable);
    private native byte[] nativeCompile(long isolateHandle, long contextHandle, String script,
                                        String fileName, boolean isModule);
    private native Object nativeExecute(long isolateHandle, long contextHandle, byte[] bytecode);
    private native Object nativeEvaluateModule(long isolateHandle, long contextHandle,
                                               String script, String moduleName);
    private native int nativeRegisterCallback(long isolateHandle, long contextHandle,
                                              Object callback);
    private native int nativeRegisterFunction(long isolateHandle, long contextHandle,
                                              String name, Object callback);
    /** 带句柄形参掩码的具名函数注入：refMask[i]=true 表示该形参以 JSRef 句柄传入。 */
    private native int nativeRegisterFunctionMasked(long isolateHandle, long contextHandle,
                                                    String name, Object callback, boolean[] refMask);
    private native void nativeUnregisterCallback(long isolateHandle, int callbackId);
    /* 数据直通 / 互调传参 */
    private native Object nativeEvaluateValue(long isolateHandle, long contextHandle,
                                              String script, String fileName);
    private native Object nativeCallFunction(long isolateHandle, long contextHandle,
                                             String funcName, Object[] args);
    private native Object nativeGetProperty(long isolateHandle, long contextHandle, String name);
    private native void nativeSetProperty(long isolateHandle, long contextHandle,
                                          String name, Object value);
    private native long nativeCreatePendingPromise(long isolateHandle, long contextHandle);
    private native void nativeResolvePending(long isolateHandle, long handle, int kind,
                                             boolean booleanValue, double numberValue,
                                             String textValue);
    private native void nativeResolvePendingObject(long isolateHandle, long handle, Object value);

    /* ---------- 句柄式 JS 对象 API（JSObject/JSArray/JSFunction/JSPromise 后端） ---------- */
    private native long nativeRefCreate(long isolateHandle, long contextHandle, int type);
    private native long nativeRefDup(long isolateHandle, long refHandle);
    private native long nativeRefEval(long isolateHandle, long contextHandle,
                                      String script, String fileName);
    private native long nativeRefFromValue(long isolateHandle, long contextHandle, Object value);
    private native int nativeRefTypeOf(long isolateHandle, long refHandle);
    private native long nativeRefGetProp(long isolateHandle, long refHandle, String name);
    private native void nativeRefSetProp(long isolateHandle, long refHandle,
                                         String name, Object value);
    private native long nativeRefGetElem(long isolateHandle, long refHandle, int index);
    private native void nativeRefSetElem(long isolateHandle, long refHandle,
                                         int index, Object value);
    private native int nativeRefLength(long isolateHandle, long refHandle);
    private native int nativeRefPromiseState(long isolateHandle, long refHandle);
    private native long nativeRefPromiseResult(long isolateHandle, long refHandle);
    private native long nativeRefCall(long isolateHandle, long refHandle,
                                      long thisRefHandle, Object[] args);
    private native Object nativeRefToJava(long isolateHandle, long refHandle);
    private native boolean nativeRefDeleteProp(long isolateHandle, long refHandle, String name);
    private native void nativeRefRelease(long isolateHandle, long refHandle);

    private native void nativeDestroy(long isolateHandle);
}
