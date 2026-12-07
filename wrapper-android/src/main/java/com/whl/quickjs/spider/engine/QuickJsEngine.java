package com.whl.quickjs.spider.engine;

import com.whl.quickjs.spider.loader.SpiderModuleLoader;
import com.whl.quickjs.binding.SharedBindingInstaller;
import com.whl.quickjs.binding.Global;
import com.whl.quickjs.binding.Local;
import com.whl.quickjs.spider.utils.JsErrorReport;
import com.whl.quickjs.wrapper.JSPromise;
import com.whl.quickjs.wrapper.JSRef;
import com.whl.quickjs.wrapper.QuickJSException;
import com.whl.quickjs.wrapper.QuickJSIsolate;

import java.io.Closeable;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.ThreadFactory;
import java.util.concurrent.locks.Condition;
import java.util.concurrent.locks.ReentrantLock;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicLong;
import java.util.function.Supplier;

/**
 * Spider 单运行时引擎（父子上下文模式的宿主）。
 *
 * <p><b>线程模型（用户第 1 点）</b>：单一 {@link QuickJSIsolate}（一个 JSRuntime + 父 context）
 * 在<b>一个单线程池</b>上创建与启动；启动即在父 context 注入宿主函数与公共 http.js；
 * 所有 JS 执行（求值→泵 job→读结果）都提交到该单线程池并持有引擎锁串行化，
 * 杜绝多线程并发调用同一 context 串扰。HTTP 回调仅做 PendingPromise.resolve（跨线程安全）。
 *
 * <p><b>模块加载（用户第 2、4 点）</b>：runtime 级注册一个 {@link SpiderModuleLoader}
 * （模块名归一化 + 懒编译字节码 map 缓存）。各子 context 首次 import 触发编译并入缓存，
 * 后续源复用字节码——第一个源稍慢，无需启动期拓扑预编译、无需大动代码。
 *
 * <p><b>生命周期（铁律）</b>：子 context 可独立创建/销毁互不影响；{@link #close()} 幂等释放 runtime。
 */
public final class QuickJsEngine implements Closeable {
    private final QuickJSIsolate isolate;
    private final long parentCtx;
    private final Object engineLock = new Object();
    private final ExecutorService executor;
    private final SpiderModuleLoader moduleLoader;
    private final AtomicBoolean closed = new AtomicBoolean(false);
    /** 异步事务 token 序列：每次 callAsyncInline 生成唯一 id 写入 __spider_done，杜绝旧事务残留 job 误判。 */
    private static final AtomicLong TRANSACTION_SEQ = new AtomicLong();
    /** 最近一次 JS 错误报告（业务层异常链路的可观测出口；volatile 供跨线程读取）。 */
    private volatile JsErrorReport lastError;
    /**
     * 在途异步事务的 Future。close() 时对未完成的 Future 主动 completeExceptionally，
     * 杜绝「任务被 shutdownNow 丢弃 → 调用方 out.get() 永久阻塞」的悬挂窗口。
     * 用 ConcurrentHashMap.newKeySet() 支持提交线程与 close 线程并发增删。
     */
    private final java.util.Set<CompletableFuture<Object>> pendingFutures =
            ConcurrentHashMap.newKeySet();

    /**
     * L2 条件唤醒：异步结果到达时由 isolate 的 notifier 唤醒等待中的泵送线程。
     * waitGeneration 采用「先记账后 await」模式规避信号丢失：worker 在入队结果后
     * 递增 generation，泵线程 await 前记录当前值，只有 generation 未变化才真正等待，
     * 否则立即返回再 pump 一轮。这样即便 signal 早于 await 到达也不会丢唤醒。
     */
    private final ReentrantLock waitLock = new ReentrantLock();
    private final Condition resolutionCond = waitLock.newCondition();
    private final AtomicLong waitGeneration = new AtomicLong();

    /**
     * L3 多源并发：句柄式异步事务表（token → 事务）。
     * 多个源的 search 调用各自 register 一个 Promise 后立即返回 Future，
     * 由 async 协调线程在单一 JS 线程（持 engineLock）上统一启动、统一 pump、
     * 按各自 Promise 状态收敛到对应 Future——从而让多个源的 await 真正交错并发。
     */
    private final java.util.Map<Long, RefTx> refTxTable = new ConcurrentHashMap<>();
    private static final AtomicLong REF_TOKEN_SEQ = new AtomicLong();
    /** 异步协调线程：统一 pump + 收敛；与 executor 线程经 engineLock 互斥访问 JS。 */
    private Thread asyncLoopThread;
    private final AtomicBoolean loopStarted = new AtomicBoolean(false);
    private final AtomicBoolean loopStopping = new AtomicBoolean(false);

    /** 单个句柄式异步事务（多源并发的最小调度单元）。 */
    private static final class RefTx {
        final long token;
        final long ctx;
        final String objExpr;
        final String method;
        final java.util.function.Supplier<Object[]> argsSupplier;
        final CompletableFuture<Object> future;
        final long deadlineNanos;
        boolean started = false;          // 是否已 evaluate+invoke（仅协调线程在 engineLock 内访问）
        JSPromise promise = null;         // 持有的 Promise JSRef（须在 JS 线程 close）
        boolean promiseClosed = false;

