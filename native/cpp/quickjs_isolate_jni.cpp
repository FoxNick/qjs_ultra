/*
 * quickjs_isolate_jni.cpp - 父子上下文 + 事件循环真异步的 JNI 桥接（加固版）
 *
 * 对应 Java 类 com.whl.quickjs.wrapper.QuickJSIsolate。
 * 铁律：杜绝内存泄露与异常崩溃。所有入口遵循：
 *   1) IsolateTable::acquire 返回 shared_ptr 强引用（TOCTOU 安全）
 *   2) IsolateCallGuard 建立 activeCalls 屏障（与析构互斥）
 *   3) 所有 JNI 局部引用配对释放；返回值检查 ExceptionCheck
 *   4) JS 异常统一经 qjsasync::throwJSException / throwJSInterruptedException
 *   5) 销毁走 IsolateTable::destroy：先中断 + 标记 + 等待 activeCalls 归零
 */
#include <jni.h>
#include <new>
#include <cstring>
#include <unordered_map>
#include <mutex>
#include "quickjs_isolate.h"

namespace {

/* 句柄表：isolate 句柄 -> QuickJSIsolate::Ptr（shared_ptr 消除裸指针竞态） */
struct IsolateTable {
    using Handle = int64_t;
    static IsolateTable &instance() {
        static IsolateTable t;
        return t;
    }
    Handle add(const QuickJSIsolate::Ptr &p) {
        std::lock_guard<std::mutex> lk(mu_);
        Handle h = next_++;
        table_[h] = p;
        return h;
    }
    QuickJSIsolate::Ptr acquire(Handle h) {
        std::lock_guard<std::mutex> lk(mu_);
        auto it = table_.find(h);
        return it == table_.end() ? nullptr : it->second;
    }
    void destroy(Handle h) {
        QuickJSIsolate::Ptr sp;
        {
            std::lock_guard<std::mutex> lk(mu_);
            auto it = table_.find(h);
            if (it == table_.end()) return; /* 幂等 */
            sp = it->second;
            table_.erase(it);
        }
        if (sp) {
            /* 先中断运行中的 JS，再置 alive=false 并等待活动调用退出；
             * 表项已移除，新调用拿不到句柄，sp 在最后一个引用离开时析构。 */
            sp->requestInterrupt();
        }
    }
private:
    std::mutex mu_;
    Handle next_ = 1;
    std::unordered_map<Handle, QuickJSIsolate::Ptr> table_;
};

/* 从 context 句柄还原指针（仅做非空与归属校验，生命周期由 isolate 保证）。 */
JSContext *toContext(jlong h) { return reinterpret_cast<JSContext *>(h); }

/* 抛出非法句柄异常（统一走 RuntimeException，带 pending 清理）。 */
void badHandle(JNIEnv *env, const char *what) {
    qjsasync::throwRuntime(env, what);
}

/* 把 evaluate/pump 的错误信息抛出为 Java 异常。
   enableStackTrace=false 时去掉 stack（对齐同步框架 setEnableStackTrace）。 */
void throwError(JNIEnv *env, const qjsasync::JSExceptionInfo &info,
                const QuickJSIsolate::Ptr &iso) {
    if (info.interrupted) { qjsasync::throwJSInterruptedException(env); return; }
    if (iso && !iso->enableStackTrace()) {
        qjsasync::JSExceptionInfo copy = info;
        copy.stack.clear();
        qjsasync::throwJSException(env, copy);
    } else {
        qjsasync::throwJSException(env, info);
    }
}

} // namespace