        RefTx(long token, long ctx, String objExpr, String method,
              java.util.function.Supplier<Object[]> argsSupplier,
              CompletableFuture<Object> future, long deadlineNanos) {
            this.token = token; this.ctx = ctx; this.objExpr = objExpr; this.method = method;
            this.argsSupplier = argsSupplier; this.future = future; this.deadlineNanos = deadlineNanos;
        }
    }

    /**
     * JS 栈上限：把无限递归/深度嵌套从 native C 栈溢出（SIGSEGV，Java 无法捕获、崩溃引擎/App）
     * 转为可捕获的 JS {@code InternalError: stack overflow}。
     * 512KB 对真实 cat/drpy 源足够，同时远小于线程栈，确保先触发 JS 保护。
     * 可用 -Dqjs.stack.bytes 覆盖。
     */
    private static final int SAFE_STACK_BYTES =
            Integer.getInteger("qjs.stack.bytes", 512 * 1024);

    /**
     * 启动引擎：按上传包原版结构，HTTP 直走 {@code OkHttp.client}，供源直走
     * {@code OkHttp.string/Asset.read}（双端靠 classpath 切实现），公共 http.js 从
     * {@code Asset.read("js/lib/http.js")} 装载——与原版 fongmi createCtx() 无缝衔接。
     */
    public QuickJsEngine() {
        this(null);
    }

    /**
     * app 对接构造：在默认宿主函数之上，追加/覆盖 app 提供的 {@code @Function} 宿主对象。
     *
     * <p>安装顺序为「先默认、后 app」：{@link SharedBindingInstaller} 走
     * {@code installSharedFunction}（覆盖同名模板项），因此 app 对象里与默认同名的函数
     * （如 {@code md5X}/{@code _http}）会覆盖默认实现，新名字则追加——既保留原版逻辑兜底，
     * 又让 app 能按需替换。宿主对象仍走父上下文共享注入，子 context 自动继承。
     *
     * @param hostObjects app 自定义宿主函数对象（可为 null；可含 @Function/@ContextSetter）；
     *                    其中声明了 {@code void setScheduler(Function<Runnable,Boolean>)} 的对象
     *                    会自动注入延迟任务调度器（供自定义 setTimeout 使用）。
     */
    public QuickJsEngine(Object[] hostObjects) {
        this.isolate = new QuickJSIsolate();
        // L2：注入 resolution 唤醒器——异步结果入队后唤醒泵送线程，替代 sleep 轮询。
        this.isolate.setResolutionNotifier(this::signalResolution);
        // 铁律：JS 代码错误不得崩溃引擎/App——在创建 context 前设置栈上限。
        // 这样深层递归变成 QuickJSException(jsError)，可被业务层捕获并报告位置。
        this.isolate.setMaxStackSize(SAFE_STACK_BYTES);
        this.parentCtx = isolate.getMainContext();
        final AtomicInteger seq = new AtomicInteger();
        this.executor = Executors.newSingleThreadExecutor(r -> {
            Thread t = new Thread(r, "spider-js-" + seq.incrementAndGet());
            t.setDaemon(true);
            return t;
        });
        // 启动：runtime 级注册 module loader（一次），供父子 context 共享。
        this.moduleLoader = new SpiderModuleLoader(isolate, parentCtx);
        isolate.setModuleLoader(moduleLoader);
        // 启动：注入宿主函数到父 context（自动重放到未来子 context）。
        // Global.setTimeout 需要把延迟回调交回单线程池+引擎锁执行，注入调度器。
        Global global = new Global();
        global.setScheduler(this::scheduleLocked);
        SharedBindingInstaller.install(isolate, global);
        SharedBindingInstaller.install(isolate, new Local());
        // app 自定义宿主对象：后安装 → 同名覆盖默认、新名追加；仍走父上下文共享注入。
        if (hostObjects != null) {
            for (Object host : hostObjects) {
                if (host == null) continue;
                // 若 app 宿主对象声明了 setScheduler，注入调度器（供自定义 setTimeout 用）。
                try {
                    java.lang.reflect.Method sm = host.getClass().getMethod("setScheduler", java.util.function.Function.class);
                    sm.invoke(host, (java.util.function.Function<Runnable, Boolean>) this::scheduleLocked);
                } catch (NoSuchMethodException ignore) {
                    // 未声明则跳过——普通宿主对象不需要调度器。
                } catch (Throwable t) {
                    throw new IllegalStateException("host setScheduler failed: " + host, t);
                }
                SharedBindingInstaller.install(isolate, host);
            }
        }
        // 公共 http.js：按原版 createCtx() 的 Asset.read("js/lib/http.js") 装载。
        try {
            String httpJs = com.github.catvod.utils.Asset.read("js/lib/http.js");
            if (httpJs != null && !httpJs.isEmpty()) isolate.installSharedModule(httpJs, "http.js");
        } catch (Throwable ignore) {
            // 纯 Java stub 未配置 assets 路径时跳过；测试可显式注入。
        }
        // 标准 Web API（Fetch/XHR/Headers/AbortController）：移植自 sol-browser 的对象模型层，
        // 底层复用 http.js 的 _http 网络桥。装载失败不影响原版 req 链路。
        try {
            String webApiJs = com.github.catvod.utils.Asset.read("js/lib/webapi.js");
            if (webApiJs != null && !webApiJs.isEmpty()) isolate.installSharedModule(webApiJs, "webapi.js");
        } catch (Throwable ignore) {
            // 未配置 assets 时跳过——原版 req 语义不受影响。
        }
    }

    public QuickJSIsolate isolate() { return isolate; }
    public long parentContext() { return parentCtx; }
    public SpiderModuleLoader moduleLoader() { return moduleLoader; }
    public Object lock() { return engineLock; }
    public boolean isClosed() { return closed.get(); }

    /** 最近一次 JS 错误报告（含源码位置）；无错误返回 null。 */
    public JsErrorReport lastError() { return lastError; }
    public void clearLastError() { lastError = null; }

    /**
     * 创建一个源子 context（自动继承父 context 的共享函数/模块）。
     *
     * <p>L3 加固：整个「创建 native ctx + replay 共享注入」必须在 engineLock 内原子完成。
     * isolate.createSubContext() 内部由多次独立 JNI 调用组成（nativeCreateSubContext 后紧跟
     * registerFunction/evaluate 重放），每次各自获取/释放 native execMutex_；若释放间隙被
     * 协调线程的 pump 插入，会遍历到尚未重放完成的半初始化 context → js_free_shape /
     * gc_decref_child 堆破坏（实测 20 源并发创建时 SIGSEGV）。持 engineLock 后协调线程的
     * drainRefTx 无法插入，创建与 JS 执行严格串行。
     */
    public long createSourceContext() {
        if (closed.get()) throw new IllegalStateException("engine closed");
        synchronized (engineLock) {
            return isolate.createSubContext();
        }
    }

    /** 单独销毁源子 context（幂等，不影响其他源与 runtime）。 */
    public void destroySourceContext(long ctx) {
        if (closed.get() || ctx == parentCtx) return;
        // L3：与协调线程的 pump 严格串行，杜绝「销毁 context 时其 job/JSRef 仍被 pump」的 UAF。
        synchronized (engineLock) {
            // 先收敛该 ctx 的所有在途事务：释放 Promise JSRef、异常完成 Future、移出调度表。
            // 否则协调线程在 await 醒来后仍可能访问已销毁 ctx 的 Promise → UAF。
            IllegalStateException destroyed = new IllegalStateException("source context destroyed");
            for (RefTx tx : refTxTable.values()) {
                if (tx.ctx == ctx) {
                    closePromiseRef(tx);
                    if (!tx.future.isDone()) tx.future.completeExceptionally(destroyed);
                    refTxTable.remove(tx.token);
                }
            }
            try { isolate.destroySubContext(ctx); } catch (Throwable ignored) {}
        }
    }

    /** 提交任务到单线程池。 */
    public void execute(Runnable r) {
        if (closed.get()) throw new IllegalStateException("engine closed");
        executor.execute(r);
    }

    /**
     * 延迟/跨线程任务调度（供 Global.setTimeout 用）：把任务交回单线程池 + 引擎锁内执行，
     * 保证 JS 调用与其它事务严格串行；引擎已关闭时静默丢弃并返回 false。
     * 返回 false 时调用方必须自行释放其持有的 JSRef，避免泄露。
     */
    boolean scheduleLocked(Runnable r) {
        if (closed.get()) return false;
        try {
            execute(() -> {
                synchronized (engineLock) {
                    if (closed.get()) return;
                    r.run();
                }
            });
            return true;
        } catch (Throwable t) {
            return false;
        }
    }

    /**
     * L2 唤醒信号：async 结果入队后由 isolate 回调（任意 worker 线程）。
     * 先递增 generation 再 signal，配合 awaitResolution 的「记录-比较」规避唤醒丢失。
     */
    private void signalResolution() {
        waitGeneration.incrementAndGet();
        waitLock.lock();
        try { resolutionCond.signalAll(); }
        finally { waitLock.unlock(); }
    }

    /**
     * L2 条件等待：替代固定 sleep(idleWaitMs)。
     *
     * @param genSnapshot 调用前 waitGeneration 的快照；若期间有结果到达（generation 变化），
     *                    立即返回不等待，交由调用方再 pump 一轮。
     * @param maxWaitMs   本次最长等待（受剩余 deadline 约束）
     * @return true 表示被 resolution 唤醒（generation 变化），false 表示等到超时
     */
    private boolean awaitResolution(long genSnapshot, long maxWaitMs) {
        waitLock.lock();
        try {
            if (waitGeneration.get() != genSnapshot) return true; // 信号已在 await 前到达
            if (maxWaitMs <= 0) return false;
            try {
                resolutionCond.awaitNanos(java.util.concurrent.TimeUnit.MILLISECONDS.toNanos(maxWaitMs));
            } catch (InterruptedException ie) {
                Thread.currentThread().interrupt();
            }
            return waitGeneration.get() != genSnapshot;
        } finally {
            waitLock.unlock();
        }
    }