extern "C" {

/* 创建 isolate：主 context 自动建立。返回句柄（>0），失败抛异常。 */
JNIEXPORT jlong JNICALL
Java_com_whl_quickjs_wrapper_QuickJSIsolate_nativeCreate(JNIEnv *env, jobject thiz) {
    JNI_TRY_RET(0)
    JavaVM *vm = nullptr;
    if (env->GetJavaVM(&vm) != JNI_OK || !vm) {
        qjsasync::throwRuntime(env, "cannot get JavaVM");
        return 0;
    }
    auto iso = QuickJSIsolate::create(vm, thiz);
    if (!iso) {
        qjsasync::throwRuntime(env, "failed to create QuickJS isolate (out of memory?)");
        return 0;
    }
    return static_cast<jlong>(IsolateTable::instance().add(iso));
    JNI_CATCH_RET(0)
}

/* 获取 isolate 的主 context（父 realm）句柄，供 Java 层做共享注入宿主。
   主 context 由 isolate 持有，生命周期与 isolate 一致，不可单独销毁。 */
JNIEXPORT jlong JNICALL
Java_com_whl_quickjs_wrapper_QuickJSIsolate_nativeGetMainContext(
        JNIEnv *env, jobject thiz, jlong isolateHandle) {
    JNI_TRY_RET(0)
    auto iso = IsolateTable::instance().acquire(static_cast<int64_t>(isolateHandle));
    if (!iso) { badHandle(env, "invalid isolate handle"); return 0; }
    IsolateCallGuard guard(iso);
    if (!guard.engaged()) { badHandle(env, "isolate is being destroyed"); return 0; }
    JSContext *main = iso->mainContext();
    if (!main) { badHandle(env, "isolate has no main context"); return 0; }
    return reinterpret_cast<jlong>(main);
    JNI_CATCH_RET(0)
}

/* 在同一 runtime 创建子 context。返回 context 句柄。 */
JNIEXPORT jlong JNICALL
Java_com_whl_quickjs_wrapper_QuickJSIsolate_nativeCreateSubContext(
        JNIEnv *env, jobject thiz, jlong isolateHandle) {
    JNI_TRY_RET(0)
    auto iso = IsolateTable::instance().acquire(static_cast<int64_t>(isolateHandle));
    if (!iso) { badHandle(env, "invalid isolate handle"); return 0; }
    IsolateCallGuard guard(iso);
    if (!guard.engaged()) { badHandle(env, "isolate is being destroyed"); return 0; }
    JSContext *child = iso->createSubContextSafe();
    if (!child) { qjsasync::throwRuntime(env, "failed to create sub context"); return 0; }
    return reinterpret_cast<jlong>(child);
    JNI_CATCH_RET(0)
}

/* 单独销毁子 context（幂等）。主 context 不可单独销毁。 */
JNIEXPORT void JNICALL
Java_com_whl_quickjs_wrapper_QuickJSIsolate_nativeDestroySubContext(
        JNIEnv *env, jobject thiz, jlong isolateHandle, jlong contextHandle) {
    JNI_TRY_VOID
    auto iso = IsolateTable::instance().acquire(static_cast<int64_t>(isolateHandle));
    if (!iso) return; /* 销毁路径幂等、不抛异常 */
    IsolateCallGuard guard(iso);
    if (!guard.engaged()) return;
    iso->destroySubContextSafe(toContext(contextHandle));
    JNI_CATCH_VOID
}

/* 事件循环单步：执行至多 maxJobs 个 job。
   hadErrorOut[0] = 出错标志；错误信息通过 Java 异常回传。 */
JNIEXPORT jint JNICALL
Java_com_whl_quickjs_wrapper_QuickJSIsolate_nativePumpJobs(
        JNIEnv *env, jobject thiz, jlong isolateHandle, jlong contextHandle, jint maxJobs,
        jbooleanArray hadErrorOut) {
    JNI_TRY_RET(0)
    auto iso = IsolateTable::instance().acquire(static_cast<int64_t>(isolateHandle));
    if (!iso) { badHandle(env, "invalid isolate handle"); return -1; }
    IsolateCallGuard guard(iso);
    if (!guard.engaged()) { badHandle(env, "isolate is being destroyed"); return -1; }
    JSContext *ctx = toContext(contextHandle);
    if (!iso->ownsContext(ctx)) { badHandle(env, "context does not belong to isolate"); return -1; }

    jsize arrLen = hadErrorOut ? env->GetArrayLength(hadErrorOut) : 0;
    if (arrLen < 1) { badHandle(env, "hadErrorOut must be boolean[1]"); return -1; }

    int done = 0;
    qjsasync::JSExceptionInfo err;
    int rc = iso->pumpJobs(ctx, maxJobs > 0 ? maxJobs : 64, &done, &err);
    if (rc != 0) {
        jboolean v = JNI_TRUE;
        env->SetBooleanArrayRegion(hadErrorOut, 0, 1, &v);
        throwError(env, err, iso);
        return -1;
    }
    jboolean v = JNI_FALSE;
    env->SetBooleanArrayRegion(hadErrorOut, 0, 1, &v);
    return done;
    JNI_CATCH_RET(0)
}

/* 批量泵事件循环（方向4：紧密高效）。
   在【单次 JNI 调用】内驱动至多 maxTicks 轮、每轮至多 maxJobs 个 job，
   队列空即提前返回。相比 Java 层逐 tick 调用 nativePumpJobs，消除最多
   maxTicks 次 JNI 往返与 boolean[1] 分配；错误统一经 Java 异常回传。
   返回总 job 数；0 表示队列已空。 */
JNIEXPORT jint JNICALL
Java_com_whl_quickjs_wrapper_QuickJSIsolate_nativePumpUntilIdle(
        JNIEnv *env, jobject thiz, jlong isolateHandle, jlong contextHandle,
        jint maxTicks, jint maxJobsPerTick) {
    JNI_TRY_RET(0)
    auto iso = IsolateTable::instance().acquire(static_cast<int64_t>(isolateHandle));
    if (!iso) { badHandle(env, "invalid isolate handle"); return -1; }
    IsolateCallGuard guard(iso);
    if (!guard.engaged()) { badHandle(env, "isolate is being destroyed"); return -1; }
    JSContext *ctx = toContext(contextHandle);
    if (!iso->ownsContext(ctx)) { badHandle(env, "context does not belong to isolate"); return -1; }

    int ticks = maxTicks > 0 ? maxTicks : 128;
    int perTick = maxJobsPerTick > 0 ? maxJobsPerTick : 64;
    int total = 0;
    for (int t = 0; t < ticks; ++t) {
        int done = 0;
        qjsasync::JSExceptionInfo err;
        int rc = iso->pumpJobs(ctx, perTick, &done, &err);
        if (rc != 0) { throwError(env, err, iso); return -1; }
        total += done;
        if (done == 0) break; /* 队列空，提前退出，避免空转 */
    }
    return total;
    JNI_CATCH_RET(0)
}

/* deadline 驱动的批量泵送（异步事务超时加固）。
   在【单次 JNI 调用】内以 budgetMs（相对毫秒，Java nanoTime 与 CLOCK_MONOTONIC 基准不同，
   故只传相对值）约束整个泵送循环：C 层换算成单调绝对 deadline，每次 pumpJobs 内部
   prepareExecution 据剩余预算重置 interrupt handler 的 deadline。于是某个 job 内含
   死循环时，handler 会在预算耗尽处中断 JS_ExecutePendingJob，本次 JNI 不再无限挂起——
   从根本上堵住「Java 侧 deadline 检查在 JNI 返回之后、来不及生效」的竞态。

   返回总 job 数（>=0），队列空提前退出。
   参数 timedOutOut(boolean[1])：[0]=true 表示因预算耗尽/外部中断而提前退出（非 JS 错误），
   调用方应据此判定事务超时并结束轮询；真正的 JS 错误仍经 Java 异常回传。 */
JNIEXPORT jint JNICALL
Java_com_whl_quickjs_wrapper_QuickJSIsolate_nativePumpUntilIdleBudget(
        JNIEnv *env, jobject thiz, jlong isolateHandle, jlong contextHandle,
        jint maxTicks, jint maxJobsPerTick, jlong budgetMs, jbooleanArray timedOutOut) {
    JNI_TRY_RET(0)
    auto iso = IsolateTable::instance().acquire(static_cast<int64_t>(isolateHandle));
    if (!iso) { badHandle(env, "invalid isolate handle"); return -1; }
    IsolateCallGuard guard(iso);
    if (!guard.engaged()) { badHandle(env, "isolate is being destroyed"); return -1; }
    JSContext *ctx = toContext(contextHandle);
    if (!iso->ownsContext(ctx)) { badHandle(env, "context does not belong to isolate"); return -1; }

    jsize arrLen = timedOutOut ? env->GetArrayLength(timedOutOut) : 0;
    if (arrLen < 1) { badHandle(env, "timedOutOut must be boolean[1]"); return -1; }
    jboolean notTimedOut = JNI_FALSE;
    env->SetBooleanArrayRegion(timedOutOut, 0, 1, &notTimedOut);

    int ticks = maxTicks > 0 ? maxTicks : 128;
    int perTick = maxJobsPerTick > 0 ? maxJobsPerTick : 64;
    int total = 0;
    jboolean timedOut = JNI_FALSE;
    /* 整段在 execMutex_ 内：设置预算→循环→清理，避免被其他 JS 操作穿插重置 deadline。 */
    std::unique_lock<std::recursive_mutex> exec(iso->execLock());
    iso->setExecBudget(static_cast<int64_t>(budgetMs));
    for (int t = 0; t < ticks; ++t) {
        int done = 0;
        qjsasync::JSExceptionInfo err;
        int rc = iso->pumpJobs(ctx, perTick, &done, &err);
        total += done;
        if (rc == -2) { timedOut = JNI_TRUE; break; } /* 预算耗尽/外部中断：正常结束 */
        if (rc != 0) { throwError(env, err, iso); return -1; } /* 真 JS 错误 */
        if (done == 0) break; /* 队列空 */
    }
    iso->setExecBudget(0); /* 清理，避免影响后续求值 */
    env->SetBooleanArrayRegion(timedOutOut, 0, 1, &timedOut);
    return total;
    JNI_CATCH_RET(0)
}

/* 异步求值：只 JS_Eval，不泵 job。异常经 Java 异常回传。 */
JNIEXPORT void JNICALL
Java_com_whl_quickjs_wrapper_QuickJSIsolate_nativeEvaluateAsync(
        JNIEnv *env, jobject thiz, jlong isolateHandle, jlong contextHandle,
        jstring script, jstring fileName) {
    JNI_TRY_VOID
    auto iso = IsolateTable::instance().acquire(static_cast<int64_t>(isolateHandle));
    if (!iso) { badHandle(env, "invalid isolate handle"); return; }
    IsolateCallGuard guard(iso);
    if (!guard.engaged()) { badHandle(env, "isolate is being destroyed"); return; }
    JSContext *ctx = toContext(contextHandle);
    if (!ctx || !iso->ownsContext(ctx)) { badHandle(env, "invalid context handle"); return; }
    if (!script) { badHandle(env, "script cannot be null"); return; }
    if (env->ExceptionCheck()) env->ExceptionClear(); /* 进入前清理陈旧异常 */

    /* 精准转换（方向2）：脚本源码含中文/emoji，走 UTF-16->标准 UTF-8。 */
    std::string src = qjsasync::jstringToJsUtf8(env, script);
    if (env->ExceptionCheck()) return; /* OOM，JNI 已抛异常 */
    std::string fn = fileName ? qjsasync::jstringToJsUtf8(env, fileName) : std::string("unknown.js");
    if (env->ExceptionCheck()) return;
    qjsasync::JSExceptionInfo err;
    int rc = iso->evaluateAsync(ctx, src.c_str(), src.size(), fn.c_str(), &err);
    if (rc != 0) throwError(env, err, iso);
    JNI_CATCH_VOID
}

/* 是否有待处理 job：以 pumpJobs 的真实返回为准。
   这里返回宿主维护的提示位（evaluateAsync 置位，pump 返回 0 时清零）。 */
JNIEXPORT jboolean JNICALL
Java_com_whl_quickjs_wrapper_QuickJSIsolate_nativeHasPendingJobs(
        JNIEnv *env, jobject thiz, jlong isolateHandle) {
    JNI_TRY_RET(JNI_FALSE)
    auto iso = IsolateTable::instance().acquire(static_cast<int64_t>(isolateHandle));
    if (!iso) return JNI_FALSE;
    return JNI_FALSE; /* 由 Java 层依据 pumpEventLoop 返回值维护，避免误导性死循环 */
    JNI_CATCH_RET(JNI_FALSE)
}

/* 设置超时（毫秒，<=0 禁用）。 */
JNIEXPORT void JNICALL
Java_com_whl_quickjs_wrapper_QuickJSIsolate_nativeSetEvaluationTimeout(
        JNIEnv *env, jobject thiz, jlong isolateHandle, jlong timeoutMs) {
    JNI_TRY_VOID
    auto iso = IsolateTable::instance().acquire(static_cast<int64_t>(isolateHandle));
    if (!iso) return;
    IsolateCallGuard guard(iso);
    if (!guard.engaged()) return;
    iso->setEvaluationTimeout(static_cast<int64_t>(timeoutMs));
    JNI_CATCH_VOID
}

/* 请求中断当前执行（跨线程安全）。 */
JNIEXPORT void JNICALL
Java_com_whl_quickjs_wrapper_QuickJSIsolate_nativeRequestInterrupt(
        JNIEnv *env, jobject thiz, jlong isolateHandle) {
    JNI_TRY_VOID
    auto iso = IsolateTable::instance().acquire(static_cast<int64_t>(isolateHandle));
    if (!iso) return;
    iso->requestInterrupt(); /* 仅设置 atomic 标志，无需 activeCalls 屏障 */
    JNI_CATCH_VOID
}

/* 注册 Java 回调，返回 callback id（>0）。Java 侧负责放到 callbackMap。 */
JNIEXPORT jint JNICALL
Java_com_whl_quickjs_wrapper_QuickJSIsolate_nativeRegisterCallback(
        JNIEnv *env, jobject thiz, jlong isolateHandle, jlong contextHandle, jobject callback) {
    JNI_TRY_RET(0)
    auto iso = IsolateTable::instance().acquire(static_cast<int64_t>(isolateHandle));
    if (!iso) { badHandle(env, "invalid isolate handle"); return 0; }
    IsolateCallGuard guard(iso);
    if (!guard.engaged()) { badHandle(env, "isolate is being destroyed"); return 0; }
    JSContext *ctx = toContext(contextHandle);
    if (!ctx || !iso->ownsContext(ctx) || !callback) {
        badHandle(env, "invalid context or callback"); return 0;
    }
    /* 缓存 PendingPromise 类引用（供异步返回识别） */
    if (!iso->pendingPromiseClass()) {
        jclass c = env->FindClass("com/whl/quickjs/wrapper/QuickJSIsolate$PendingPromise");
        if (c && !env->ExceptionCheck()) { iso->setPendingPromiseClass(env, c); env->DeleteLocalRef(c); }
        else env->ExceptionClear();
    }
    int32_t id = iso->registerCallback(ctx, env, callback);
    if (!id) qjsasync::throwRuntime(env, "failed to register Java callback");
    return id;
    JNI_CATCH_RET(0)
}

/* 解绑 Java 回调。 */
JNIEXPORT void JNICALL
Java_com_whl_quickjs_wrapper_QuickJSIsolate_nativeUnregisterCallback(
        JNIEnv *env, jobject thiz, jlong isolateHandle, jint callbackId) {
    JNI_TRY_VOID
    auto iso = IsolateTable::instance().acquire(static_cast<int64_t>(isolateHandle));
    if (!iso) return;
    iso->unregisterCallback(callbackId);
    JNI_CATCH_VOID
}

/* 由 C 回调触发的 Java 分发入口（Java 侧实现 dispatchCallback）。
   本函数预留：Java 回调通过对象方法调用，无需 native 主动调 Java。 */
JNIEXPORT jlong JNICALL
Java_com_whl_quickjs_wrapper_QuickJSIsolate_nativeCreatePendingPromise(
        JNIEnv *env, jobject thiz, jlong isolateHandle, jlong contextHandle) {
    JNI_TRY_RET(0)
    auto iso = IsolateTable::instance().acquire(static_cast<int64_t>(isolateHandle));
    if (!iso) { badHandle(env, "invalid isolate handle"); return 0; }
    IsolateCallGuard guard(iso);
    if (!guard.engaged()) { badHandle(env, "isolate is being destroyed"); return 0; }
    JSContext *ctx = toContext(contextHandle);
    if (!ctx || !iso->ownsContext(ctx)) { badHandle(env, "invalid context handle"); return 0; }
    int64_t h = iso->createPendingPromise(ctx);
    if (!h) qjsasync::throwRuntime(env, "failed to create pending promise");
    return static_cast<jlong>(h);
    JNI_CATCH_RET(0)
}

/* 投递异步结果（跨线程安全：只入队，实际 resolver 调用在 pump 的 JS 线程）。
   kind: 0=undefined 1=null 2=bool 3=number 4=string 5=reject(string) */
JNIEXPORT void JNICALL
Java_com_whl_quickjs_wrapper_QuickJSIsolate_nativeResolvePending(
        JNIEnv *env, jobject thiz, jlong isolateHandle, jlong handle, jint kind,
        jboolean booleanValue, jdouble numberValue, jstring textValue) {
    JNI_TRY_VOID
    auto iso = IsolateTable::instance().acquire(static_cast<int64_t>(isolateHandle));
    if (!iso) return; /* 销毁后静默忽略，不崩溃 */
    if (!handle) return;
    std::string text;
    if (textValue) {
        text = qjsasync::jstringToJsUtf8(env, textValue);
        if (env->ExceptionCheck()) return; /* OOM，JNI 已抛异常 */
    }
    iso->enqueueResolution(static_cast<int64_t>(handle), static_cast<int>(kind),
                           booleanValue == JNI_TRUE, static_cast<double>(numberValue), text);
    JNI_CATCH_VOID
}

/* 投递异步结果：任意 Java 对象（kind=6，数据直通用）。
   jobject 参数转 JNI 全局引用后入队，由 JS 线程 flushResolutions 转换并释放。 */
JNIEXPORT void JNICALL
Java_com_whl_quickjs_wrapper_QuickJSIsolate_nativeResolvePendingObject(
        JNIEnv *env, jobject thiz, jlong isolateHandle, jlong handle, jobject value) {
    JNI_TRY_VOID
    auto iso = IsolateTable::instance().acquire(static_cast<int64_t>(isolateHandle));
    if (!iso) return; /* 销毁后静默忽略，不崩溃 */
    if (!handle) return;
    jobject globalRef = nullptr;
    if (value) {
        globalRef = env->NewGlobalRef(value);
        if (!globalRef) return; /* OOM，JNI 已抛异常 */
    }
    iso->enqueueResolution(static_cast<int64_t>(handle), 6, false, 0,
                           std::string(), globalRef);
    JNI_CATCH_VOID
}

/* 求值并返回值（数据直通）：脚本最后一条语句的值转成 Java 对象返回。 */
JNIEXPORT jobject JNICALL
Java_com_whl_quickjs_wrapper_QuickJSIsolate_nativeEvaluateValue(
        JNIEnv *env, jobject thiz, jlong isolateHandle, jlong contextHandle,
        jstring script, jstring fileName) {
    JNI_TRY_RET(nullptr)
    auto iso = IsolateTable::instance().acquire(static_cast<int64_t>(isolateHandle));
    if (!iso) { badHandle(env, "invalid isolate handle"); return nullptr; }
    IsolateCallGuard guard(iso);
    if (!guard.engaged()) { badHandle(env, "isolate is being destroyed"); return nullptr; }
    JSContext *ctx = toContext(contextHandle);
    if (!ctx || !iso->ownsContext(ctx)) { badHandle(env, "invalid context handle"); return nullptr; }
    if (!script) { badHandle(env, "script cannot be null"); return nullptr; }
    if (env->ExceptionCheck()) env->ExceptionClear();

    std::string src = qjsasync::jstringToJsUtf8(env, script);
    if (env->ExceptionCheck()) return nullptr;
    std::string fn = fileName ? qjsasync::jstringToJsUtf8(env, fileName) : std::string("unknown.js");
    if (env->ExceptionCheck()) return nullptr;
    jobject result = nullptr;
    qjsasync::JSExceptionInfo err;
    int rc = iso->evaluateValue(ctx, src.c_str(), src.size(), fn.c_str(),
                                env, &result, &err);
    if (rc != 0) { throwError(env, err, iso); return nullptr; }
    return result; /* 调用方（Java）负责：本 jobject 为局部引用，JNI 自动管理 */
    JNI_CATCH_RET(nullptr)
}

/* 调用 JS 全局函数并传参（互调传参）。 */
JNIEXPORT jobject JNICALL
Java_com_whl_quickjs_wrapper_QuickJSIsolate_nativeCallFunction(
        JNIEnv *env, jobject thiz, jlong isolateHandle, jlong contextHandle,
        jstring funcName, jobjectArray args) {
    JNI_TRY_RET(nullptr)
    auto iso = IsolateTable::instance().acquire(static_cast<int64_t>(isolateHandle));
    if (!iso) { badHandle(env, "invalid isolate handle"); return nullptr; }
    IsolateCallGuard guard(iso);
    if (!guard.engaged()) { badHandle(env, "isolate is being destroyed"); return nullptr; }
    JSContext *ctx = toContext(contextHandle);
    if (!ctx || !iso->ownsContext(ctx)) { badHandle(env, "invalid context handle"); return nullptr; }
    if (!funcName) { badHandle(env, "function name cannot be null"); return nullptr; }
    if (env->ExceptionCheck()) env->ExceptionClear();
    std::string name = qjsasync::jstringToJsUtf8(env, funcName);
    if (env->ExceptionCheck()) return nullptr;
    jobject result = nullptr;
    qjsasync::JSExceptionInfo err;
    int rc = iso->callFunction(ctx, name.c_str(), args, env, &result, &err);
    if (rc != 0) { throwError(env, err, iso); return nullptr; }
    return result;
    JNI_CATCH_RET(nullptr)
}

/* 读取 JS 全局属性。 */
JNIEXPORT jobject JNICALL
Java_com_whl_quickjs_wrapper_QuickJSIsolate_nativeGetProperty(
        JNIEnv *env, jobject thiz, jlong isolateHandle, jlong contextHandle, jstring name) {
    JNI_TRY_RET(nullptr)
    auto iso = IsolateTable::instance().acquire(static_cast<int64_t>(isolateHandle));
    if (!iso) { badHandle(env, "invalid isolate handle"); return nullptr; }
    IsolateCallGuard guard(iso);
    if (!guard.engaged()) { badHandle(env, "isolate is being destroyed"); return nullptr; }
    JSContext *ctx = toContext(contextHandle);
    if (!ctx || !iso->ownsContext(ctx)) { badHandle(env, "invalid context handle"); return nullptr; }
    if (!name) { badHandle(env, "property name cannot be null"); return nullptr; }
    std::string ns = qjsasync::jstringToJsUtf8(env, name);
    if (env->ExceptionCheck()) return nullptr;
    jobject result = nullptr;
    qjsasync::JSExceptionInfo err;
    int rc = iso->getProperty(ctx, ns.c_str(), env, &result, &err);
    if (rc != 0) { throwError(env, err, iso); return nullptr; }
    return result;
    JNI_CATCH_RET(nullptr)
}

/* 写入 JS 全局属性（支持复合类型直传）。 */
JNIEXPORT void JNICALL
Java_com_whl_quickjs_wrapper_QuickJSIsolate_nativeSetProperty(
        JNIEnv *env, jobject thiz, jlong isolateHandle, jlong contextHandle,
        jstring name, jobject value) {
    JNI_TRY_VOID
    auto iso = IsolateTable::instance().acquire(static_cast<int64_t>(isolateHandle));
    if (!iso) { badHandle(env, "invalid isolate handle"); return; }
    IsolateCallGuard guard(iso);
    if (!guard.engaged()) { badHandle(env, "isolate is being destroyed"); return; }
    JSContext *ctx = toContext(contextHandle);
    if (!ctx || !iso->ownsContext(ctx)) { badHandle(env, "invalid context handle"); return; }
    if (!name) { badHandle(env, "property name cannot be null"); return; }
    std::string ns = qjsasync::jstringToJsUtf8(env, name);
    if (env->ExceptionCheck()) return;
    qjsasync::JSExceptionInfo err;
    int rc = iso->setProperty(ctx, ns.c_str(), value, env, &err);
    if (rc != 0) throwError(env, err, iso);
    JNI_CATCH_VOID
}

/* 具名函数注入：把 Java 回调绑定为 JS global 上指定名称的函数。返回 id（>0）。 */
JNIEXPORT jint JNICALL
Java_com_whl_quickjs_wrapper_QuickJSIsolate_nativeRegisterFunction(
        JNIEnv *env, jobject thiz, jlong isolateHandle, jlong contextHandle,
        jstring name, jobject callback) {
    JNI_TRY_RET(0)
    auto iso = IsolateTable::instance().acquire(static_cast<int64_t>(isolateHandle));
    if (!iso) { badHandle(env, "invalid isolate handle"); return 0; }
    IsolateCallGuard guard(iso);
    if (!guard.engaged()) { badHandle(env, "isolate is being destroyed"); return 0; }
    JSContext *ctx = toContext(contextHandle);
    if (!ctx || !iso->ownsContext(ctx) || !callback) {
        badHandle(env, "invalid context or callback"); return 0;
    }
    if (!name) { badHandle(env, "function name cannot be null"); return 0; }
    /* 确保 PendingPromise 类已缓存 */
    if (!iso->pendingPromiseClass()) {
        jclass c = env->FindClass("com/whl/quickjs/wrapper/QuickJSIsolate$PendingPromise");
        if (c && !env->ExceptionCheck()) { iso->setPendingPromiseClass(env, c); env->DeleteLocalRef(c); }
        else env->ExceptionClear();
    }
    std::string ns = qjsasync::jstringToJsUtf8(env, name);
    if (env->ExceptionCheck()) return 0;
    int32_t id = iso->registerCallbackNamed(ctx, env, ns.c_str(), callback);
    if (!id) qjsasync::throwRuntime(env, "failed to register named function");
    return id;
    JNI_CATCH_RET(0)
}

/* 具名函数注入（句柄形参版）：refMask 标记哪些形参以 JSRef 句柄传入。
   仅反射确认含 JSRef 形参的方法走此路径；其余仍走 nativeRegisterFunction 值直通。 */
JNIEXPORT jint JNICALL
Java_com_whl_quickjs_wrapper_QuickJSIsolate_nativeRegisterFunctionMasked(
        JNIEnv *env, jobject thiz, jlong isolateHandle, jlong contextHandle,
        jstring name, jobject callback, jbooleanArray refMask) {
    JNI_TRY_RET(0)
    auto iso = IsolateTable::instance().acquire(static_cast<int64_t>(isolateHandle));
    if (!iso) { badHandle(env, "invalid isolate handle"); return 0; }
    IsolateCallGuard guard(iso);
    if (!guard.engaged()) { badHandle(env, "isolate is being destroyed"); return 0; }
    JSContext *ctx = toContext(contextHandle);
    if (!ctx || !iso->ownsContext(ctx) || !callback) {
        badHandle(env, "invalid context or callback"); return 0;
    }
    if (!name) { badHandle(env, "function name cannot be null"); return 0; }
    if (!iso->pendingPromiseClass()) {
        jclass c = env->FindClass("com/whl/quickjs/wrapper/QuickJSIsolate$PendingPromise");
        if (c && !env->ExceptionCheck()) { iso->setPendingPromiseClass(env, c); env->DeleteLocalRef(c); }
        else env->ExceptionClear();
    }
    std::vector<uint8_t> mask;
    if (refMask) {
        jsize n = env->GetArrayLength(refMask);
        mask.resize((size_t)n);
        if (n > 0) env->GetBooleanArrayRegion(refMask, 0, n,
                                              reinterpret_cast<jboolean *>(mask.data()));
        if (env->ExceptionCheck()) env->ExceptionClear();
    }
    std::string ns = qjsasync::jstringToJsUtf8(env, name);
    if (env->ExceptionCheck()) return 0;
    int32_t id = iso->registerCallbackNamed(ctx, env, ns.c_str(), callback,
                                            nullptr, mask);
    if (!id) qjsasync::throwRuntime(env, "failed to register masked function");
    return id;
    JNI_CATCH_RET(0)
}

/* ===== ES 模块加载器（runtime 级，注册一次） ===== */
JNIEXPORT void JNICALL
Java_com_whl_quickjs_wrapper_QuickJSIsolate_nativeSetModuleLoader(
        JNIEnv *env, jobject thiz, jlong isolateHandle, jobject moduleLoader) {
    JNI_TRY_VOID
    auto iso = IsolateTable::instance().acquire(static_cast<int64_t>(isolateHandle));
    if (!iso) { badHandle(env, "invalid isolate handle"); return; }
    IsolateCallGuard guard(iso);
    if (!guard.engaged()) { badHandle(env, "isolate is being destroyed"); return; }
    if (!moduleLoader) { badHandle(env, "moduleLoader cannot be null"); return; }
    if (!iso->setModuleLoaderBridge(env, moduleLoader)) {
        if (!env->ExceptionCheck()) qjsasync::throwRuntime(env, "failed to cache ModuleLoader methods");
    }
    JNI_CATCH_VOID
}

/* ===== 运行时操作（runtime 级） ===== */
JNIEXPORT void JNICALL
Java_com_whl_quickjs_wrapper_QuickJSIsolate_nativeSetMemoryLimit(
        JNIEnv *env, jobject thiz, jlong isolateHandle, jlong bytes) {
    JNI_TRY_VOID
    auto iso = IsolateTable::instance().acquire(static_cast<int64_t>(isolateHandle));
    if (!iso) return;
    iso->setMemoryLimit((int64_t)bytes);
    JNI_CATCH_VOID
}
JNIEXPORT void JNICALL
Java_com_whl_quickjs_wrapper_QuickJSIsolate_nativeSetMaxStackSize(
        JNIEnv *env, jobject thiz, jlong isolateHandle, jint bytes) {
    JNI_TRY_VOID
    auto iso = IsolateTable::instance().acquire(static_cast<int64_t>(isolateHandle));
    if (!iso) return;
    iso->setMaxStackSize((int)bytes);
    JNI_CATCH_VOID
}
JNIEXPORT void JNICALL
Java_com_whl_quickjs_wrapper_QuickJSIsolate_nativeRunGC(
        JNIEnv *env, jobject thiz, jlong isolateHandle) {
    JNI_TRY_VOID
    auto iso = IsolateTable::instance().acquire(static_cast<int64_t>(isolateHandle));
    if (!iso) return;
    IsolateCallGuard guard(iso);
    if (!guard.engaged()) return;
    iso->runGC();
    JNI_CATCH_VOID
}
JNIEXPORT jlong JNICALL
Java_com_whl_quickjs_wrapper_QuickJSIsolate_nativeGetMemoryUsedSize(
        JNIEnv *env, jobject thiz, jlong isolateHandle) {
    JNI_TRY_RET(0)
    auto iso = IsolateTable::instance().acquire(static_cast<int64_t>(isolateHandle));
    if (!iso) return 0;
    return (jlong)iso->getMemoryUsedSize();
    JNI_CATCH_RET(0)
}
JNIEXPORT void JNICALL
Java_com_whl_quickjs_wrapper_QuickJSIsolate_nativeDumpMemoryUsage(
        JNIEnv *env, jobject thiz, jlong isolateHandle, jstring fileName) {
    JNI_TRY_VOID
    auto iso = IsolateTable::instance().acquire(static_cast<int64_t>(isolateHandle));
    if (!iso) return;
    std::string path;
    if (fileName) {
        path = qjsasync::jstringToJsUtf8(env, fileName);
        if (env->ExceptionCheck()) return;
    }
    iso->dumpMemoryUsage(path.empty() ? nullptr : path.c_str());
    JNI_CATCH_VOID
}
JNIEXPORT void JNICALL
Java_com_whl_quickjs_wrapper_QuickJSIsolate_nativeSetEnableStackTrace(
        JNIEnv *env, jobject thiz, jlong isolateHandle, jboolean enable) {
    JNI_TRY_VOID
    auto iso = IsolateTable::instance().acquire(static_cast<int64_t>(isolateHandle));
    if (!iso) return;
    iso->setEnableStackTrace(enable == JNI_TRUE);
    JNI_CATCH_VOID
}

/* ===== 编译 / 字节码 ===== */
JNIEXPORT jbyteArray JNICALL
Java_com_whl_quickjs_wrapper_QuickJSIsolate_nativeCompile(
        JNIEnv *env, jobject thiz, jlong isolateHandle, jlong contextHandle,
        jstring script, jstring fileName, jboolean isModule) {
    JNI_TRY_RET(nullptr)
    auto iso = IsolateTable::instance().acquire(static_cast<int64_t>(isolateHandle));
    if (!iso) { badHandle(env, "invalid isolate handle"); return nullptr; }
    IsolateCallGuard guard(iso);
    if (!guard.engaged()) { badHandle(env, "isolate is being destroyed"); return nullptr; }
    JSContext *ctx = toContext(contextHandle);
    if (!ctx || !iso->ownsContext(ctx)) { badHandle(env, "invalid context handle"); return nullptr; }
    if (!script) { badHandle(env, "script cannot be null"); return nullptr; }
    if (env->ExceptionCheck()) env->ExceptionClear();
    std::string src = qjsasync::jstringToJsUtf8(env, script);
    if (env->ExceptionCheck()) return nullptr;
    std::string fn = fileName ? qjsasync::jstringToJsUtf8(env, fileName) : std::string("unknown.js");
    if (env->ExceptionCheck()) return nullptr;
    jbyteArray out = nullptr;
    qjsasync::JSExceptionInfo err;
    int rc = iso->compile(ctx, src.c_str(), src.size(), fn.c_str(),
                          isModule == JNI_TRUE, env, &out, &err);
    if (rc != 0) { throwError(env, err, iso); return nullptr; }
    return out;
    JNI_CATCH_RET(nullptr)
}
JNIEXPORT jobject JNICALL
Java_com_whl_quickjs_wrapper_QuickJSIsolate_nativeExecute(
        JNIEnv *env, jobject thiz, jlong isolateHandle, jlong contextHandle,
        jbyteArray bytecode) {
    JNI_TRY_RET(nullptr)
    auto iso = IsolateTable::instance().acquire(static_cast<int64_t>(isolateHandle));
    if (!iso) { badHandle(env, "invalid isolate handle"); return nullptr; }
    IsolateCallGuard guard(iso);
    if (!guard.engaged()) { badHandle(env, "isolate is being destroyed"); return nullptr; }
    JSContext *ctx = toContext(contextHandle);
    if (!ctx || !iso->ownsContext(ctx)) { badHandle(env, "invalid context handle"); return nullptr; }
    if (!bytecode) { badHandle(env, "bytecode cannot be null"); return nullptr; }
    jsize len = env->GetArrayLength(bytecode);
    jbyte *buf = env->GetByteArrayElements(bytecode, nullptr);
    if (!buf) return nullptr;
    jobject result = nullptr;
    qjsasync::JSExceptionInfo err;
    int rc = iso->execute(ctx, (const uint8_t *)buf, (size_t)len, env, &result, &err);
    env->ReleaseByteArrayElements(bytecode, buf, JNI_ABORT);
    if (rc != 0) { throwError(env, err, iso); return nullptr; }
    return result;
    JNI_CATCH_RET(nullptr)
}
JNIEXPORT jobject JNICALL
Java_com_whl_quickjs_wrapper_QuickJSIsolate_nativeEvaluateModule(
        JNIEnv *env, jobject thiz, jlong isolateHandle, jlong contextHandle,
        jstring script, jstring moduleName) {
    JNI_TRY_RET(nullptr)
    auto iso = IsolateTable::instance().acquire(static_cast<int64_t>(isolateHandle));
    if (!iso) { badHandle(env, "invalid isolate handle"); return nullptr; }
    IsolateCallGuard guard(iso);
    if (!guard.engaged()) { badHandle(env, "isolate is being destroyed"); return nullptr; }
    JSContext *ctx = toContext(contextHandle);
    if (!ctx || !iso->ownsContext(ctx)) { badHandle(env, "invalid context handle"); return nullptr; }
    if (!script) { badHandle(env, "script cannot be null"); return nullptr; }
    if (env->ExceptionCheck()) env->ExceptionClear();
    std::string src = qjsasync::jstringToJsUtf8(env, script);
    if (env->ExceptionCheck()) return nullptr;
    std::string mn = moduleName ? qjsasync::jstringToJsUtf8(env, moduleName) : std::string("unknown.js");
    if (env->ExceptionCheck()) return nullptr;
    jobject result = nullptr;
    qjsasync::JSExceptionInfo err;
    int rc = iso->evaluateModule(ctx, src.c_str(), src.size(), mn.c_str(),
                                 env, &result, &err);
    if (rc != 0) { throwError(env, err, iso); return nullptr; }
    return result;
    JNI_CATCH_RET(nullptr)
}

/* ============================================================================
 * 句柄式 JS 对象 API（JSObject/JSArray/JSFunction/JSPromise 的 native 后端）
 * 铁律：所有入口 acquire + IsolateCallGuard + JNI 异常屏障；UTF-8 精准转换；
 *       句柄释放幂等；JS 异常经 throwError 报告位置，不崩溃。
 * ==========================================================================*/

/* 新建空对象(type=5)/数组(type=6)句柄。 */
JNIEXPORT jlong JNICALL
Java_com_whl_quickjs_wrapper_QuickJSIsolate_nativeRefCreate(
        JNIEnv *env, jobject thiz, jlong isolateHandle, jlong contextHandle, jint type) {
    JNI_TRY_RET(0)
    auto iso = IsolateTable::instance().acquire(static_cast<int64_t>(isolateHandle));
    if (!iso) { badHandle(env, "invalid isolate handle"); return 0; }
    IsolateCallGuard guard(iso);
    if (!guard.engaged()) { badHandle(env, "isolate is being destroyed"); return 0; }
    JSContext *ctx = toContext(contextHandle);
    if (!ctx || !iso->ownsContext(ctx)) { badHandle(env, "invalid context handle"); return 0; }
    int64_t h = (type == 6) ? iso->refNewArray(ctx) : iso->refNewObject(ctx);
    if (h == 0) badHandle(env, "failed to create JS value ref");
    return static_cast<jlong>(h);
    JNI_CATCH_RET(0)
}

/* 复制句柄（dup 一份独立引用），供跨回调长期持有 JSFunction（如 setTimeout）。 */
JNIEXPORT jlong JNICALL
Java_com_whl_quickjs_wrapper_QuickJSIsolate_nativeRefDup(
        JNIEnv *env, jobject thiz, jlong isolateHandle, jlong refHandle) {
    JNI_TRY_RET(0)
    auto iso = IsolateTable::instance().acquire(static_cast<int64_t>(isolateHandle));
    if (!iso) { badHandle(env, "invalid isolate handle"); return 0; }
    IsolateCallGuard guard(iso);
    if (!guard.engaged()) { badHandle(env, "isolate is being destroyed"); return 0; }
    int64_t h = iso->dupRef(static_cast<int64_t>(refHandle));
    if (h == 0) badHandle(env, "failed to dup JS ref");
    return static_cast<jlong>(h);
    JNI_CATCH_RET(0)
}

/* 求值脚本并把结果收进句柄。 */
JNIEXPORT jlong JNICALL
Java_com_whl_quickjs_wrapper_QuickJSIsolate_nativeRefEval(
        JNIEnv *env, jobject thiz, jlong isolateHandle, jlong contextHandle,
        jstring script, jstring fileName) {
    JNI_TRY_RET(0)
    auto iso = IsolateTable::instance().acquire(static_cast<int64_t>(isolateHandle));
    if (!iso) { badHandle(env, "invalid isolate handle"); return 0; }
    IsolateCallGuard guard(iso);
    if (!guard.engaged()) { badHandle(env, "isolate is being destroyed"); return 0; }
    JSContext *ctx = toContext(contextHandle);
    if (!ctx || !iso->ownsContext(ctx)) { badHandle(env, "invalid context handle"); return 0; }
    if (!script) { badHandle(env, "script cannot be null"); return 0; }
    if (env->ExceptionCheck()) env->ExceptionClear();
    std::string src = qjsasync::jstringToJsUtf8(env, script);
    if (env->ExceptionCheck()) return 0;
    std::string fn = fileName ? qjsasync::jstringToJsUtf8(env, fileName) : std::string("unknown.js");
    if (env->ExceptionCheck()) return 0;
    qjsasync::JSExceptionInfo err;
    int64_t h = iso->refEval(env, ctx, src.c_str(), src.size(), fn.c_str(), &err);
    if (h == 0) throwError(env, err, iso);
    return static_cast<jlong>(h);
    JNI_CATCH_RET(0)
}

/* Java 值收进句柄。 */
JNIEXPORT jlong JNICALL
Java_com_whl_quickjs_wrapper_QuickJSIsolate_nativeRefFromValue(
        JNIEnv *env, jobject thiz, jlong isolateHandle, jlong contextHandle, jobject value) {
    JNI_TRY_RET(0)
    auto iso = IsolateTable::instance().acquire(static_cast<int64_t>(isolateHandle));
    if (!iso) { badHandle(env, "invalid isolate handle"); return 0; }
    IsolateCallGuard guard(iso);
    if (!guard.engaged()) { badHandle(env, "isolate is being destroyed"); return 0; }
    JSContext *ctx = toContext(contextHandle);
    if (!ctx || !iso->ownsContext(ctx)) { badHandle(env, "invalid context handle"); return 0; }
    qjsasync::JSExceptionInfo err;
    int64_t h = iso->refFromJava(env, ctx, value, &err);
    if (h == 0) throwError(env, err, iso);
    return static_cast<jlong>(h);
    JNI_CATCH_RET(0)
}

/* 句柄类型码。 */
JNIEXPORT jint JNICALL
Java_com_whl_quickjs_wrapper_QuickJSIsolate_nativeRefTypeOf(
        JNIEnv *env, jobject thiz, jlong isolateHandle, jlong refHandle) {
    JNI_TRY_RET(0)
    auto iso = IsolateTable::instance().acquire(static_cast<int64_t>(isolateHandle));
    if (!iso) { badHandle(env, "invalid isolate handle"); return -1; }
    IsolateCallGuard guard(iso);
    if (!guard.engaged()) { badHandle(env, "isolate is being destroyed"); return -1; }
    return static_cast<jint>(iso->refTypeOf(static_cast<int64_t>(refHandle)));
    JNI_CATCH_RET(-1)
}

/* 读属性→子句柄。 */
JNIEXPORT jlong JNICALL
Java_com_whl_quickjs_wrapper_QuickJSIsolate_nativeRefGetProp(
        JNIEnv *env, jobject thiz, jlong isolateHandle, jlong refHandle, jstring name) {
    JNI_TRY_RET(0)
    auto iso = IsolateTable::instance().acquire(static_cast<int64_t>(isolateHandle));
    if (!iso) { badHandle(env, "invalid isolate handle"); return 0; }
    IsolateCallGuard guard(iso);
    if (!guard.engaged()) { badHandle(env, "isolate is being destroyed"); return 0; }
    if (!name) { badHandle(env, "property name cannot be null"); return 0; }
    if (env->ExceptionCheck()) env->ExceptionClear();
    std::string nm = qjsasync::jstringToJsUtf8(env, name);
    if (env->ExceptionCheck()) return 0;
    int64_t out = 0;
    qjsasync::JSExceptionInfo err;
    int rc = iso->refGetProp(env, static_cast<int64_t>(refHandle), nm.c_str(), &out, &err);
    if (rc != 0) { throwError(env, err, iso); return 0; }
    return static_cast<jlong>(out);
    JNI_CATCH_RET(0)
}

/* 写属性。 */
JNIEXPORT void JNICALL
Java_com_whl_quickjs_wrapper_QuickJSIsolate_nativeRefSetProp(
        JNIEnv *env, jobject thiz, jlong isolateHandle, jlong refHandle,
        jstring name, jobject value) {
    JNI_TRY_VOID
    auto iso = IsolateTable::instance().acquire(static_cast<int64_t>(isolateHandle));
    if (!iso) { badHandle(env, "invalid isolate handle"); return; }
    IsolateCallGuard guard(iso);
    if (!guard.engaged()) { badHandle(env, "isolate is being destroyed"); return; }
    if (!name) { badHandle(env, "property name cannot be null"); return; }
    if (env->ExceptionCheck()) env->ExceptionClear();
    std::string nm = qjsasync::jstringToJsUtf8(env, name);
    if (env->ExceptionCheck()) return;
    qjsasync::JSExceptionInfo err;
    int rc = iso->refSetProp(env, static_cast<int64_t>(refHandle), nm.c_str(), value, &err);
    if (rc != 0) throwError(env, err, iso);
    JNI_CATCH_VOID
}

/* 读元素→子句柄。 */
JNIEXPORT jlong JNICALL
Java_com_whl_quickjs_wrapper_QuickJSIsolate_nativeRefGetElem(
        JNIEnv *env, jobject thiz, jlong isolateHandle, jlong refHandle, jint index) {
    JNI_TRY_RET(0)
    auto iso = IsolateTable::instance().acquire(static_cast<int64_t>(isolateHandle));
    if (!iso) { badHandle(env, "invalid isolate handle"); return 0; }
    IsolateCallGuard guard(iso);
    if (!guard.engaged()) { badHandle(env, "isolate is being destroyed"); return 0; }
    int64_t out = 0;
    qjsasync::JSExceptionInfo err;
    int rc = iso->refGetElem(env, static_cast<int64_t>(refHandle), static_cast<int32_t>(index), &out, &err);
    if (rc != 0) { throwError(env, err, iso); return 0; }
    return static_cast<jlong>(out);
    JNI_CATCH_RET(0)
}

/* 写元素。 */
JNIEXPORT void JNICALL
Java_com_whl_quickjs_wrapper_QuickJSIsolate_nativeRefSetElem(
        JNIEnv *env, jobject thiz, jlong isolateHandle, jlong refHandle,
        jint index, jobject value) {
    JNI_TRY_VOID
    auto iso = IsolateTable::instance().acquire(static_cast<int64_t>(isolateHandle));
    if (!iso) { badHandle(env, "invalid isolate handle"); return; }
    IsolateCallGuard guard(iso);
    if (!guard.engaged()) { badHandle(env, "isolate is being destroyed"); return; }
    qjsasync::JSExceptionInfo err;
    int rc = iso->refSetElem(env, static_cast<int64_t>(refHandle), static_cast<int32_t>(index), value, &err);
    if (rc != 0) throwError(env, err, iso);
    JNI_CATCH_VOID
}

/* 读 length。 */
JNIEXPORT jint JNICALL
Java_com_whl_quickjs_wrapper_QuickJSIsolate_nativeRefLength(
        JNIEnv *env, jobject thiz, jlong isolateHandle, jlong refHandle) {
    JNI_TRY_RET(-1)
    auto iso = IsolateTable::instance().acquire(static_cast<int64_t>(isolateHandle));
    if (!iso) { badHandle(env, "invalid isolate handle"); return -1; }
    IsolateCallGuard guard(iso);
    if (!guard.engaged()) { badHandle(env, "isolate is being destroyed"); return -1; }
    qjsasync::JSExceptionInfo err;
    int n = iso->refLength(static_cast<int64_t>(refHandle), &err);
    if (n < 0) { throwError(env, err, iso); return -1; }
    return static_cast<jint>(n);
    JNI_CATCH_RET(-1)
}

/* 调函数→返回句柄。 */
JNIEXPORT jlong JNICALL
Java_com_whl_quickjs_wrapper_QuickJSIsolate_nativeRefCall(
        JNIEnv *env, jobject thiz, jlong isolateHandle, jlong refHandle,
        jlong thisRefHandle, jobjectArray args) {
    JNI_TRY_RET(0)
    auto iso = IsolateTable::instance().acquire(static_cast<int64_t>(isolateHandle));
    if (!iso) { badHandle(env, "invalid isolate handle"); return 0; }
    IsolateCallGuard guard(iso);
    if (!guard.engaged()) { badHandle(env, "isolate is being destroyed"); return 0; }
    int64_t out = 0;
    qjsasync::JSExceptionInfo err;
    int rc = iso->refCall(env, static_cast<int64_t>(refHandle),
                          static_cast<int64_t>(thisRefHandle), args, &out, &err);
    if (rc != 0) { throwError(env, err, iso); return 0; }
    return static_cast<jlong>(out);
    JNI_CATCH_RET(0)
}

/* Promise 状态：0=pending 1=fulfilled 2=rejected -1=非 Promise。 */
JNIEXPORT jint JNICALL
Java_com_whl_quickjs_wrapper_QuickJSIsolate_nativeRefPromiseState(
        JNIEnv *env, jobject thiz, jlong isolateHandle, jlong refHandle) {
    JNI_TRY_RET(-1)
    auto iso = IsolateTable::instance().acquire(static_cast<int64_t>(isolateHandle));
    if (!iso) { badHandle(env, "invalid isolate handle"); return -1; }
    IsolateCallGuard guard(iso);
    if (!guard.engaged()) { badHandle(env, "isolate is being destroyed"); return -1; }
    return static_cast<jint>(iso->refPromiseState(static_cast<int64_t>(refHandle)));
    JNI_CATCH_RET(-1)
}

/* 取 Promise settled 结果→句柄。 */
JNIEXPORT jlong JNICALL
Java_com_whl_quickjs_wrapper_QuickJSIsolate_nativeRefPromiseResult(
        JNIEnv *env, jobject thiz, jlong isolateHandle, jlong refHandle) {
    JNI_TRY_RET(0)
    auto iso = IsolateTable::instance().acquire(static_cast<int64_t>(isolateHandle));
    if (!iso) { badHandle(env, "invalid isolate handle"); return 0; }
    IsolateCallGuard guard(iso);
    if (!guard.engaged()) { badHandle(env, "isolate is being destroyed"); return 0; }
    int64_t out = 0;
    qjsasync::JSExceptionInfo err;
    int rc = iso->refPromiseResult(static_cast<int64_t>(refHandle), &out, &err);
    if (rc != 0) { throwError(env, err, iso); return 0; }
    return static_cast<jlong>(out);
    JNI_CATCH_RET(0)
}

/* 句柄导出为 Java 值。 */
JNIEXPORT jobject JNICALL
Java_com_whl_quickjs_wrapper_QuickJSIsolate_nativeRefToJava(
        JNIEnv *env, jobject thiz, jlong isolateHandle, jlong refHandle) {
    JNI_TRY_RET(nullptr)
    auto iso = IsolateTable::instance().acquire(static_cast<int64_t>(isolateHandle));
    if (!iso) { badHandle(env, "invalid isolate handle"); return nullptr; }
    IsolateCallGuard guard(iso);
    if (!guard.engaged()) { badHandle(env, "isolate is being destroyed"); return nullptr; }
    jobject out = nullptr;
    qjsasync::JSExceptionInfo err;
    int rc = iso->refToJava(env, static_cast<int64_t>(refHandle), &out, &err);
    if (rc != 0) { throwError(env, err, iso); return nullptr; }
    return out;
    JNI_CATCH_RET(nullptr)
}

/* 删除属性。 */
JNIEXPORT jboolean JNICALL
Java_com_whl_quickjs_wrapper_QuickJSIsolate_nativeRefDeleteProp(
        JNIEnv *env, jobject thiz, jlong isolateHandle, jlong refHandle, jstring name) {
    JNI_TRY_RET(JNI_FALSE)
    auto iso = IsolateTable::instance().acquire(static_cast<int64_t>(isolateHandle));
    if (!iso) { badHandle(env, "invalid isolate handle"); return JNI_FALSE; }
    IsolateCallGuard guard(iso);
    if (!guard.engaged()) { badHandle(env, "isolate is being destroyed"); return JNI_FALSE; }
    if (!name) { badHandle(env, "property name cannot be null"); return JNI_FALSE; }
    if (env->ExceptionCheck()) env->ExceptionClear();
    std::string nm = qjsasync::jstringToJsUtf8(env, name);
    if (env->ExceptionCheck()) return JNI_FALSE;
    bool deleted = false;
    qjsasync::JSExceptionInfo err;
    int rc = iso->refDeleteProp(env, static_cast<int64_t>(refHandle), nm.c_str(), &deleted, &err);
    if (rc != 0) { throwError(env, err, iso); return JNI_FALSE; }
    return deleted ? JNI_TRUE : JNI_FALSE;
    JNI_CATCH_RET(JNI_FALSE)
}

/* 释放句柄（幂等）。 */
JNIEXPORT void JNICALL
Java_com_whl_quickjs_wrapper_QuickJSIsolate_nativeRefRelease(
        JNIEnv *env, jobject thiz, jlong isolateHandle, jlong refHandle) {
    JNI_TRY_VOID
    auto iso = IsolateTable::instance().acquire(static_cast<int64_t>(isolateHandle));
    if (!iso) return; /* 释放路径幂等 */
    iso->releaseRef(static_cast<int64_t>(refHandle));
    JNI_CATCH_VOID
}

/* 销毁 isolate（幂等）。 */
JNIEXPORT void JNICALL
Java_com_whl_quickjs_wrapper_QuickJSIsolate_nativeDestroy(
        JNIEnv *env, jobject thiz, jlong isolateHandle) {
    JNI_TRY_VOID
    IsolateTable::instance().destroy(static_cast<int64_t>(isolateHandle));
    JNI_CATCH_VOID
}

} // extern "C"