    /* ==================== L3 多源并发：统一事件循环 ==================== */

    /**
     * L3 公开 API：非阻塞提交句柄式接口调用，立即返回 Future。
     *
     * <p>多个源各自 submit 后，由 {@link #asyncLoopMain()} 在单一 JS 线程上统一启动
     * invoke（各 Promise 挂起）→ 统一 pump（一次覆盖所有 context）→ 按各自 Promise
     * 状态收敛到对应 Future。因此多个源的 await req() 真正交错并发，总耗时趋近
     * max(单源延迟) 而非 sum。
     *
     * @param argsSupplier 实参供给器，在协调线程的引擎锁内调用（RawJs 需在该锁内求值）
     */
    public CompletableFuture<Object> submitRefTx(long ctx, String objExpr, String method,
                                                 java.util.function.Supplier<Object[]> argsSupplier,
                                                 long timeoutMs) {
        if (closed.get()) { throw new IllegalStateException("engine closed"); }
        CompletableFuture<Object> out = new CompletableFuture<>();
        long token = REF_TOKEN_SEQ.incrementAndGet();
        RefTx tx = new RefTx(token, ctx, objExpr, method, argsSupplier, out,
                System.nanoTime() + java.util.concurrent.TimeUnit.MILLISECONDS.toNanos(Math.max(1L, timeoutMs)));
        refTxTable.put(token, tx);
        pendingFutures.add(out);
        out.whenComplete((v, t) -> {
            pendingFutures.remove(out);
            refTxTable.remove(token);
        });
        // 关闭竞态：若首次 closed 检查之后 close() 已并发完成（协调线程已停、isolate 已释放），
        // 此刻入表的事务再无人驱动。立即收敛，杜绝 Future 永久悬挂（幂等，正常路径不受影响）。
        if (closed.get() || loopStopping.get()) {
            refTxTable.remove(token);
            if (!out.isDone()) out.completeExceptionally(new IllegalStateException("engine closed"));
            return out;
        }
        ensureAsyncLoop();
        signalResolution(); // 唤醒协调线程：有新事务待启动
        return out;
    }

    /** 首次 submitRefTx 时惰性启动唯一的异步协调线程。 */
    private void ensureAsyncLoop() {
        if (loopStarted.compareAndSet(false, true)) {
            asyncLoopThread = new Thread(this::asyncLoopMain, "spider-async-loop");
            asyncLoopThread.setDaemon(true);
            asyncLoopThread.start();
        }
    }

    /**
     * 异步协调线程主循环：统一驱动所有在途 RefTx。
     * 关键纪律：等待阶段【不持有 engineLock】，否则 executor 线程上的 setTimeout 回调
     * （scheduleLocked → engineLock）无法进入，造成自锁。
     */
    private void asyncLoopMain() {
        while (!closed.get() && !loopStopping.get()) {
            try {
                long genSnapshot = waitGeneration.get();
                synchronized (engineLock) {
                    if (closed.get() || loopStopping.get()) break;
                    drainRefTx();
                }
                // 若仍有在途事务或刚有结果到达，短暂等待后继续；无事务则长等待至被 signal 唤醒。
                long waitMs = refTxTable.isEmpty() ? 1000L : Math.max(1L, DEFAULT_ASYNC_IDLE_WAIT_MS);
                awaitResolution(genSnapshot, waitMs);
            } catch (Throwable t) {
                // 协调线程绝不因单次异常退出（铁律：不崩溃）。记录后继续。
                lastError = JsErrorReport.from(t);
            }
        }
        // 退出前：收敛所有残留事务，杜绝悬挂 Future；逐个释放 Promise JSRef。
        failAllRefTx(new IllegalStateException("engine closed"));
    }

    /**
     * 收敛所有在途事务：释放 Promise JSRef + 异常完成未决 Future + 清空事务表。
     * 协调线程退出与 close() 共用，幂等（二次调用时表已空，无副作用）。
     */
    private void failAllRefTx(Throwable cause) {
        synchronized (engineLock) {
            for (RefTx tx : refTxTable.values()) {
                closePromiseRef(tx);
                if (!tx.future.isDone()) tx.future.completeExceptionally(cause);
            }
            refTxTable.clear();
        }
    }

    /**
     * 在引擎锁内：启动所有未启动的事务 → 统一 pump → 收敛已 settle 的 Future。
     * 只在这里碰 JS，保证单一 JS 线程 + 串行化。
     */
    private void drainRefTx() {
        if (refTxTable.isEmpty()) return;
        boolean[] pumpStatus = new boolean[1];
        // ① 启动所有未启动的事务（各 Promise 挂起，不等待）
        for (RefTx tx : refTxTable.values()) {
            if (!tx.started && tx.ctx != 0) startRefTx(tx);
        }
        // ② 统一 pump：一次调用覆盖所有 context 的 job（runtime 级 job 队列）
        long minDeadline = Long.MAX_VALUE;
        for (RefTx tx : refTxTable.values()) minDeadline = Math.min(minDeadline, tx.deadlineNanos);
        long remainingMs = java.util.concurrent.TimeUnit.NANOSECONDS.toMillis(minDeadline - System.nanoTime());
        if (remainingMs > 0 && !refTxTable.isEmpty()) {
            isolate.pumpUntilIdleBudget(parentCtx, 128, Math.min(remainingMs, 50L), pumpStatus);
        }
        // ③ 收敛：已 settle 的取结果，超时的按旧语义返回 null；均释放 JSRef
        for (RefTx tx : refTxTable.values()) {
            settleRefTx(tx);
        }
    }

    /** 启动单个事务：evaluateRef + invoke → 注册 Promise（挂起）或直接收敛同步返回值。 */
    private void startRefTx(RefTx tx) {
        tx.started = true; // 先置位：即便失败也只尝试一次，结果由 Future 收敛
        try {
            Object[] args = tx.argsSupplier != null ? tx.argsSupplier.get() : new Object[0];
            try (JSRef objRef = isolate.evaluateRef(tx.ctx, tx.objExpr, "spider-iface.js")) {
                if (objRef.typeOf() != JSRef.TYPE_OBJECT) {
                    tx.future.complete(null);
                    return;
                }
                JSRef ret = objRef.asObject().invoke(tx.method, args);
                if (ret.typeOf() == JSRef.TYPE_PROMISE) {
                    tx.promise = ret.asPromise();
                } else {
                    // 非 Promise（同步方法）：直接收敛并释放
                    try { tx.future.complete(ret.toJava()); } finally { ret.close(); }
                }
            }
        } catch (Throwable t) {
            closePromiseRef(tx);
            if (lastError == null) lastError = JsErrorReport.from(t);
            tx.future.completeExceptionally(t);
        }
    }

    /** 检查单个事务的 Promise 状态并收敛其 Future（持引擎锁调用）。 */
    private void settleRefTx(RefTx tx) {
        try {
            if (tx.promise != null && !tx.promiseClosed && !tx.promise.isPending()) {
                // settledValue 统一处理 fulfilled→值 / rejected→带 stack 异常，并保证句柄关闭。
                tx.future.complete(settledValue(tx.promise));
                closePromiseRef(tx);
                return;
            }
        } catch (Throwable t) {
            closePromiseRef(tx);
            if (lastError == null) lastError = JsErrorReport.from(t);
            tx.future.completeExceptionally(t);
            return;
        }
        // 超时兜底：按旧链路语义返回 null，不悬挂
        if (System.nanoTime() >= tx.deadlineNanos) {
            closePromiseRef(tx);
            if (!tx.future.isDone()) tx.future.complete(null);
        }
    }

    /**
     * 从已 settle 的 Promise 取结果：fulfilled→Java 值，rejected→带源码位置的 QuickJSException。
     * result 句柄由本方法统一关闭，调用方无需再管理，杜绝两处收敛各自 close 的重复与泄露风险。
     */
    private static Object settledValue(JSPromise p) {
        int st = p.state();
        JSRef v = p.result();
        try {
            if (st == JSPromise.REJECTED) throw rejectedError(v);
            return v.toJava();
        } finally {
            v.close();
        }
    }

    /** 释放事务持有的 Promise JSRef（幂等，仅协调线程在引擎锁内调用）。 */
    private void closePromiseRef(RefTx tx) {
        if (tx.promise != null && !tx.promiseClosed) {
            try { tx.promise.close(); } catch (Throwable ignored) {}
            tx.promiseClosed = true;
        }
    }

    /** 在单线程池 + 引擎锁内执行异步求值事务（求值→泵→读结果）。 */
    public Object callAsync(long ctx, String body, String tag, int maxTicks) {
        return callAsync(ctx, body, tag, (long) maxTicks);
    }

    /** 在单线程池 + 引擎锁内执行异步求值事务（timeoutMs 为真实毫秒超时）。 */
    public Object callAsync(long ctx, String body, String tag, long timeoutMs) {
        return submitAsync(() -> callAsyncInline(ctx, body, tag, timeoutMs, DEFAULT_ASYNC_IDLE_WAIT_MS));
    }

    /**
     * 求值→泵→读结果的同步内联版本：调用方须已在单线程池 + 引擎锁内
     * （供 Spider.call 复用同一串行事务，避免单线程池内二次提交死锁）。
     *
     * <p><b>并发正确性要点</b>：JS 侧 {@code await req(...)} 挂起后，真正的 HTTP 响应由
     * OkHttp enqueue 后台线程完成并跨线程 enqueueResolution；若用固定次数的 {@code Thread.yield()}
     * 忙等，yield 几乎不产生真实让出时间，循环会在 HTTP 返回前耗尽而提前返回 null。
     * 这里改为「带真实时间上限的泵送循环 + 短休眠」，让后台线程有真实时间片完成 resolve，
     * 同时以 deadline 兜底杜绝无限等待（铁律：不崩溃、不卡死）。
     */
    public Object callAsyncInline(long ctx, String body, String tag) {
        return callAsyncInline(ctx, body, tag, DEFAULT_ASYNC_TIMEOUT_MS, DEFAULT_ASYNC_IDLE_WAIT_MS);
    }

    /** 兼容旧签名：maxTicks 解释为总超时毫秒上限。 */
    public Object callAsyncInline(long ctx, String body, String tag, int maxTicks) {
        return callAsyncInline(ctx, body, tag, maxTicks, DEFAULT_ASYNC_IDLE_WAIT_MS);
    }

    public Object callAsyncInline(long ctx, String body, String tag,
                                  long timeoutMs, long idleWaitMs) {
        // 业务层不做 JS try/catch 包裹——原因（实测）：栈耗尽时 catch 调用帧无法建立，
        // 会把栈溢出异常静默吞掉（既不写全局、也不上抛），失去"报告位置"的机会。
        // 异常链路完整性由 native 两道防线保证（本轮修复）：
        //   ① setMaxStackSize —— 递归崩溃 SIGSEGV 转为可捕获的 JS InternalError；
        //   ② takeUnhandledRejection 提取 Error.stack —— rejected Promise 保留 file:line:col。
        // 业务层只负责：清零上次报告 → 记录本次异常报告 → 原样上抛（铁律 C：不改语义）。
        //
        // #108 打磨①：引入 __spider_done 完成标志。旧逻辑用「__spider_ret != null」判定事务完成，
        // 但源接口合法地返回 undefined/null 时该值恒为 null，导致每次都要跑满 timeoutMs（如 10s）
        // 才返回——确定的接口卡顿。现由 async IIFE 的 finally 无条件置 done=true，
        // Java 侧以 done 为准：done 后即便 ret 为 null 也是合法结果，立即返回。
        // 异常路径仍由 native takeUnhandledRejection 原样抛错（finally 不改变异常语义）。
        long token = TRANSACTION_SEQ.incrementAndGet();
        String expr = "(async function(){ globalThis.__spider_ret = undefined; globalThis.__spider_done = 0;"
                + " try { " + body + " } finally { globalThis.__spider_done = " + token + "; } })();";
        lastError = null;
        // #108 打磨③：eval 阶段超时兜底。body 顶层若含同步死循环（如 while(true){} 无 await），
        // evaluateAsync 会在 deadline 计算之前就卡住。这里启用 runtime 级 eval 超时，
        // 使 prepareExecution 的 interrupt handler 在 timeoutMs 后中断同步死循环。
        // pump 阶段由 budget deadline 优先覆盖（prepareExecution 中 execDeadlineAbsMs_ 优先），
        // 两者不冲突；事务结束在 finally 复位为 0，避免污染后续同步 evaluate/module 编译。
        isolate.setEvaluationTimeout(Math.max(1L, timeoutMs));
        try {
            // 显式重置，杜绝上一次事务残留的 token 造成误判。
            isolate.setProperty(ctx, "__spider_done", 0L);
            isolate.setProperty(ctx, "__spider_ret", null);
            isolate.evaluateAsync(ctx, expr, tag + ".js");
            long deadline = System.nanoTime() + java.util.concurrent.TimeUnit.MILLISECONDS.toNanos(
                    Math.max(1L, timeoutMs));
            Object v = null;
            boolean[] pumpStatus = new boolean[1];
            do {
                // L2：在 pump 之前快照 generation。pump 期间若有异步结果入队会递增
                // generation，随后 awaitResolution 检测到变化立即返回，杜绝信号丢失。
                long genSnapshot = waitGeneration.get();
                // #108 打磨②：把剩余预算下推到 C 层，job 内死循环能在 deadline 处被中断，
                // 不再出现「单次 pumpUntilIdle 内部死循环、Java 侧 deadline 来不及生效」的挂起。
                long remainingMs = java.util.concurrent.TimeUnit.NANOSECONDS.toMillis(deadline - System.nanoTime());
                if (remainingMs <= 0) break;
                isolate.pumpUntilIdleBudget(ctx, 128, remainingMs, pumpStatus);
                Object doneFlag = isolate.getProperty(ctx, "__spider_done");
                // 只认本次 token：旧事务残留 job 写入的是旧 token，不会误判为本次完成。
                if (doneFlag instanceof Number && ((Number) doneFlag).longValue() == token) {
                    // 事务已完成：ret 可能为 null（源返回 undefined），这也是合法结果。
                    return isolate.getProperty(ctx, "__spider_ret");
                }
                // L2：条件等待替代固定 sleep。被 resolution 唤醒或等到剩余预算耗尽即返回，
                // 上限受 deadline 约束；无结果时最多等 idleWaitMs，避免单个源长时间空占线程。
                long waitMs = Math.min(Math.max(1L, idleWaitMs), remainingMs);
                awaitResolution(genSnapshot, waitMs);
            } while (System.nanoTime() < deadline && !closed.get());
            return v;
        } catch (Throwable t) {
            // 所有 JS 错误（顶层语法错/栈溢出/async rejected）都经 native 带 stack 抛出；
            // 这里统一记录结构化报告并原样上抛，供业务层可观测。
            lastError = JsErrorReport.from(t);
            throw t;
        } finally {
            // 复位 eval 超时，避免污染本 context 后续同步 evaluate / module 编译。
            try { isolate.setEvaluationTimeout(0L); } catch (Throwable ignored) {}
        }
    }

    /**
     * 句柄式异步接口调用（本轮新链路，替代 __spider_ret 拼字符串轮询）。
     *
     * <p>在单线程池 + 引擎锁内：求 __JS_SPIDER__ 对象句柄 → 取方法句柄 → invoke（真实
     * this 绑定）→ 泵 Promise job 至 settle → 取结果并 toJava。全程 JSRef
     * try-with-resources 释放，杜绝句柄泄露。HTTP 后台线程 resolve 期间以短 sleep
     * 让出时间片，deadline 兜底防永久挂起。
     *
     * @param objExpr 求接口对象的 JS 表达式（通常 globalThis.__JS_SPIDER__）
     * @param method  接口方法名
     * @param args    实参（Java 值；RawJs 需先 evaluateRef 成句柄，由调用方转换）
     */
    public Object callAsyncRef(long ctx, String objExpr, String method, Object... args) {
        return submitAsync(() -> callAsyncRefInline(ctx, objExpr, method, args));
    }

    /**
     * L1：非阻塞异步事务提交——返回 CompletableFuture，调用方线程立即返回，
     * 结果就绪后由 Future 通知。work 在单线程池 + 引擎锁内执行，与既有串行语义一致。
     *
     * <p>Future 纳入 {@link #pendingFutures} 追踪，完成时自动移除（whenComplete），
     * 既避免集合膨胀，又保证 close() 期间能对在途 Future completeExceptionally。
     * execute() 抛 RejectedExecutionException（close 竞态）时立即 completeExceptionally，
     * 绝不留下悬挂 Future。
     */
    private CompletableFuture<Object> submitFuture(Supplier<Object> work) {
        if (closed.get()) throw new IllegalStateException("engine closed");
        CompletableFuture<Object> out = new CompletableFuture<>();
        pendingFutures.add(out);
        out.whenComplete((v, t) -> pendingFutures.remove(out)); // 完成即解除追踪
        try {
            execute(() -> {
                synchronized (engineLock) {
                    try { out.complete(work.get()); }
                    catch (Throwable t) {
                        if (lastError == null) lastError = JsErrorReport.from(t);
                        out.completeExceptionally(t);
                    }
                }
            });
        } catch (Throwable submitFailure) {
            // execute 失败（引擎已关/线程池已 shutdown）：绝不留下悬挂的 Future。
            pendingFutures.remove(out);
            out.completeExceptionally(submitFailure);
        }
        return out;
    }

    /**
     * L1 公开 API：非阻塞异步求值，立即返回 Future。调用方可 thenAccept / allOf 聚合，
     * 适合多源并发搜索场景（不再阻塞调用线程）。
     */
    public CompletableFuture<Object> callAsyncFuture(long ctx, String body, String tag, long timeoutMs) {
        return submitFuture(() -> callAsyncInline(ctx, body, tag, timeoutMs, DEFAULT_ASYNC_IDLE_WAIT_MS));
    }

    /** L1 公开 API：非阻塞句柄式接口调用，立即返回 Future。 */
    public CompletableFuture<Object> callAsyncRefFuture(long ctx, String objExpr, String method, Object... args) {
        return submitFuture(() -> callAsyncRefInline(ctx, objExpr, method, args));
    }

    /**
     * 统一的异步事务提交模板（阻塞兼容壳）：语义同旧版——提交后在调用线程等待结果。
     * 新代码应优先用 {@link #callAsyncFuture} / {@link #submitFuture} 避免阻塞。
     */
    private Object submitAsync(Supplier<Object> work) {
        CompletableFuture<Object> out = submitFuture(work);
        try { return out.get(); }
        catch (java.util.concurrent.ExecutionException e) {
            Throwable c = e.getCause();
            if (c instanceof RuntimeException) throw (RuntimeException) c;
            throw new RuntimeException(c);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new RuntimeException("interrupted", e);
        }
    }

    /** 句柄式异步调用的同步内联版本：调用方须已在单线程池 + 引擎锁内。 */
    public Object callAsyncRefInline(long ctx, String objExpr, String method, Object[] args) {
        lastError = null;
        long deadline = System.nanoTime() + java.util.concurrent.TimeUnit.MILLISECONDS.toNanos(
                Math.max(1L, DEFAULT_ASYNC_TIMEOUT_MS));
        try (JSRef objRef = isolate.evaluateRef(ctx, objExpr, "spider-iface.js")) {
            if (objRef.typeOf() != JSRef.TYPE_OBJECT) return null;
            com.whl.quickjs.wrapper.JSObject obj = objRef.asObject();
            JSRef ret = obj.invoke(method, args);
            try {
                int st = ret.typeOf();
                if (st == JSRef.TYPE_PROMISE) {
                    JSPromise p = ret.asPromise();
                    do {
                        // L2：快照 generation 后泵，pump 期间到达的 resolution 会被记录。
                        long genSnapshot = waitGeneration.get();
                        p.awaitSettled(128);
                        if (p.isFulfilled() || p.isRejected()) break;
                        long remainingMs = java.util.concurrent.TimeUnit.NANOSECONDS.toMillis(deadline - System.nanoTime());
                        if (remainingMs <= 0) break;
                        long waitMs = Math.min(Math.max(1L, DEFAULT_ASYNC_IDLE_WAIT_MS), remainingMs);
                        awaitResolution(genSnapshot, waitMs);
                    } while (System.nanoTime() < deadline && !closed.get());

                    if (p.isPending()) return null; /* 超时：按旧链路语义返回 null */
                    return settledValue(p); /* fulfilled→值 / rejected→带 stack 异常，句柄统一关闭 */
                }
                return ret.toJava();
            } finally {
                ret.close();
            }
        } catch (QuickJSException e) {
            lastError = JsErrorReport.from(e);
            throw e;
        } catch (Throwable t) {
            lastError = JsErrorReport.from(t);
            throw t;
        }
    }

    /** 把 rejected Promise 的 reason（Error 对象 → Map 含 stack）转成带源码位置的异常。 */
    private static QuickJSException rejectedError(JSRef reason) {
        String msg = "async rejected";
        String stack = "";
        Object javaReason = reason.toJava();
        if (javaReason instanceof java.util.Map) {
            Map<?, ?> m = (Map<?, ?>) javaReason;
            Object sm = m.get("stack");
            if (sm != null) stack = String.valueOf(sm);
            Object mm = m.get("message");
            if (mm != null) msg = String.valueOf(mm);
        } else if (javaReason != null) {
            msg = String.valueOf(javaReason);
        }
        String full = stack.isEmpty() ? msg : msg + "\n" + stack;
        return new QuickJSException(full, true);
    }

    /** 异步事务默认超时（毫秒）：覆盖真实网络延迟，同时兜底防止永久挂起。 */
    public static final long DEFAULT_ASYNC_TIMEOUT_MS = 10000L;
    /** 每轮无 job 时的休眠（毫秒）：平衡响应延迟与 CPU 占用。 */
    public static final long DEFAULT_ASYNC_IDLE_WAIT_MS = 1L;

    /** 同步求值（供加载期使用；调用方需自行在单线程池/锁内）。 */
    public Object evaluate(long ctx, String script, String file) {
        return isolate.evaluate(ctx, script, file);
    }

    public Object evaluateModule(long ctx, String script, String moduleName) {
        return isolate.evaluateModule(ctx, script, moduleName);
    }

    /** close 时等待在途任务收敛的上限（毫秒）：兼顾「杜绝 UAF」与「不卡死调用方」。 */
    private static final long CLOSE_AWAIT_MS = Long.getLong("qjs.close.await.ms", 3000L);

    @Override
    public void close() {
        if (!closed.compareAndSet(false, true)) return;
        // ⓪ L3：先停异步协调线程。设 stopping + 唤醒（它可能在长等待），join 使其收敛残留
        //    RefTx（释放 Promise JSRef、complete Future）后在引擎锁内安全退出，杜绝 UAF/悬挂。
        loopStopping.set(true);
        signalResolution();
        if (asyncLoopThread != null && asyncLoopThread != Thread.currentThread()) {
            try { asyncLoopThread.join(Math.max(1L, CLOSE_AWAIT_MS)); }
            catch (InterruptedException e) { Thread.currentThread().interrupt(); }
        }
        // ① 先请求中断：正在跑的 JS（含泵送内死循环）在下一个检查点退出，缩短收敛窗口。
        try { isolate.requestInterrupt(); } catch (Throwable ignored) {}
        // ② 停止接收新任务并中断在途任务；拿到被丢弃但未开始的任务列表。
        List<Runnable> neverStarted;
        try { neverStarted = executor.shutdownNow(); }
        catch (Throwable t) { neverStarted = java.util.Collections.emptyList(); }
        // ③ 等待已在执行的任务退出引擎锁与 isolate（有上限，杜绝极端情况卡死 close）。
        try { executor.awaitTermination(Math.max(1L, CLOSE_AWAIT_MS), TimeUnit.MILLISECONDS); }
        catch (InterruptedException e) { Thread.currentThread().interrupt(); }
        // ④ 解除所有仍阻塞的调用方：未开始的任务 + 超时未收敛的任务，统一异常完成。
        //    绝不让 out.get() 因 shutdownNow 丢弃任务而永久挂起。
        IllegalStateException closedErr = new IllegalStateException("engine closed");
        for (CompletableFuture<Object> f : pendingFutures) {
            if (!f.isDone()) f.completeExceptionally(closedErr);
        }
        pendingFutures.clear();
        if (neverStarted != null && !neverStarted.isEmpty()) {
            // 被丢弃任务的 Runnable 内部 out 也已在 pendingFutures 中被处理（若已提交）。
            neverStarted.clear();
        }
        // ④b 收敛竞态窗口内的 RefTx：submitRefTx 可能在 ⓪ join 之后才入表，
        //    此时协调线程已停、不会再 drain；这里兜底异常完成，杜绝悬挂。
        failAllRefTx(closedErr);
        // ⑤ 此刻已无任务持有 isolate，安全释放 runtime，杜绝 UAF。
        isolate.close();
    }
}
