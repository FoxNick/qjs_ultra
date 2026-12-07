/*
 * quickjs_isolate.h - 父子上下文（isolate）与事件循环驱动的真异步支持（加固版）
 *
 * 一个 JSRuntime 下有一个主 context 与若干子 context（realm），共享 runtime
 * 级中断/内存/配置，各有独立 global。宿主事件循环通过 pumpJobs() 单步驱动
 * JS_ExecutePendingJob，让 Promise/async 真正挂起与恢复。
 *
 * 设计铁律：杜绝内存泄露与异常崩溃。为此复用同步框架的成熟机制：
 *   1. shared_ptr 句柄 + alive/activeCalls 析构屏障（对齐 QuickJSHandleTable）
 *   2. qjs_interrupt_* 超时/取消（runtime 级，所有 context 共享）
 *   3. JniEnvGuard：析构/回调线程获取有效 JNIEnv，自动 detach
 *   4. Promise rejection tracker（有界队列，reason/promise 均 dup 后独立管理）
 *   5. JNI 全局引用最小化：仅持有 Java isolate 的【弱】全局引用，打破
 *      Java(isolate) -> native(handle) -> Java(isolate) 强引用环；回调时
 *      NewLocalRef 提升，Java 对象已回收则安全拒绝而非崩溃
 *   6. 所有 JSValue / JNI 局部引用在全部路径（含异常路径）配对释放
 *   7. context 归属校验：拒绝跨 isolate 的野指针 context
 *   8. JS→Java 回调桥：Java 注册回调（native 持弱引用），JS 调用时把参数
 *      转成 Java 对象，支持同步返回与 PendingPromise 异步返回
 *
 * Copyright (C) qjs_ultra contributors
 */
#ifndef QUICKJS_ISOLATE_H
#define QUICKJS_ISOLATE_H

#include <jni.h>
#include <atomic>
#include <memory>
#include <mutex>
#include <condition_variable>
#include <vector>
#include <unordered_map>
#include <queue>
#include <string>
#include <cstring>
#include <new>
#include <cstdint>

#include "quickjs.h"
#include "quickjs_interrupt.h"
#include "quickjs_async_jni_util.h"

class QuickJSIsolate;

/* 一个 JSContext 的宿主元数据（经 JS_SetContextOpaque 关联）。 */
struct IsolateContextMeta {
    JSRuntime *rt = nullptr;
    JSContext *ctx = nullptr;
    bool isMain = false;
    /* 该 context 上注册的 Java 回调 id（用于批量解绑） */
    std::vector<int32_t> callbackIds;
};

/* JS→Java 回调绑定：native 只持有 Java 回调对象的【弱】全局引用。 */
struct JsCallbackBinding {
    jweak weak = nullptr;
    JSContext *ctx = nullptr;
    bool valid = true;
    std::string name;   /* 具名注入时的 JS 全局函数名；默认空 */
    /* 句柄传参模式：仅当 Java 回调声明了 JSRef 形参时开启。
       true 时复杂 JSValue（object/array/function/promise）以 JSRef 句柄传入，
       基础类型与 TypedArray/ArrayBuffer 仍值直通。回调返回后句柄由 native 释放。 */
    bool refArgs = false;
    /* 形参句柄掩码：与 Java 方法形参一一对应，true 表示该位置以 JSRef 句柄传入。
       空表示无句柄形参（全值直通）。 */
    std::vector<uint8_t> refMask;
};

/* 待投递的 Promise 结果（跨线程安全：只存 POD/字符串/JNI 全局引用，不存 JSValue）。 */
struct PendingResolution {
    int64_t handle = 0;
    /* 0=undefined 1=null 2=bool 3=number 4=string 5=reject(string) 6=javaObject */
    int kind = 0;
    bool boolean = false;
    double number = 0;
    std::string text;
    jobject objectRef = nullptr; /* kind==6：JNI 全局引用，由 flushResolutions 负责转换并释放 */
};

/* 一个可异步完成的 JS Promise 的 resolving funcs 与 promise 本体（仅 JS 线程访问）。 */
struct PendingPromiseRecord {
    JSContext *ctx = nullptr;
    JSValue resolve = JS_UNDEFINED;
    JSValue reject = JS_UNDEFINED;
    JSValue promise = JS_UNDEFINED; /* Promise 对象本体，供 jsHostCallback 返回给 JS await */
};

/* 未处理的 Promise 拒绝记录（reason/promise 均 dup，独立管理）。 */
struct RejectRecord {
    JSContext *ctx = nullptr;
    JSValue promise = JS_UNDEFINED;
    JSValue reason = JS_UNDEFINED;
};

/* ===== JSValue 句柄引用记录（方向：句柄式 JSObject/JSArray/JSFunction/JSPromise）=====
 * 值转换模型把 JS 值一次性拷成 Java 值；句柄模型则让 Java 长期持有同一个 JS 对象
 * 反复 get/set/call。为此 native 必须 JS_DupValue 持有引用并用整数句柄管理。
 * 铁律：
 *   1. value 恒为 dup 过的独立引用，release 时 JS_FreeValue 且幂等；
 *   2. ctx 记录归属，所有读写用 record.ctx（JSValue 禁止跨 context）；
 *   3. context 销毁 / isolate 析构时必须先 purge 本表的引用，再 FreeContext，
 *      否则 JS_FreeValue 会访问已释放的 context（use-after-free）；
 *   4. 句柄是 int64，0 表示无效；句柄号单调自增，不复用（防止 ABA）。 */
struct JSValueRefRecord {
    JSContext *ctx = nullptr;
    JSValue value = JS_UNDEFINED;
};

/* 字符串后缀判断（模块/文件名类型探测）。 */
static inline bool hasSuffix(const char *str, const char *suffix) {
    if (!str || !suffix) return false;
    size_t a = strlen(str), b = strlen(suffix);
    return a >= b && !memcmp(str + a - b, suffix, b);
}

/* ===== ES 模块加载器桥接（runtime 级，注册一次，全 context 共享） =====
 * ModuleLoader 实例由 Java 侧 setModuleLoader 注入；native 只持有它的【弱】全局引用。
 * 各 methodID 在 Java 侧注入时缓存，供 C 回调（在 JS_Eval import 时同步触发）调用。 */
struct ModuleLoaderBridge {
    jweak loaderWeak = nullptr;                 /* Java ModuleLoader 弱引用 */
    jmethodID normalizeM = nullptr;             /* moduleNormalizeName(String,String):String */
    jmethodID stringCodeM = nullptr;            /* getModuleStringCode(String):String */
    jmethodID bytecodeM = nullptr;              /* getModuleBytecode(String):[B */
    jmethodID isBytecodeM = nullptr;            /* isBytecodeMode():Z */
    jclass loaderClass = nullptr;               /* ModuleLoader 接口全局引用（GetMethodID 用） */
    std::mutex mu;
};

/* JSON 模块：仅导出 default（对齐同步框架 create_json_module）。 */
static inline int isolateJsonModuleInit(JSContext *ctx, JSModuleDef *m) {
    JSValue val = JS_GetModulePrivateValue(ctx, m);
    JS_SetModuleExport(ctx, m, "default", val);
    return 0;
}
static inline JSModuleDef *isolateCreateJsonModule(JSContext *ctx, const char *name, JSValue val) {
    JSModuleDef *m = JS_NewCModule(ctx, name, isolateJsonModuleInit);
    if (!m) { JS_FreeValue(ctx, val); return nullptr; }
    JS_AddModuleExport(ctx, m, "default");
    JS_SetModulePrivateValue(ctx, m, val);
    return m;
}

/* 判断 import attributes 是否声明 type=json/json5（对齐同步框架 js_module_test_json）。 */
static inline int isolateModuleTestJson(JSContext *ctx, JSValueConst attributes) {
    if (JS_IsUndefined(attributes)) return 0;
    JSValue str = JS_GetPropertyStr(ctx, attributes, "type");
    if (!JS_IsString(str)) { JS_FreeValue(ctx, str); return 0; }
    size_t len = 0;
    const char *cstr = JS_ToCStringLen(ctx, &len, str);
    JS_FreeValue(ctx, str);
    if (!cstr) return 0;
    int res = 0;
    if (len == 4 && !memcmp(cstr, "json", len)) res = 1;
    else if (len == 5 && !memcmp(cstr, "json5", len)) res = 2;
    JS_FreeCString(ctx, cstr);
    return res;
}

class QuickJSIsolate : public std::enable_shared_from_this<QuickJSIsolate> {
public:
    using Ptr = std::shared_ptr<QuickJSIsolate>;

    static Ptr create(JavaVM *jvm, jobject javaIsolate) {
        auto *iso = new(std::nothrow) QuickJSIsolate(jvm);
        if (!iso) return nullptr;
        if (!iso->init(javaIsolate)) {
            iso->alive_.store(false);
            delete iso;
            return nullptr;
        }
        return Ptr(iso);
    }

    ~QuickJSIsolate() {
        /* 1) 标记不再存活并唤醒所有等待者；请求中断以防卡在长循环 */
        alive_.store(false, std::memory_order_release);
        qjs_interrupt_request(interruptState_);
        {
            std::lock_guard<std::mutex> lk(callMutex_);
            destroyCv_.notify_all();
        }
        /* 2) 等待所有活动 JNI 调用退出，之后不再有线程触碰 JS/JNI 状态 */
        {
            std::unique_lock<std::mutex> lk(callMutex_);
            destroyCv_.wait(lk, [this] {
                return activeCalls_.load(std::memory_order_acquire) == 0;
            });
        }

        /* 3) 获取可用于析构线程的 JNIEnv（可能非创建线程） */
        qjsasync::JniEnvGuard guard(jvm_);
        JNIEnv *env = guard.valid() ? guard.get() : nullptr;

        /* 4) 释放所有 JNI 全局/弱全局引用（先于 JS 释放，避免回调悬空） */
        releaseJavaRefs(env);

        /* 5) 释放所有 JS 引用：句柄表（必须在 FreeContext 之前）、
         *    pending promise resolvers、rejection records、
         *    然后子 context（逆序）、主 context，最后 runtime */
        /* 句柄表先清：其中 JSValue 归属各 context，晚于 FreeContext 会 use-after-free */
        purgeAllRefs();
        {
            std::lock_guard<std::mutex> lk(promiseMutex_);
            for (auto &kv : promises_) {
                JS_FreeValue(kv.second.ctx, kv.second.resolve);
                JS_FreeValue(kv.second.ctx, kv.second.reject);
                JS_FreeValue(kv.second.ctx, kv.second.promise);
            }
            promises_.clear();
        }
        {
            /* 释放尚未投递的异步结果中携带的 Java 全局引用 */
            std::lock_guard<std::mutex> lk(resolutionMutex_);
            while (!resolutions_.empty()) {
                auto &r = resolutions_.front();
                if (r.objectRef && env) env->DeleteGlobalRef(r.objectRef);
                resolutions_.pop();
            }
        }
        {
            std::lock_guard<std::mutex> lk(rejectionMutex_);
            while (!rejections_.empty()) {
                auto &r = rejections_.front();
                JS_FreeValue(r.ctx, r.promise);
                JS_FreeValue(r.ctx, r.reason);
                rejections_.pop();
            }
        }
        {
            std::lock_guard<std::mutex> lk(ctxMutex_);
            for (auto it = contexts_.rbegin(); it != contexts_.rend(); ++it) {
                JS_FreeContext(*it);
            }
            contexts_.clear();
            ctxMeta_.clear();
            main_ = nullptr;
        }
        {
            std::lock_guard<std::mutex> lk(interruptMutex_);
            qjs_interrupt_free(rt_, interruptState_);
            interruptState_ = nullptr;
        }
        if (rt_) { JS_FreeRuntime(rt_); rt_ = nullptr; }
    }

    QuickJSIsolate(const QuickJSIsolate &) = delete;
    QuickJSIsolate &operator=(const QuickJSIsolate &) = delete;

    /* ---- 并发屏障：所有 JNI 入口必须先 beginCall，成功才继续 ---- */
    bool beginCall() const {
        std::lock_guard<std::mutex> lk(callMutex_);
        if (!alive_.load(std::memory_order_acquire)) return false;
        activeCalls_.fetch_add(1, std::memory_order_acq_rel);
        return true;
    }
    void endCall() const {
        activeCalls_.fetch_sub(1, std::memory_order_acq_rel);
        std::lock_guard<std::mutex> lk(callMutex_);
        destroyCv_.notify_all();
    }
    bool alive() const { return alive_.load(std::memory_order_acquire); }

    /* ---- 基本访问 ---- */
    JSRuntime *runtime() const { return rt_; }
    JSContext *mainContext() const { return main_; }

    /* context 归属校验：拒绝跨 isolate 的野指针 */
    bool ownsContext(JSContext *ctx) const {
        if (!ctx) return false;
        std::lock_guard<std::mutex> lk(ctxMutex_);
        for (auto *c : contexts_) if (c == ctx) return true;
        return false;
    }

    /* ---- context 生命周期 ---- */
    JSContext *createSubContext() {
        std::lock_guard<std::mutex> lk(ctxMutex_);
        if (!alive_.load(std::memory_order_acquire) || !rt_) return nullptr;
        JSContext *child = JS_NewContext(rt_);
        if (!child) return nullptr;
        auto *meta = new(std::nothrow) IsolateContextMeta();
        if (!meta) { JS_FreeContext(child); return nullptr; }
        meta->rt = rt_; meta->ctx = child; meta->isMain = false;
        JS_SetContextOpaque(child, meta);
        ctxMeta_[child].reset(meta);
        contexts_.push_back(child);
        return child;
    }

    /* 创建子 context 的安全入口：先持 execMutex_ 再进 createSubContext。
       JS_NewContext(rt_) 会读写 runtime 全局共享状态（atom/class 表、内存池等），
       必须与正在 execMutex_ 内 pump/JS 执行的线程严格串行，否则并发创建子 context
       时两个线程同时操作 runtime → __js_malloc 堆破坏 → SIGSEGV。
       锁序 exec → ctx，与 destroySubContextSafe / 句柄操作一致，不反转。 */
    JSContext *createSubContextSafe() {
        std::lock_guard<std::recursive_mutex> exec(execMutex_);
        return createSubContext();
    }

    /* 单独销毁子 context（主 context 不可单独销毁）。
       返回 true 表示销毁；false 表示句柄非法或是主 context。 */
    bool destroySubContext(JSContext *ctx) {
        std::lock_guard<std::mutex> lk(ctxMutex_);
        if (!ctx || ctx == main_) return false;
        for (auto it = contexts_.begin(); it != contexts_.end(); ++it) {
            if (*it == ctx) {
                /* 解绑该 context 的回调（弱引用），避免悬空 */
                unbindCallbacksOfLocked(ctx);
                /* 释放该 context 的 pending promise / rejection 记录 */
                purgeContextRecordsLocked(ctx);
                /* 必须先释放该 context 的 JS 句柄，否则 FreeContext 后 JSValue 悬空。
                   锁序约定：调用方 destroySubContextSafe 已持 execMutex_，此处只拿 refMutex_ */
                purgeRefsOf(ctx);
                JS_FreeContext(ctx);
                ctxMeta_.erase(ctx);
                contexts_.erase(it);
                return true;
            }
        }
        return false;
    }

    /* 销毁子 context 的安全入口：先持 execMutex_ 再进 destroySubContext，
       统一全局锁序 exec → ctx → ref，避免与句柄操作（exec → ctx → ref）反转死锁。 */
    bool destroySubContextSafe(JSContext *ctx) {
        std::lock_guard<std::recursive_mutex> exec(execMutex_);
        return destroySubContext(ctx);
    }

    /* ---- 超时 / 中断（runtime 级，所有 context 共享） ---- */
    void setEvaluationTimeout(int64_t ms) {
        std::lock_guard<std::mutex> lk(interruptMutex_);
        timeoutMs_ = ms > 0 ? ms : 0;
    }
    void requestInterrupt() {
        if (!alive_.load(std::memory_order_acquire)) return;
        std::lock_guard<std::mutex> lk(interruptMutex_);
        qjs_interrupt_request(interruptState_);
    }
    bool interrupted() const {
        std::lock_guard<std::mutex> lk(interruptMutex_);
        return qjs_interrupt_fired(interruptState_) != 0;
    }

    /* 执行前准备：校准栈基线 + 重置中断标志并设置本次超时 deadline。
       若已通过 setExecDeadline 设置绝对 deadline（单调毫秒），则改为设置
       「距该绝对时刻的剩余预算」——这样一次长 JNI 调用内的连续 job / 死循环
       都会被同一个全局 deadline 约束，而不是每个 job 重置一个全新超时窗口。
       预算耗尽（<=0）时给 1ms 让 interrupt handler 立即触发，绝不静默放宽为「禁用超时」。 */
    void prepareExecution() {
        if (rt_) JS_UpdateStackTop(rt_);
        std::lock_guard<std::mutex> lk(interruptMutex_);
        int64_t budget = timeoutMs_;
        if (execDeadlineAbsMs_ > 0) {
            int64_t remaining = execDeadlineAbsMs_ - qjs_now_monotonic_ms();
            budget = remaining > 0 ? remaining : 1; /* <=0 时立即触发中断 */
        }
        qjs_interrupt_reset(interruptState_, budget);
    }

    /* 设置本次批量泵送的执行预算（相对毫秒，0=清除）。
       Java 侧 System.nanoTime() 与 CLOCK_MONOTONIC 基准点不同，故只传相对预算，
       这里换算成 C 层单调时基的绝对 deadline。需在随后的 pumpJobs 调用序列期间
       保持有效；由 pumpUntilBudget 在同一 execMutex_ 临界区内设置并 RAII 清理。 */
    void setExecBudget(int64_t budgetMs) {
        execDeadlineAbsMs_ = budgetMs > 0 ? qjs_now_monotonic_ms() + budgetMs : 0;
    }

    /* ---- 求值（异步：只 JS_Eval，不泵 job） ----
       返回 0 成功；-1 JS 异常（err 填充）；-2 中断；-3 非法参数 */
    int evaluateAsync(JSContext *ctx, const char *src, size_t len,
                      const char *fileName, qjsasync::JSExceptionInfo *err) {
        if (!ctx || !src || !ownsContext(ctx)) return -3;
        /* 串行化 JS 执行；recursive 允许 Java 回调重入 native（深度交互） */
        std::lock_guard<std::recursive_mutex> exec(execMutex_);
        prepareExecution();
        JSValue r = JS_Eval(ctx, src, len, fileName ? fileName : "unknown.js",
                            JS_EVAL_TYPE_GLOBAL);
        if (JS_IsException(r)) {
            JS_FreeValue(ctx, r);
            bool itr = interrupted();
            if (err) *err = qjsasync::getJSException(ctx, itr);
            else qjsasync::getJSException(ctx, itr); /* 必须清理异常 */
            return itr ? -2 : -1;
        }
        JS_FreeValue(ctx, r);
        return 0;
    }

    /* ---- 求值并返回值（数据直通）----
       返回 0 成功（outValue 为 Java 对象局部引用，调用方负责 DeleteLocalRef）；
       -1 JS 异常；-2 中断；-3 非法参数 */
    int evaluateValue(JSContext *ctx, const char *src, size_t len,
                      const char *fileName, JNIEnv *env,
                      jobject *outValue, qjsasync::JSExceptionInfo *err) {
        if (!ctx || !src || !env || !ownsContext(ctx)) return -3;
        if (outValue) *outValue = nullptr;
        std::lock_guard<std::recursive_mutex> exec(execMutex_);
        prepareExecution();
        JSValue r = JS_Eval(ctx, src, len, fileName ? fileName : "unknown.js",
                            JS_EVAL_TYPE_GLOBAL);
        if (JS_IsException(r)) {
            bool itr = interrupted();
            if (err) *err = qjsasync::getJSException(ctx, itr);
            else qjsasync::getJSException(ctx, itr);
            return itr ? -2 : -1;
        }
        if (outValue) *outValue = jsValueToJava(env, ctx, r);
        JS_FreeValue(ctx, r);
        return 0;
    }

    /* ---- 调用 JS 全局函数（互调传参）：参数逐项 Java→JS 直传，返回 JS→Java ----
       返回码同 evaluateValue。 */
    int callFunction(JSContext *ctx, const char *funcName, jobjectArray jArgs,
                     JNIEnv *env, jobject *outValue, qjsasync::JSExceptionInfo *err) {
        if (!ctx || !funcName || !env || !ownsContext(ctx)) return -3;
        if (outValue) *outValue = nullptr;
        std::lock_guard<std::recursive_mutex> exec(execMutex_);
        prepareExecution();
        JSValue global = JS_GetGlobalObject(ctx);

        /* 支持点路径：obj.method / a.b.method —— 逐段取属性，最后一段为函数，
           其父对象作为 this（贴近业务 globalThis.__JS_SPIDER__.home() 用法）。 */
        JSValue fn = JS_UNDEFINED;
        JSValue thisObj = global; /* 默认 this = global */
        bool thisOwned = false;   /* thisObj 是否为本函数新增的引用，需要 Free */
        {
            std::string path(funcName);
            std::vector<std::string> segs;
            size_t start = 0;
            while (true) {
                size_t dot = path.find('.', start);
                segs.push_back(path.substr(start, dot == std::string::npos ? std::string::npos : dot - start));
                if (dot == std::string::npos) break;
                start = dot + 1;
            }
            JSValue cur = JS_DupValue(ctx, global);
            for (size_t i = 0; i < segs.size(); ++i) {
                if (segs[i].empty()) { JS_FreeValue(ctx, cur); cur = JS_UNDEFINED; break; }
                JSValue next = JS_GetPropertyStr(ctx, cur, segs[i].c_str());
                if (JS_IsException(next)) { qjsasync::getJSException(ctx, false); JS_FreeValue(ctx, cur); cur = JS_EXCEPTION; break; }
                if (i + 1 == segs.size()) { /* 末段是函数 */
                    JS_FreeValue(ctx, cur);
                    cur = next; /* cur 现在持有函数引用 */
                    break;
                }
                JS_FreeValue(ctx, cur);
                cur = next; /* 中间段：父对象，稍后作为 this */
            }
            if (JS_IsException(cur)) { fn = JS_EXCEPTION; }
            else if (segs.size() > 1) {
                /* 重新解析以取得父对象作为 this */
                JSValue holder = JS_DupValue(ctx, global);
                for (size_t i = 0; i + 1 < segs.size(); ++i) {
                    JSValue next = JS_GetPropertyStr(ctx, holder, segs[i].c_str());
                    JS_FreeValue(ctx, holder);
                    holder = next;
                }
                thisObj = holder; thisOwned = true;
                fn = cur;
            } else {
                fn = cur; /* 单段函数，this = global */
            }
        }
        if (JS_IsException(fn) || !JS_IsFunction(ctx, fn)) {
            if (JS_IsException(fn)) qjsasync::getJSException(ctx, false);
            JS_FreeValue(ctx, fn);
            if (thisOwned) JS_FreeValue(ctx, thisObj);
            JS_FreeValue(ctx, global);
            if (err) err->message = std::string("JS function not found: ") + funcName;
            return -1;
        }
        jsize argc = jArgs ? env->GetArrayLength(jArgs) : 0;
        if (argc > 1024) argc = 1024; /* 防御性上限 */
        std::vector<JSValue> argv;
        argv.reserve((size_t)argc);
        for (jsize i = 0; i < argc; ++i) {
            jobject e = env->GetObjectArrayElement(jArgs, i);
            JSValue jv = javaObjectToJSValue(env, ctx, e);
            argv.push_back(jv);
            if (e) env->DeleteLocalRef(e);
            if (env->ExceptionCheck()) env->ExceptionClear();
        }
        JSValue r = JS_Call(ctx, fn, thisObj, (int)argv.size(), argv.empty() ? nullptr : argv.data());
        for (auto &v : argv) JS_FreeValue(ctx, v);
        JS_FreeValue(ctx, fn);
        if (thisOwned) JS_FreeValue(ctx, thisObj);
        JS_FreeValue(ctx, global);
        if (JS_IsException(r)) {
            bool itr = interrupted();
            if (err) *err = qjsasync::getJSException(ctx, itr);
            else qjsasync::getJSException(ctx, itr);
            return itr ? -2 : -1;
        }
        if (outValue) *outValue = jsValueToJava(env, ctx, r);
        JS_FreeValue(ctx, r);
        return 0;
    }

    /* ---- 全局属性读写（互调）---- */
    int getProperty(JSContext *ctx, const char *name, JNIEnv *env,
                    jobject *outValue, qjsasync::JSExceptionInfo *err) {
        if (!ctx || !name || !env || !ownsContext(ctx)) return -3;
        if (outValue) *outValue = nullptr;
        std::lock_guard<std::recursive_mutex> exec(execMutex_);
        prepareExecution();
        JSValue global = JS_GetGlobalObject(ctx);
        JSValue v = JS_GetPropertyStr(ctx, global, name);
        JS_FreeValue(ctx, global);
        if (JS_IsException(v)) {
            bool itr = interrupted();
            if (err) *err = qjsasync::getJSException(ctx, itr);
            else qjsasync::getJSException(ctx, itr);
            return itr ? -2 : -1;
        }
        if (outValue) *outValue = jsValueToJava(env, ctx, v);
        JS_FreeValue(ctx, v);
        return 0;
    }

    int setProperty(JSContext *ctx, const char *name, jobject jVal,
                    JNIEnv *env, qjsasync::JSExceptionInfo *err) {
        if (!ctx || !name || !env || !ownsContext(ctx)) return -3;
        std::lock_guard<std::recursive_mutex> exec(execMutex_);
        prepareExecution();
        JSValue v = javaObjectToJSValue(env, ctx, jVal);
        JSValue global = JS_GetGlobalObject(ctx);
        /* JS_SetPropertyStr 接管 val 所有权（内部成功即存储、失败即释放），
           调用方不得再 FreeValue，否则双重释放导致悬空对象。 */
        int ok = JS_SetPropertyStr(ctx, global, name, v);
        JS_FreeValue(ctx, global);
        if (ok < 0) {
            bool itr = interrupted();
            if (err) *err = qjsasync::getJSException(ctx, itr);
            else qjsasync::getJSException(ctx, itr);
            return itr ? -2 : -1;
        }
        return 0;
    }

    /* ---- ES 模块加载器桥接（runtime 级，注册一次）---- */
    /* 由 JNI 层在 setModuleLoader 时调用：缓存 ModuleLoader 弱引用与 methodID。
       先前的弱引用安全替换。返回是否成功。 */
    bool setModuleLoaderBridge(JNIEnv *env, jobject loader) {
        if (!env || !loader) return false;
        jclass lc = env->FindClass("com/whl/quickjs/wrapper/ModuleLoader");
        if (!lc || env->ExceptionCheck()) {
            if (env->ExceptionCheck()) env->ExceptionClear();
            return false;
        }
        jmethodID normalize = env->GetMethodID(lc, "moduleNormalizeName",
                                               "(Ljava/lang/String;Ljava/lang/String;)Ljava/lang/String;");
        jmethodID stringCode = env->GetMethodID(lc, "getModuleStringCode", "(Ljava/lang/String;)Ljava/lang/String;");
        jmethodID bytecode = env->GetMethodID(lc, "getModuleBytecode", "(Ljava/lang/String;)[B");
        jmethodID isBytecode = env->GetMethodID(lc, "isBytecodeMode", "()Z");
        env->DeleteLocalRef(lc);
        if (env->ExceptionCheck()) { env->ExceptionClear(); return false; }
        if (!normalize || !stringCode || !bytecode || !isBytecode) return false;

        jweak weak = env->NewWeakGlobalRef(loader);
        if (!weak) return false;
        jclass globalCls = nullptr;
        {
            /* loaderClass 用 ModuleLoader 接口的全局引用（GetMethodID 只需接口类即可） */
            jclass tmp = env->FindClass("com/whl/quickjs/wrapper/ModuleLoader");
            if (tmp && !env->ExceptionCheck()) {
                globalCls = (jclass)env->NewGlobalRef(tmp);
                env->DeleteLocalRef(tmp);
            } else if (env->ExceptionCheck()) env->ExceptionClear();
        }
        std::lock_guard<std::mutex> lk(moduleLoader_.mu);
        if (moduleLoader_.loaderWeak) env->DeleteWeakGlobalRef(moduleLoader_.loaderWeak);
        if (moduleLoader_.loaderClass) env->DeleteGlobalRef(moduleLoader_.loaderClass);
        moduleLoader_.loaderWeak = weak;
        moduleLoader_.loaderClass = globalCls;
        moduleLoader_.normalizeM = normalize;
        moduleLoader_.stringCodeM = stringCode;
        moduleLoader_.bytecodeM = bytecode;
        moduleLoader_.isBytecodeM = isBytecode;
        return true;
    }

    /* C 回调：模块名归一化。返回字符串由 js_malloc 分配，引擎用 js_free 释放。 */
    char *normalizeModule(JSContext *ctx, const char *baseName, const char *moduleName) {
        qjsasync::JniEnvGuard guard(jvm_);
        JNIEnv *env = guard.valid() ? guard.get() : nullptr;
        if (!env) { JS_ThrowInternalError(ctx, "no JNIEnv for module normalization"); return nullptr; }
        jobject loader = nullptr;
        jmethodID normalize = nullptr;
        {
            std::lock_guard<std::mutex> lk(moduleLoader_.mu);
            if (!moduleLoader_.loaderWeak) { JS_ThrowInternalError(ctx, "no ModuleLoader set"); return nullptr; }
            loader = env->NewLocalRef(moduleLoader_.loaderWeak);
            normalize = moduleLoader_.normalizeM;
        }
        if (!loader) { JS_ThrowInternalError(ctx, "ModuleLoader was garbage collected"); return nullptr; }
        jstring base = qjsasync::jsUtf8ToJString(env, baseName ? baseName : "");
        jstring name = qjsasync::jsUtf8ToJString(env, moduleName ? moduleName : "");
        if (!base || !name || env->ExceptionCheck()) {
            if (env->ExceptionCheck()) env->ExceptionClear();
            if (base) env->DeleteLocalRef(base);
            if (name) env->DeleteLocalRef(name);
            env->DeleteLocalRef(loader);
            JS_ThrowInternalError(ctx, "OOM creating module name strings");
            return nullptr;
        }
        jstring result = (jstring)env->CallObjectMethod(loader, normalize, base, name);
        env->DeleteLocalRef(base);
        env->DeleteLocalRef(name);
        env->DeleteLocalRef(loader);
        if (env->ExceptionCheck() || !result) {
            if (env->ExceptionCheck()) env->ExceptionClear();
            if (result) env->DeleteLocalRef(result);
            JS_ThrowInternalError(ctx, "module name normalization failed");
            return nullptr;
        }
        std::string tmp = qjsasync::jstringToJsUtf8(env, (jstring)result);
        if (env->ExceptionCheck()) {
            env->ExceptionClear();
            env->DeleteLocalRef(result);
            JS_ThrowInternalError(ctx, "OOM reading module name");
            return nullptr;
        }
        size_t n = tmp.size() + 1;
        char *ret = (char *)js_malloc(ctx, n);
        if (ret) memcpy(ret, tmp.c_str(), n);
        env->DeleteLocalRef(result);
        if (!ret) JS_ThrowInternalError(ctx, "OOM allocating module name");
        return ret;
    }

    /* C 回调：加载模块（同步）。源码或字节码均由 Java ModuleLoader 提供。 */
    JSModuleDef *loadModule(JSContext *ctx, const char *moduleName, JSValueConst attributes) {
        qjsasync::JniEnvGuard guard(jvm_);
        JNIEnv *env = guard.valid() ? guard.get() : nullptr;
        if (!env) { JS_ThrowInternalError(ctx, "no JNIEnv for module loading"); return nullptr; }
        jobject loader = nullptr;
        jmethodID isBytecode = nullptr, stringCode = nullptr, bytecode = nullptr;
        {
            std::lock_guard<std::mutex> lk(moduleLoader_.mu);
            if (!moduleLoader_.loaderWeak) { JS_ThrowInternalError(ctx, "no ModuleLoader set"); return nullptr; }
            loader = env->NewLocalRef(moduleLoader_.loaderWeak);
            isBytecode = moduleLoader_.isBytecodeM;
            stringCode = moduleLoader_.stringCodeM;
            bytecode = moduleLoader_.bytecodeM;
        }
        if (!loader) { JS_ThrowInternalError(ctx, "ModuleLoader was garbage collected"); return nullptr; }

        jstring arg = qjsasync::jsUtf8ToJString(env, moduleName ? moduleName : "");
        if (!arg || env->ExceptionCheck()) {
            if (env->ExceptionCheck()) env->ExceptionClear();
            env->DeleteLocalRef(loader);
            JS_ThrowInternalError(ctx, "OOM creating module name");
            return nullptr;
        }

        bool useBytecode = env->CallBooleanMethod(loader, isBytecode) != JNI_FALSE;
        if (env->ExceptionCheck()) { env->ExceptionClear(); env->DeleteLocalRef(arg); env->DeleteLocalRef(loader); JS_ThrowInternalError(ctx, "isBytecodeMode threw"); return nullptr; }

        JSModuleDef *m = nullptr;
        if (useBytecode) {
            jbyteArray arr = (jbyteArray)env->CallObjectMethod(loader, bytecode, arg);
            if (env->ExceptionCheck() || !arr) {
                if (env->ExceptionCheck()) env->ExceptionClear();
                env->DeleteLocalRef(arg); env->DeleteLocalRef(loader);
                JS_ThrowInternalError(ctx, "getModuleBytecode returned null");
                return nullptr;
            }
            jsize len = env->GetArrayLength(arr);
            void *buf = env->GetByteArrayElements(arr, nullptr);
            if (!buf || env->ExceptionCheck()) {
                if (env->ExceptionCheck()) env->ExceptionClear();
                if (buf) env->ReleaseByteArrayElements(arr, (jbyte*)buf, JNI_ABORT);
                env->DeleteLocalRef(arr); env->DeleteLocalRef(arg); env->DeleteLocalRef(loader);
                JS_ThrowInternalError(ctx, "OOM reading module bytecode");
                return nullptr;
            }
            bool isJson = hasSuffix(moduleName, ".json") || hasSuffix(moduleName, ".json5");
            int flags = isJson ? 0 : JS_READ_OBJ_BYTECODE;
            JSValue obj = JS_ReadObject(ctx, (const uint8_t*)buf, (size_t)len, flags);
            env->ReleaseByteArrayElements(arr, (jbyte*)buf, JNI_ABORT);
            env->DeleteLocalRef(arr);
            if (JS_IsException(obj)) {
                /* 保留引擎 pending exception，返回 nullptr 让其传播 */
                JS_FreeValue(ctx, obj);
                env->DeleteLocalRef(arg); env->DeleteLocalRef(loader);
                return nullptr;
            }
            if (isJson) {
                m = isolateCreateJsonModule(ctx, moduleName, obj);
            } else {
                if (JS_ResolveModule(ctx, obj)) {
                    JS_FreeValue(ctx, obj);
                    env->DeleteLocalRef(arg); env->DeleteLocalRef(loader);
                    return nullptr;
                }
                js_module_set_import_meta(ctx, obj, 0, 0, moduleName);
                m = (JSModuleDef *)JS_VALUE_GET_PTR(obj);
                JS_FreeValue(ctx, obj);
            }
        } else {
            jstring code = (jstring)env->CallObjectMethod(loader, stringCode, arg);
            if (env->ExceptionCheck() || !code) {
                if (env->ExceptionCheck()) env->ExceptionClear();
                env->DeleteLocalRef(arg); env->DeleteLocalRef(loader);
                JS_ThrowInternalError(ctx, "getModuleStringCode returned null");
                return nullptr;
            }
            /* 精准转换（方向2）：模块源码可能含中文/emoji，必须 UTF-16->标准 UTF-8。 */
            std::string script = qjsasync::jstringToJsUtf8(env, (jstring)code);
            if (env->ExceptionCheck()) {
                env->ExceptionClear();
                env->DeleteLocalRef(code); env->DeleteLocalRef(arg); env->DeleteLocalRef(loader);
                JS_ThrowInternalError(ctx, "OOM reading module source");
                return nullptr;
            }
            size_t slen = script.size();
            int jsonKind = isolateModuleTestJson(ctx, attributes);
            bool isJson = hasSuffix(moduleName, ".json") || jsonKind > 0;
            if (isJson) {
                int flags = (jsonKind == 2) ? JS_PARSE_JSON_EXT : 0;
                JSValue val = JS_ParseJSON2(ctx, script.c_str(), slen, moduleName, flags);
                env->DeleteLocalRef(code);
                if (JS_IsException(val)) {
                    JS_FreeValue(ctx, val);
                    env->DeleteLocalRef(arg); env->DeleteLocalRef(loader);
                    return nullptr;
                }
                m = isolateCreateJsonModule(ctx, moduleName, val);
            } else {
                JSValue fn = JS_Eval(ctx, script.c_str(), slen, moduleName,
                                     JS_EVAL_TYPE_MODULE | JS_EVAL_FLAG_COMPILE_ONLY);
                env->DeleteLocalRef(code);
                if (JS_IsException(fn)) {
                    JS_FreeValue(ctx, fn);
                    env->DeleteLocalRef(arg); env->DeleteLocalRef(loader);
                    return nullptr;
                }
                m = (JSModuleDef *)JS_VALUE_GET_PTR(fn);
                JS_FreeValue(ctx, fn);
            }
        }
        env->DeleteLocalRef(arg);
        env->DeleteLocalRef(loader);
        return m;
    }

    /* C 回调入口（runtime 级注册一次）：从 runtime opaque 反查 isolate 后转发。 */
    static char *cModuleNormalize(JSContext *ctx, const char *baseName,
                                  const char *moduleName, void *opaque) {
        auto *iso = static_cast<QuickJSIsolate *>(JS_GetRuntimeOpaque(JS_GetRuntime(ctx)));
        return iso ? iso->normalizeModule(ctx, baseName, moduleName) : nullptr;
    }
    static JSModuleDef *cModuleLoad(JSContext *ctx, const char *moduleName,
                                    void *opaque, JSValueConst attributes) {
        auto *iso = static_cast<QuickJSIsolate *>(JS_GetRuntimeOpaque(JS_GetRuntime(ctx)));
        return iso ? iso->loadModule(ctx, moduleName, attributes) : nullptr;
    }

    /* 模块 import attributes 检查：只接受 type（对齐同步框架 js_module_check_attributes）。 */
    static int checkModuleAttributes(JSContext *ctx, void *opaque, JSValueConst attributes) {
        JSPropertyEnum *tab = nullptr;
        uint32_t i, len = 0;
        if (JS_GetOwnPropertyNames(ctx, &tab, &len, attributes,
                                   JS_GPN_ENUM_ONLY | JS_GPN_STRING_MASK)) return -1;
        int ret = 0;
        for (i = 0; i < len; i++) {
            size_t cstrLen = 0;
            const char *cstr = JS_AtomToCStringLen(ctx, &cstrLen, tab[i].atom);
            if (!cstr) { ret = -1; break; }
            if (!(cstrLen == 4 && !memcmp(cstr, "type", cstrLen))) {
                JS_ThrowTypeError(ctx, "import attribute '%s' is not supported", cstr);
                ret = -1;
            }
            JS_FreeCString(ctx, cstr);
            if (ret) break;
        }
        JS_FreePropertyEnum(ctx, tab, len);
        return ret;
    }

    /* ---- 运行时操作（runtime 级）---- */
    void setMemoryLimit(int64_t bytes) { if (rt_) JS_SetMemoryLimit(rt_, bytes > 0 ? (size_t)bytes : 0); }
    void setMaxStackSize(int bytes)     { if (rt_) JS_SetMaxStackSize(rt_, bytes > 0 ? (size_t)bytes : 0); }
    void runGC()                        { if (rt_) JS_RunGC(rt_); }
    int64_t getMemoryUsedSize() {
        if (!rt_) return 0;
        JSMemoryUsage usage;
        JS_ComputeMemoryUsage(rt_, &usage);
        return (int64_t)usage.memory_used_size;
    }
    void dumpMemoryUsage(const char *fileName) {
        if (!rt_) return;
        JSMemoryUsage stats;
        JS_ComputeMemoryUsage(rt_, &stats);
        if (!fileName) { JS_DumpMemoryUsage(stdout, &stats, rt_); return; }
        FILE *f = fopen(fileName, "w");
        if (!f) return;
        JS_DumpMemoryUsage(f, &stats, rt_);
        fclose(f);
    }
    void setEnableStackTrace(bool enable) { enableStackTrace_.store(enable, std::memory_order_relaxed); }
    bool enableStackTrace() const { return enableStackTrace_.load(std::memory_order_relaxed); }

    /* ---- 编译 / 字节码（context 级）----
       isModule=true 用 JS_EVAL_TYPE_MODULE。JSON 文件按 JS_ParseJSON2 编译。 */
    int compile(JSContext *ctx, const char *src, size_t len, const char *fileName,
                bool isModule, JNIEnv *env, jbyteArray *out, qjsasync::JSExceptionInfo *err) {
        if (!ctx || !src || !env || !out || !ownsContext(ctx)) return -3;
        *out = nullptr;
        std::lock_guard<std::recursive_mutex> exec(execMutex_);
        bool isJson = hasSuffix(fileName, ".json") || hasSuffix(fileName, ".json5");
        bool isJson5 = hasSuffix(fileName, ".json5");
        int evalFlags = JS_EVAL_FLAG_COMPILE_ONLY | (isModule ? JS_EVAL_TYPE_MODULE : JS_EVAL_TYPE_GLOBAL);
        JSValue compiled;
        if (isJson) {
            compiled = JS_ParseJSON2(ctx, src, len, fileName, isJson5 ? JS_PARSE_JSON_EXT : 0);
        } else {
            compiled = JS_Eval(ctx, src, len, fileName, evalFlags);
        }
        if (JS_IsException(compiled)) {
            bool itr = interrupted();
            if (err) *err = qjsasync::getJSException(ctx, itr);
            else qjsasync::getJSException(ctx, itr);
            return itr ? -2 : -1;
        }
        size_t bufLen = 0;
        int flags = isJson ? 0 : JS_WRITE_OBJ_BYTECODE;
        uint8_t *buffer = JS_WriteObject(ctx, &bufLen, compiled, flags);
        JS_FreeValue(ctx, compiled);
        if (!buffer || bufLen == 0) {
            if (buffer) js_free(ctx, buffer);
            if (err) err->message = "failed to serialize bytecode";
            return -1;
        }
        jbyteArray result = env->NewByteArray((jsize)bufLen);
        if (!result || env->ExceptionCheck()) {
            if (env->ExceptionCheck()) env->ExceptionClear();
            js_free(ctx, buffer);
            if (err) err->message = "OOM allocating bytecode array";
            return -1;
        }
        env->SetByteArrayRegion(result, 0, (jsize)bufLen, (const jbyte*)buffer);
        js_free(ctx, buffer);
        if (env->ExceptionCheck()) {
            env->ExceptionClear();
            env->DeleteLocalRef(result);
            if (err) err->message = "failed to copy bytecode";
            return -1;
        }
        *out = result; /* 调用方负责 DeleteLocalRef */
        return 0;
    }

    /* 执行字节码：JS_ReadObject + JS_ResolveModule + JS_EvalFunction。 */
    int execute(JSContext *ctx, const uint8_t *buf, size_t len, JNIEnv *env,
                jobject *outValue, qjsasync::JSExceptionInfo *err) {
        if (!ctx || !buf || !env || !ownsContext(ctx)) return -3;
        if (outValue) *outValue = nullptr;
        std::lock_guard<std::recursive_mutex> exec(execMutex_);
        prepareExecution();
        JSValue obj = JS_ReadObject(ctx, buf, len, JS_READ_OBJ_BYTECODE);
        if (JS_IsException(obj)) {
            /* 可能是由 compile(JSON) 生成的普通序列化对象（flags=0 写入），
               清掉异常后按普通对象再试一次；两次都失败才报错。 */
            qjsasync::getJSException(ctx, interrupted());
            obj = JS_ReadObject(ctx, buf, len, 0);
        }
        if (JS_IsException(obj)) {
            bool itr = interrupted();
            if (err) *err = qjsasync::getJSException(ctx, itr);
            else qjsasync::getJSException(ctx, itr);
            return itr ? -2 : -1;
        }
        if (JS_IsObject(obj)) {
            /* 普通序列化对象（如 compile(JSON) 产物）：这类字节码的设计用途是供
               ModuleLoader 的 bytecode 模式消费（create_json_module），并非 execute。
               这里仍转成 Java 值返回（不崩溃），但注意其内部属性 atom 未注册，
               key 可能不准确；正确的 JSON 字节码消费方式见 evaluateModule + ModuleLoader。 */
            if (outValue) *outValue = jsValueToJava(env, ctx, obj);
            JS_FreeValue(ctx, obj);
            return 0;
        }
        /* bytecode function：先解析依赖再执行。 */
        if (JS_ResolveModule(ctx, obj)) {
            JS_FreeValue(ctx, obj);
            bool itr = interrupted();
            if (err) *err = qjsasync::getJSException(ctx, itr);
            else qjsasync::getJSException(ctx, itr);
            return itr ? -2 : -1;
        }
        JSValue r = JS_EvalFunction(ctx, obj);
        if (JS_IsException(r)) {
            JS_FreeValue(ctx, r);
            bool itr = interrupted();
            if (err) *err = qjsasync::getJSException(ctx, itr);
            else qjsasync::getJSException(ctx, itr);
            return itr ? -2 : -1;
        }
        if (outValue) *outValue = jsValueToJava(env, ctx, r);
        JS_FreeValue(ctx, r);
        return 0;
    }

    /* 以 ES 模块方式求值（触发 ModuleLoader 回调）。 */
    int evaluateModule(JSContext *ctx, const char *src, size_t len, const char *name,
                       JNIEnv *env, jobject *outValue, qjsasync::JSExceptionInfo *err) {
        if (!ctx || !src || !env || !ownsContext(ctx)) return -3;
        if (outValue) *outValue = nullptr;
        std::lock_guard<std::recursive_mutex> exec(execMutex_);
        prepareExecution();
        JSValue r = JS_Eval(ctx, src, len, name ? name : "unknown.js", JS_EVAL_TYPE_MODULE);
        if (JS_IsException(r)) {
            bool itr = interrupted();
            if (err) *err = qjsasync::getJSException(ctx, itr);
            else qjsasync::getJSException(ctx, itr);
            return itr ? -2 : -1;
        }
        if (outValue) *outValue = jsValueToJava(env, ctx, r);
        JS_FreeValue(ctx, r);
        return 0;
    }

    /* ---- 事件循环单步 ----
       返回 0 成功（jobsDone 填充）；-1 JS 异常；-2 中断；-3 非法参数 */
    int pumpJobs(JSContext *ctx, int maxJobs, int *jobsDone,
                 qjsasync::JSExceptionInfo *err) {
        if (!ctx || !ownsContext(ctx)) return -3;
        std::lock_guard<std::recursive_mutex> exec(execMutex_);
        if (jobsDone) *jobsDone = 0;
        prepareExecution();
        /* 先投递 Java 侧已完成的异步结果（在 JS 线程调用 resolver） */
        flushResolutions(ctx, err);
        /* flush 中 resolver 抛错：中断/超时归为 -2（正常退出），真 JS 错误归为 -1 */
        if (err && !err->message.empty()) return err->interrupted ? -2 : -1;

        int done = 0;
        for (int i = 0; i < maxJobs; ++i) {
            JSContext *jobCtx = nullptr;
            int r = JS_ExecutePendingJob(rt_, &jobCtx);
            if (r < 0) {
                bool itr = interrupted();
                if (err) *err = qjsasync::getJSException(jobCtx ? jobCtx : ctx, itr);
                else qjsasync::getJSException(jobCtx ? jobCtx : ctx, itr);
                return itr ? -2 : -1;
            }
            if (r == 0) break;
            ++done;
        }
        if (jobsDone) *jobsDone = done;
        /* 泵完检查未处理的 Promise 拒绝。
           中断/超时时，job 内的死循环被 interrupt handler 打断会抛 InternalError: interrupted，
           QuickJS 将其转成该 Promise 的 rejection 而非让 JS_ExecutePendingJob 返回 <0，
           因此会走到这里。此时 fired 标志为 1：应作为「中断退出」(-2) 上报，
           不能伪装成普通 JS 错误 (-1)，否则 deadline 加固形同虚设且污染上层事务。 */
        if (takeUnhandledRejection(ctx, err)) {
            return interrupted() ? -2 : -1;
        }
        return 0;
    }

    /* ---- Promise rejection 追踪（由引擎回调写入） ---- */
    void onRejection(JSContext *ctx, JSValueConst promise, JSValueConst reason, JS_BOOL isHandled) {
        std::lock_guard<std::mutex> lk(rejectionMutex_);
        if (!isHandled) {
            while (rejections_.size() >= kMaxRejections) {
                auto &f = rejections_.front();
                JS_FreeValue(f.ctx, f.promise);
                JS_FreeValue(f.ctx, f.reason);
                rejections_.pop();
            }
            RejectRecord rec;
            rec.ctx = ctx;
            rec.promise = JS_DupValue(ctx, promise);
            rec.reason = JS_DupValue(ctx, reason);
            rejections_.push(std::move(rec));
        } else {
            std::queue<RejectRecord> remaining;
            bool found = false;
            while (!rejections_.empty()) {
                auto &f = rejections_.front();
                if (!found && f.ctx == ctx && JS_SameValue(ctx, f.promise, promise)) {
                    JS_FreeValue(f.ctx, f.promise);
                    JS_FreeValue(f.ctx, f.reason);
                    found = true;
                } else {
                    remaining.push(std::move(f));
                }
                rejections_.pop();
            }
            rejections_.swap(remaining);
        }
    }

    bool takeUnhandledRejection(JSContext *ctx, qjsasync::JSExceptionInfo *err) {
        RejectRecord rec;
        {
            std::lock_guard<std::mutex> lk(rejectionMutex_);
            while (!rejections_.empty()) {
                auto f = std::move(rejections_.front());
                rejections_.pop();
                if (f.ctx == ctx) { rec = std::move(f); break; }
                JS_FreeValue(f.ctx, f.promise);
                JS_FreeValue(f.ctx, f.reason);
            }
        }
        if (!rec.ctx) return false;
        if (err) *err = qjsasync::getJSException(rec.ctx, false);
        /* 用 reason 覆盖信息（更准确）。
           异常链路修复（用户要求「JS 代码错误报告位置而不是崩溃」）：
           若 reason 是 Error 对象，必须提取其 name/message/stack——stack 含
           file:line:col 源码位置。旧实现仅 JS_ToCString(reason) 得到 "Error: msg"，
           丢失位置，导致 async 内错误无法定位。非 Error（throw 字符串/数字）安全回退。 */
        if (err) {
            JSContext *c = rec.ctx;
            if (JS_IsError(c, rec.reason)) {
                err->isError = true;
                JSValue vName = JS_GetPropertyStr(c, rec.reason, "name");
                JSValue vMsg  = JS_GetPropertyStr(c, rec.reason, "message");
                JSValue vStack = JS_GetPropertyStr(c, rec.reason, "stack");
                const char *sName = JS_ToCString(c, vName);
                const char *sMsg  = JS_ToCString(c, vMsg);
                const char *sStack = JS_ToCString(c, vStack);
                if (sName && *sName) err->name = sName;
                if (sMsg && *sMsg) err->message = sMsg;
                if (sStack && *sStack) err->stack = sStack;
                JS_FreeCString(c, sName);
                JS_FreeCString(c, sMsg);
                JS_FreeCString(c, sStack);
                JS_FreeValue(c, vName);
                JS_FreeValue(c, vMsg);
                JS_FreeValue(c, vStack);
            } else {
                const char *m = JS_ToCString(c, rec.reason);
                if (m) { err->message = m; JS_FreeCString(c, m); }
            }
        }
        JS_FreeValue(rec.ctx, rec.promise);
        JS_FreeValue(rec.ctx, rec.reason);
        return true;
    }

    /* ---- JS→Java 回调桥 ---- */
    /* 注册回调：native 仅持有 Java 回调对象的弱全局引用；返回 id（>0）。 */
    int32_t registerCallback(JSContext *ctx, JNIEnv *env, jobject callback) {
        if (!ctx || !env || !callback || !ownsContext(ctx)) return 0;
        jweak weak = env->NewWeakGlobalRef(callback);
        if (!weak) return 0;
        int32_t id;
        {
            std::lock_guard<std::mutex> lk(callbackMutex_);
            id = nextCallbackId_++;
            JsCallbackBinding b;
            b.weak = weak; b.ctx = ctx; b.valid = true;
            callbacks_[id] = std::move(b);
        }
        /* 在该 context 的 meta 中记录 id */
        {
            std::lock_guard<std::mutex> lk(ctxMutex_);
            auto it = ctxMeta_.find(ctx);
            if (it != ctxMeta_.end() && it->second) it->second->callbackIds.push_back(id);
        }
        /* 在 JS global 上创建宿主函数：func_data[0] = id */
        JSValue fn = makeHostFunction(ctx, id);
        if (JS_IsException(fn)) {
            qjsasync::getJSException(ctx, false); /* 清理 */
            unregisterCallback(id);
            return 0;
        }
        JSValue global = JS_GetGlobalObject(ctx);
        /* 用函数名 hostCallback_<id> 注册，Java 侧通过该名取得并 setProperty */
        std::string name = "hostCallback_" + std::to_string(id);
        int ok = JS_DefinePropertyValueStr(ctx, global, name.c_str(), fn,
                                          JS_PROP_C_W_E);
        JS_FreeValue(ctx, global);
        if (ok < 0) { JS_FreeValue(ctx, fn); unregisterCallback(id); return 0; }
        /* fn 的所有权已交给 global，不 Free */
        return id;
    }

    /* 具名回调注册：把 Java 回调绑定为 JS global 上指定名称的函数（函数/类/注解注入的基础）。
       同名重复注册会覆盖旧函数；旧弱引用安全解绑。返回 id（>0）。 */
    int32_t registerCallbackNamed(JSContext *ctx, JNIEnv *env, const char *name,
                                  jobject callback, int32_t *replacedId = nullptr,
                                  const std::vector<uint8_t> &refMask = {}) {
        if (!ctx || !env || !callback || !name || !*name || !ownsContext(ctx)) return 0;
        if (replacedId) *replacedId = 0;
        /* 查询同名是否已存在：遍历 meta 记录的 id，读取其注册名。
           修复（方向1 死锁）：原先在 callbackMutex_ 持锁状态下调用
           unregisterCallback（内部再次 lock callbackMutex_，非递归互斥量）
           → 同名重注册时自死锁。这里改为先在锁内找出 oldId，释放锁后再解绑。 */
        std::string wanted(name);
        int32_t oldIdToReplace = 0;
        {
            std::lock_guard<std::mutex> lk(ctxMutex_);
            auto it = ctxMeta_.find(ctx);
            if (it != ctxMeta_.end() && it->second) {
                for (int32_t oldId : it->second->callbackIds) {
                    std::lock_guard<std::mutex> clk(callbackMutex_);
                    auto cit = callbacks_.find(oldId);
                    if (cit != callbacks_.end() && cit->second.valid &&
                        cit->second.name == wanted) {
                        oldIdToReplace = oldId;
                        break;
                    }
                }
            }
        }
        if (oldIdToReplace) {
            if (replacedId) *replacedId = oldIdToReplace;
            unregisterCallback(oldIdToReplace); /* 锁已释放，安全 */
        }
        jweak weak = env->NewWeakGlobalRef(callback);
        if (!weak) return 0;
        int32_t id;
        {
            std::lock_guard<std::mutex> lk(callbackMutex_);
            id = nextCallbackId_++;
            JsCallbackBinding b;
            b.weak = weak; b.ctx = ctx; b.valid = true; b.name = wanted;
            b.refMask = refMask; /* 句柄形参掩码：true 位置以 JSRef 句柄传给 Java */
            callbacks_[id] = std::move(b);
        }
        {
            std::lock_guard<std::mutex> lk(ctxMutex_);
            auto it = ctxMeta_.find(ctx);
            if (it != ctxMeta_.end() && it->second) it->second->callbackIds.push_back(id);
        }
        JSValue fn = makeHostFunction(ctx, id);
        if (JS_IsException(fn)) {
            qjsasync::getJSException(ctx, false);
            unregisterCallback(id);
            return 0;
        }
        JSValue global = JS_GetGlobalObject(ctx);
        int ok = JS_DefinePropertyValueStr(ctx, global, name, fn, JS_PROP_C_W_E);
        JS_FreeValue(ctx, global);
        if (ok < 0) { JS_FreeValue(ctx, fn); unregisterCallback(id); return 0; }
        return id;
    }

    /* 解绑单个回调：删除弱引用（需 JNIEnv）。 */
    void unregisterCallback(int32_t id) {
        jweak weak = nullptr;
        {
            std::lock_guard<std::mutex> lk(callbackMutex_);
            auto it = callbacks_.find(id);
            if (it == callbacks_.end()) return;
            weak = it->second.weak;
            it->second.valid = false;
            callbacks_.erase(it);
        }
        if (weak) {
            qjsasync::JniEnvGuard guard(jvm_);
            if (guard.valid()) guard.get()->DeleteWeakGlobalRef(weak);
        }
    }

    /* 供 JNI 层调用 Java 回调：返回 Java 的返回值（局部引用，调用方负责释放），
       或 nullptr 表示已抛 Java/JS 异常。
       修复：dispatchCallback 属于 QuickJSIsolate（Java 对象），不是 JSCallFunction。
       通过 javaIsolateWeak_ 提升出 isolate 调用，Java 层再从 callbacks map 分发。 */
    jobject invokeCallback(int32_t id, JSContext *ctx, int argc, JSValueConst *argv,
                           JNIEnv *env, bool *asyncResult, bool *threw = nullptr) {
        *asyncResult = false;
        if (threw) *threw = false;
        if (!env) { if (threw) *threw = true; return nullptr; }
        /* 读取回调绑定：存活检测 + 形参句柄掩码（锁内拷贝，锁外使用） */
        std::vector<uint8_t> refMask;
        {
            std::lock_guard<std::mutex> lk(callbackMutex_);
            auto it = callbacks_.find(id);
            if (it == callbacks_.end() || !it->second.valid) {
                JS_ThrowTypeError(ctx, "Java callback is no longer registered");
                if (threw) *threw = true;
                return nullptr;
            }
            refMask = it->second.refMask;
        }
        bool hasRefArgs = !refMask.empty();
        jobject iso = env->NewLocalRef(javaIsolateWeak_);
        if (!iso) {
            JS_ThrowTypeError(ctx, "Java isolate was garbage collected");
            if (threw) *threw = true;
            return nullptr;
        }
        jclass cls = env->GetObjectClass(iso);
        /* 额外传 contextHandle，使 Java 回调能在当前调用 context 创建 Promise/互调。
           有句柄形参时走带 long[] 的签名，Java 侧把句柄 wrap 成 JSRef 对象。 */
        jmethodID mid = env->GetMethodID(cls, "dispatchCallback",
                                         hasRefArgs
                                           ? "(IJ[Ljava/lang/Object;[J)Ljava/lang/Object;"
                                           : "(IJ[Ljava/lang/Object;)Ljava/lang/Object;");
        if (!mid || env->ExceptionCheck()) {
            env->ExceptionClear();
            env->DeleteLocalRef(cls);
            env->DeleteLocalRef(iso);
            JS_ThrowInternalError(ctx, "dispatchCallback method not found");
            if (threw) *threw = true;
            return nullptr;
        }
        jobjectArray args = env->NewObjectArray(argc, findObjectClass(env), nullptr);
        jlongArray refHandles = hasRefArgs ? env->NewLongArray(argc) : nullptr;
        if (!args || env->ExceptionCheck() || (hasRefArgs && !refHandles)) {
            env->ExceptionClear();
            if (args) env->DeleteLocalRef(args);
            if (refHandles) env->DeleteLocalRef(refHandles);
            env->DeleteLocalRef(cls);
            env->DeleteLocalRef(iso);
            JS_ThrowInternalError(ctx, "failed to allocate callback arguments");
            if (threw) *threw = true;
            return nullptr;
        }
        /* 本次调用为 Java 侧 retain 的句柄（回调返回后统一释放，杜绝泄露）。 */
        std::vector<int64_t> owned;
        for (int i = 0; i < argc; ++i) {
            bool wantRef = hasRefArgs && (size_t)i < refMask.size() && refMask[i];
            if (wantRef) {
                /* 复杂类型 retain 成句柄；基础类型即使掩码为 true 也退化为值直通 */
                JSValueConst a = argv[i];
                if (JS_IsObject(a) || JS_IsFunction(ctx, a)) {
                    int64_t h = retainRef(ctx, a);
                    if (h) {
                        jlong jh = (jlong)h;
                        env->SetLongArrayRegion(refHandles, i, 1, &jh);
                        owned.push_back(h);
                        continue; /* args[i] 保持 null，Java 侧用句柄构造 JSRef */
                    }
                }
                /* retain 失败/基础类型：掩码置 0，回退值直通 */
                if (refHandles) { jlong zero = 0; env->SetLongArrayRegion(refHandles, i, 1, &zero); }
            }
            jobject a = jsValueToJava(env, ctx, argv[i]);
            if (a) { env->SetObjectArrayElement(args, i, a); env->DeleteLocalRef(a); }
            if (env->ExceptionCheck()) { env->ExceptionClear(); break; }
        }
        jobject result = hasRefArgs
            ? env->CallObjectMethod(iso, mid, id, (jlong)ctx, args, refHandles)
            : env->CallObjectMethod(iso, mid, id, (jlong)ctx, args);
        env->DeleteLocalRef(args);
        if (refHandles) env->DeleteLocalRef(refHandles);
        env->DeleteLocalRef(cls);
        env->DeleteLocalRef(iso);
        /* 无论 Java 回调成功或抛异常，句柄都由 native 兜底释放（幂等），铁律：零泄露。 */
        for (int64_t h : owned) releaseRef(h);
        if (env->ExceptionCheck()) {
            /* 方向1：透过来的 Java 异常必须完整捕获并精准报告。
               提取「类名: message + 前若干栈帧」转成 JS Error，让 JS 侧能定位
               到 Java 抛出的位置；不吞异常、不跨 JNI 边界传播原始对象。 */
            jthrowable jt = env->ExceptionOccurred();
            env->ExceptionClear();
            std::string msg = qjsasync::describeJavaThrowable(env, jt, 12);
            if (jt) env->DeleteLocalRef(jt);
            JS_ThrowInternalError(ctx, "%s", msg.c_str());
            if (threw) *threw = true;
            return nullptr;
        }
        if (threw) *threw = false; /* Java 正常返回（含 null/void） */
        return result; /* 调用方负责 DeleteLocalRef；null 表示 Java 返回 void/null */
    }

    /* ---- Java→JS 异步结果投递（跨线程安全） ---- */
    int64_t createPendingPromise(JSContext *ctx) {
        if (!ctx || !ownsContext(ctx)) return 0;
        JSValue resolving[2] = { JS_UNDEFINED, JS_UNDEFINED };
        JSValue promise = JS_NewPromiseCapability(ctx, resolving);
        if (JS_IsException(promise)) {
            qjsasync::getJSException(ctx, false);
            return 0;
        }
        int64_t handle;
        {
            std::lock_guard<std::mutex> lk(promiseMutex_);
            handle = nextPromiseId_++;
            PendingPromiseRecord rec;
            rec.ctx = ctx; rec.resolve = resolving[0]; rec.reject = resolving[1];
            rec.promise = JS_DupValue(ctx, promise); /* 持有 Promise 本体，供真 Promise 返回 */
            promises_[handle] = std::move(rec);
        }
        JS_FreeValue(ctx, promise); /* 本地引用让出；record 内 dup 仍持有 */
        return handle;
    }

    /* 取出 handle 对应的 JS Promise 本体（dup 引用，调用方负责释放）。 */
    JSValue promiseValueForHandle(int64_t handle) {
        std::lock_guard<std::mutex> lk(promiseMutex_);
        auto it = promises_.find(handle);
        if (it == promises_.end()) return JS_UNDEFINED;
        return JS_DupValue(it->second.ctx, it->second.promise);
    }

    void enqueueResolution(int64_t handle, int kind, bool boolean,
                           double number, const std::string &text,
                           jobject objectRef = nullptr) {
        PendingResolution r;
        r.handle = handle; r.kind = kind; r.boolean = boolean;
        r.number = number; r.text = text; r.objectRef = objectRef;
        std::lock_guard<std::mutex> lk(resolutionMutex_);
        resolutions_.push(std::move(r));
    }

    /* ===== JSValue 句柄引用表（Java 侧 JSObject/JSArray/JSFunction/JSPromise 的后端）=====
     * 每个方法内部自持 execMutex_（recursive_mutex，可安全嵌套），确保 JS_DupValue/
     * JS_FreeValue 在 JS 线程执行。JNI 入口可用 execLock() 包住整段复合 JS 操作。
     * 全链路锁序恒为 exec → ctx → ref，杜绝反转死锁。
     */
    std::unique_lock<std::recursive_mutex> execLock() {
        return std::unique_lock<std::recursive_mutex>(execMutex_);
    }

    /* 把一个 JSValue 收进引用表并 dup 持有，返回单调递增句柄（0=失败）。 */
    int64_t retainRef(JSContext *ctx, JSValueConst v) {
        std::lock_guard<std::recursive_mutex> exec(execMutex_);
        if (!ctx || !ownsContext(ctx) || JS_IsException(v)) return 0;
        JSValue dup = JS_DupValue(ctx, v);
        if (JS_IsException(dup)) return 0;
        int64_t h = 0;
        {
            std::lock_guard<std::mutex> lk(refMutex_);
            h = nextRefId_++;
            JSValueRefRecord rec;
            rec.ctx = ctx; rec.value = dup;
            refs_[h] = std::move(rec);
        }
        return h;
    }

    /* 取出句柄对应的 JSValue（借用引用，禁止 Free；调用方在 execMutex_ 内使用）。
       ctxOut 返回其真实归属 context（JSValue 禁止跨 context 使用）。 */
    JSValue lookupRef(int64_t h, JSContext **ctxOut = nullptr) {
        std::lock_guard<std::recursive_mutex> exec(execMutex_);
        std::lock_guard<std::mutex> lk(refMutex_);
        auto it = refs_.find(h);
        if (it == refs_.end()) return JS_UNDEFINED;
        if (ctxOut) *ctxOut = it->second.ctx;
        return it->second.value; /* 借用：调用方不得 JS_FreeValue */
    }

    /* 句柄是否存在且归属指定 context（供跨 context 隔离校验）。 */
    bool ownsRef(int64_t h, JSContext *ctx) {
        std::lock_guard<std::recursive_mutex> exec(execMutex_);
        std::lock_guard<std::mutex> lk(refMutex_);
        auto it = refs_.find(h);
        return it != refs_.end() && it->second.ctx == ctx;
    }

    /* 复制句柄：借用源句柄的 JSValue 再 retain 一份独立引用，返回新句柄（0=失败）。
       供 setTimeout 等"回调返回后仍需长期持有 JSFunction"的场景转移所有权：
       native 回调返回会兜底 release 传入句柄，dup 出的新句柄由 Java 侧 Timer 用完后 close。 */
    int64_t dupRef(int64_t h) {
        std::lock_guard<std::recursive_mutex> exec(execMutex_);
        JSContext *ctx = nullptr;
        JSValue v = lookupRef(h, &ctx);
        if (!ctx || JS_IsUndefined(v) || JS_IsException(v)) return 0;
        return retainRef(ctx, v);
    }

    /* 释放单个句柄（幂等）：JS_FreeValue 后立即从表移除，杜绝重复释放。 */
    void releaseRef(int64_t h) {
        std::lock_guard<std::recursive_mutex> exec(execMutex_);
        JSValueRefRecord rec;
        {
            std::lock_guard<std::mutex> lk(refMutex_);
            auto it = refs_.find(h);
            if (it == refs_.end()) return; /* 幂等 */
            rec = std::move(it->second);
            refs_.erase(it);
        }
        JS_FreeValue(rec.ctx, rec.value);
    }

    /* 清空引用表：析构与 reset 时调用。 */
    void purgeAllRefs() {
        std::lock_guard<std::recursive_mutex> exec(execMutex_);
        std::vector<JSValueRefRecord> all;
        {
            std::lock_guard<std::mutex> lk(refMutex_);
            all.reserve(refs_.size());
            for (auto &kv : refs_) all.push_back(std::move(kv.second));
            refs_.clear();
        }
        for (auto &rec : all) JS_FreeValue(rec.ctx, rec.value);
    }

    /* 仅释放属于指定 context 的句柄：destroySubContext 必须先调用，
       否则 context 被 Free 后表中 JSValue 悬空。 */
    void purgeRefsOf(JSContext *ctx) {
        std::lock_guard<std::recursive_mutex> exec(execMutex_);
        std::vector<JSValueRefRecord> doomed;
        {
            std::lock_guard<std::mutex> lk(refMutex_);
            for (auto it = refs_.begin(); it != refs_.end();) {
                if (it->second.ctx == ctx) {
                    doomed.push_back(std::move(it->second));
                    it = refs_.erase(it);
                } else ++it;
            }
        }
        for (auto &rec : doomed) JS_FreeValue(rec.ctx, rec.value);
    }

    /* ===== 句柄复合操作 =====
     * 统一模式：lookupRef 借用 JSValue → 在 execLock 内操作 → 结果 retainRef 成新句柄。
     * 所有 err 出参在成功时清空；失败返回 -1（JS 异常）/ -2（中断）/ -3（非法句柄）。
     * 类型码（与 Java JSRef.TYPE_* 一致）：
     *   0 undefined 1 null 2 bool 3 number 4 string 5 object 6 array 7 function 8 promise 9 other */

    int refTypeOf(int64_t h) {
        auto ex = execLock();
        JSContext *ctx = nullptr;
        JSValue v = lookupRef(h, &ctx);
        if (!ctx || JS_IsUndefined(v)) return 0;
        if (JS_IsNull(v)) return 1;
        if (JS_IsBool(v)) return 2;
        if (JS_IsNumber(v)) return 3;
        if (JS_IsString(v)) return 4;
        if (JS_IsArray(ctx, v)) return 6;
        if (JS_IsFunction(ctx, v)) return 7;
        if (JS_IsPromise(ctx, v)) return 8;
        if (JS_IsObject(v)) return 5;
        return 9;
    }

    /* 读属性并 retain 成新句柄。name 用精准 UTF-8（调用方已转好 UTF-8 字节）。 */
    int refGetProp(JNIEnv *env, int64_t h, const char *name,
                   int64_t *outHandle, qjsasync::JSExceptionInfo *err) {
        auto ex = execLock();
        if (outHandle) *outHandle = 0;
        JSContext *ctx = nullptr;
        JSValue v = lookupRef(h, &ctx);
        if (!ctx || !name) { if (err) err->message = "invalid ref handle or property name"; return -3; }
        if (!JS_IsObject(v)) { if (err) err->message = "getProperty on non-object ref"; return -3; }
        JSValue r = JS_GetPropertyStr(ctx, v, name);
        if (JS_IsException(r)) {
            bool itr = interrupted();
            if (err) *err = qjsasync::getJSException(ctx, itr);
            else qjsasync::getJSException(ctx, itr);
            return itr ? -2 : -1;
        }
        *outHandle = retainRef(ctx, r);
        JS_FreeValue(ctx, r);
        if (*outHandle == 0) { if (err) err->message = "failed to retain property value"; return -1; }
        return 0;
    }

    /* 写属性：Java 值经 javaObjectToJSValue 转 JS 值。 */
    int refSetProp(JNIEnv *env, int64_t h, const char *name, jobject jval,
                   qjsasync::JSExceptionInfo *err) {
        auto ex = execLock();
        JSContext *ctx = nullptr;
        JSValue v = lookupRef(h, &ctx);
        if (!ctx || !name) { if (err) err->message = "invalid ref handle or property name"; return -3; }
        if (!JS_IsObject(v)) { if (err) err->message = "setProperty on non-object ref"; return -3; }
        JSValue jv = javaObjectToJSValue(env, ctx, jval);
        if (env->ExceptionCheck()) env->ExceptionClear();
        int rc = JS_SetPropertyStr(ctx, v, name, jv); /* 接管 jv */
        if (rc < 0) {
            bool itr = interrupted();
            if (err) *err = qjsasync::getJSException(ctx, itr);
            else qjsasync::getJSException(ctx, itr);
            return itr ? -2 : -1;
        }
        return 0;
    }

    /* 读数组/类数组元素并 retain 成新句柄。 */
    int refGetElem(JNIEnv *env, int64_t h, int32_t index,
                   int64_t *outHandle, qjsasync::JSExceptionInfo *err) {
        auto ex = execLock();
        if (outHandle) *outHandle = 0;
        JSContext *ctx = nullptr;
        JSValue v = lookupRef(h, &ctx);
        if (!ctx || index < 0) { if (err) err->message = "invalid ref handle or index"; return -3; }
        if (!JS_IsObject(v)) { if (err) err->message = "getElement on non-object ref"; return -3; }
        JSValue r = JS_GetPropertyUint32(ctx, v, (uint32_t)index);
        if (JS_IsException(r)) {
            bool itr = interrupted();
            if (err) *err = qjsasync::getJSException(ctx, itr);
            else qjsasync::getJSException(ctx, itr);
            return itr ? -2 : -1;
        }
        *outHandle = retainRef(ctx, r);
        JS_FreeValue(ctx, r);
        if (*outHandle == 0) { if (err) err->message = "failed to retain element value"; return -1; }
        return 0;
    }

    /* 写数组/类数组元素。 */
    int refSetElem(JNIEnv *env, int64_t h, int32_t index, jobject jval,
                   qjsasync::JSExceptionInfo *err) {
        auto ex = execLock();
        JSContext *ctx = nullptr;
        JSValue v = lookupRef(h, &ctx);
        if (!ctx || index < 0) { if (err) err->message = "invalid ref handle or index"; return -3; }
        if (!JS_IsObject(v)) { if (err) err->message = "setElement on non-object ref"; return -3; }
        JSValue jv = javaObjectToJSValue(env, ctx, jval);
        if (env->ExceptionCheck()) env->ExceptionClear();
        int rc = JS_SetPropertyUint32(ctx, v, (uint32_t)index, jv);
        if (rc < 0) {
            bool itr = interrupted();
            if (err) *err = qjsasync::getJSException(ctx, itr);
            else qjsasync::getJSException(ctx, itr);
            return itr ? -2 : -1;
        }
        return 0;
    }

    /* 读取 length 属性（数组/字符串/类数组）。返回 -1 表示错误（err 填充）。 */
    int refLength(int64_t h, qjsasync::JSExceptionInfo *err) {
        auto ex = execLock();
        JSContext *ctx = nullptr;
        JSValue v = lookupRef(h, &ctx);
        if (!ctx) { if (err) err->message = "invalid ref handle"; return -1; }
        JSValue lv = JS_GetPropertyStr(ctx, v, "length");
        if (JS_IsException(lv)) {
            bool itr = interrupted();
            if (err) *err = qjsasync::getJSException(ctx, itr);
            else qjsasync::getJSException(ctx, itr);
            return -1;
        }
        uint32_t len = 0;
        JS_ToUint32(ctx, &len, lv);  /* 失败时 len 保持 0 */
        JS_FreeValue(ctx, lv);
        if (err) err->message.clear();
        return (int)len;
    }

    /* 调用句柄指向的 JS 函数，参数逐项转 JS，返回值 retain 成新句柄。
       thisHandle=0 表示 this=undefined；否则用该句柄对象作为 this（obj.method 语义）。 */
    int refCall(JNIEnv *env, int64_t h, int64_t thisHandle, jobjectArray jArgs,
                int64_t *outHandle, qjsasync::JSExceptionInfo *err) {
        auto ex = execLock();
        if (outHandle) *outHandle = 0;
        JSContext *ctx = nullptr;
        JSValue fn = lookupRef(h, &ctx);
        if (!ctx) { if (err) err->message = "invalid ref handle"; return -3; }
        prepareExecution();
        if (!JS_IsFunction(ctx, fn)) { if (err) err->message = "ref is not a function"; return -3; }
        /* this：默认 undefined；显式句柄必须同 context 且存在 */
        JSValue thisVal = JS_UNDEFINED;
        if (thisHandle != 0) {
            JSContext *tctx = nullptr;
            JSValue tv = lookupRef(thisHandle, &tctx);
            if (!tctx || tctx != ctx) {
                if (err) err->message = "this ref does not belong to function's context";
                return -3;
            }
            thisVal = tv;
        }
        jsize argc = jArgs ? env->GetArrayLength(jArgs) : 0;
        if (argc > 1024) argc = 1024;
        std::vector<JSValue> argv;
        argv.reserve((size_t)argc);
        for (jsize i = 0; i < argc; ++i) {
            jobject e = env->GetObjectArrayElement(jArgs, i);
            argv.push_back(javaObjectToJSValue(env, ctx, e));
            if (e) env->DeleteLocalRef(e);
            if (env->ExceptionCheck()) env->ExceptionClear();
        }
        JSValue r = JS_Call(ctx, fn, thisVal, (int)argv.size(), argv.empty() ? nullptr : argv.data());
        for (auto &a : argv) JS_FreeValue(ctx, a);
        if (JS_IsException(r)) {
            bool itr = interrupted();
            if (err) *err = qjsasync::getJSException(ctx, itr);
            else qjsasync::getJSException(ctx, itr);
            return itr ? -2 : -1;
        }
        *outHandle = retainRef(ctx, r);
        JS_FreeValue(ctx, r);
        if (*outHandle == 0) { if (err) err->message = "failed to retain call result"; return -1; }
        return 0;
    }

    /* Promise 状态：0=pending 1=fulfilled 2=rejected；非 Promise 或非法句柄返回 -1。 */
    int refPromiseState(int64_t h) {
        auto ex = execLock();
        JSContext *ctx = nullptr;
        JSValue v = lookupRef(h, &ctx);
        if (!ctx || !JS_IsPromise(ctx, v)) return -1;
        return (int)JS_PromiseState(ctx, v);
    }

    /* 取 Promise 的 settled 结果（fulfilled 的 value / rejected 的 reason）并 retain 成句柄。 */
    int refPromiseResult(int64_t h, int64_t *outHandle, qjsasync::JSExceptionInfo *err) {
        auto ex = execLock();
        if (outHandle) *outHandle = 0;
        JSContext *ctx = nullptr;
        JSValue v = lookupRef(h, &ctx);
        if (!ctx || !JS_IsPromise(ctx, v)) {
            if (err) err->message = "ref is not a promise";
            return -3;
        }
        JSPromiseStateEnum st = JS_PromiseState(ctx, v);
        if (st == JS_PROMISE_PENDING) {
            if (err) err->message = "promise is still pending";
            return -1;
        }
        JSValue r = JS_PromiseResult(ctx, v);
        if (JS_IsException(r)) {
            bool itr = interrupted();
            if (err) *err = qjsasync::getJSException(ctx, itr);
            else qjsasync::getJSException(ctx, itr);
            return itr ? -2 : -1;
        }
        *outHandle = retainRef(ctx, r);
        JS_FreeValue(ctx, r);
        if (*outHandle == 0) { if (err) err->message = "failed to retain promise result"; return -1; }
        return 0;
    }

    /* 把句柄导出为 Java 值（数据直通，retain 语义不变）。 */
    int refToJava(JNIEnv *env, int64_t h, jobject *outValue, qjsasync::JSExceptionInfo *err) {
        auto ex = execLock();
        if (outValue) *outValue = nullptr;
        JSContext *ctx = nullptr;
        JSValue v = lookupRef(h, &ctx);
        if (!ctx) { if (err) err->message = "invalid ref handle"; return -3; }
        *outValue = jsValueToJava(env, ctx, v);
        if (env->ExceptionCheck()) env->ExceptionClear();
        return 0;
    }

    /* 求值脚本并把结果 retain 成句柄（对齐 evaluateValue 但保留 JSValue 引用）。 */
    int64_t refEval(JNIEnv *env, JSContext *ctx, const char *src, size_t len,
                    const char *fileName, qjsasync::JSExceptionInfo *err) {
        auto ex = execLock();
        if (!ctx || !src || !ownsContext(ctx)) {
            if (err) err->message = "invalid context handle"; return 0;
        }
        prepareExecution();
        JSValue r = JS_Eval(ctx, src, len, fileName ? fileName : "unknown.js", JS_EVAL_TYPE_GLOBAL);
        if (JS_IsException(r)) {
            bool itr = interrupted();
            if (err) *err = qjsasync::getJSException(ctx, itr);
            else qjsasync::getJSException(ctx, itr);
            return 0;
        }
        int64_t h = retainRef(ctx, r);
        JS_FreeValue(ctx, r);
        if (h == 0 && err) err->message = "failed to retain eval result";
        return h;
    }

    /* 把 Java 值转成 JS 值并 retain 成句柄（JSObject/JSArray 从 Java 数据构造）。 */
    int64_t refFromJava(JNIEnv *env, JSContext *ctx, jobject jval,
                        qjsasync::JSExceptionInfo *err) {
        auto ex = execLock();
        if (!ctx || !ownsContext(ctx)) {
            if (err) err->message = "invalid context handle"; return 0;
        }
        JSValue v = javaObjectToJSValue(env, ctx, jval);
        if (env->ExceptionCheck()) env->ExceptionClear();
        if (JS_IsException(v)) {
            bool itr = interrupted();
            if (err) *err = qjsasync::getJSException(ctx, itr);
            else qjsasync::getJSException(ctx, itr);
            return 0;
        }
        int64_t h = retainRef(ctx, v);
        JS_FreeValue(ctx, v);
        if (h == 0 && err) err->message = "failed to retain java value";
        return h;
    }

    /* 新建空对象/数组句柄（对齐 JS_NewObject / JS_NewArray）。 */
    int64_t refNewObject(JSContext *ctx) {
        auto ex = execLock();
        if (!ctx || !ownsContext(ctx)) return 0;
        JSValue o = JS_NewObject(ctx);
        int64_t h = retainRef(ctx, o);
        JS_FreeValue(ctx, o);
        return h;
    }
    int64_t refNewArray(JSContext *ctx) {
        auto ex = execLock();
        if (!ctx || !ownsContext(ctx)) return 0;
        JSValue a = JS_NewArray(ctx);
        int64_t h = retainRef(ctx, a);
        JS_FreeValue(ctx, a);
        return h;
    }

    /* 删除属性，返回是否存在该属性（JS_DeleteProperty 的布尔语义）。 */
    int refDeleteProp(JNIEnv *env, int64_t h, const char *name,
                      bool *outDeleted, qjsasync::JSExceptionInfo *err) {
        auto ex = execLock();
        if (outDeleted) *outDeleted = false;
        JSContext *ctx = nullptr;
        JSValue v = lookupRef(h, &ctx);
        if (!ctx || !name) { if (err) err->message = "invalid ref handle or name"; return -3; }
        if (!JS_IsObject(v)) { if (err) err->message = "deleteProperty on non-object ref"; return -3; }
        JSAtom atom = JS_NewAtom(ctx, name);
        int rc = JS_DeleteProperty(ctx, v, atom, 0);
        JS_FreeAtom(ctx, atom);
        if (rc < 0) {
            bool itr = interrupted();
            if (err) *err = qjsasync::getJSException(ctx, itr);
            else qjsasync::getJSException(ctx, itr);
            return itr ? -2 : -1;
        }
        /* 本 QuickJS 版本 JS_DeleteProperty 返回 int：1=删除成功，0=属性不可删除 */
        if (outDeleted) *outDeleted = (rc != 0);
        return 0;
    }

    /* ---- Java 桥接所需的 class 引用（由 JNI 层设置/释放） ---- */
    void setPendingPromiseClass(JNIEnv *env, jclass cls) {
        if (pendingPromiseClass_ && env) env->DeleteGlobalRef(pendingPromiseClass_);
        pendingPromiseClass_ = (cls && env) ? (jclass)env->NewGlobalRef(cls) : nullptr;
    }
    jclass pendingPromiseClass() const { return pendingPromiseClass_; }

    /* 读取 Java PendingPromise 对象的 handle（getHandle():J）。 */
    int64_t pendingPromiseHandleOf(JNIEnv *env, jobject obj) {
        if (!env || !obj || !pendingPromiseClass_) return 0;
        jmethodID m = env->GetMethodID(pendingPromiseClass_, "getHandle", "()J");
        if (!m || env->ExceptionCheck()) { env->ExceptionClear(); return 0; }
        return (int64_t)env->CallLongMethod(obj, m);
    }

private:
    explicit QuickJSIsolate(JavaVM *jvm) : jvm_(jvm) {}

    bool init(jobject javaIsolate) {
        rt_ = JS_NewRuntime();
        if (!rt_) return false;
        /* runtime opaque 指向 isolate，供 C 回调/tracker 反查（tracker 另有 opaque 参数） */
        JS_SetRuntimeOpaque(rt_, this);
        interruptState_ = qjs_interrupt_install(rt_);
        JS_SetHostPromiseRejectionTracker(rt_, &QuickJSIsolate::promiseRejectionTracker, this);
        /* ES 模块加载回调挂在 runtime 上：只需注册一次，父/子 context 全共享。
           实际 ModuleLoader 尚可能未注入；回调内部对空 loader 安全报错。 */
        JS_SetModuleLoaderFunc2(rt_,
                &QuickJSIsolate::cModuleNormalize,
                &QuickJSIsolate::cModuleLoad,
                &QuickJSIsolate::checkModuleAttributes,
                nullptr);

        main_ = JS_NewContext(rt_);
        if (!main_) {
            qjs_interrupt_free(rt_, interruptState_);
            interruptState_ = nullptr;
            JS_FreeRuntime(rt_); rt_ = nullptr;
            return false;
        }
        auto *meta = new(std::nothrow) IsolateContextMeta();
        if (!meta) {
            JS_FreeContext(main_); main_ = nullptr;
            qjs_interrupt_free(rt_, interruptState_);
            interruptState_ = nullptr;
            JS_FreeRuntime(rt_); rt_ = nullptr;
            return false;
        }
        meta->rt = rt_; meta->ctx = main_; meta->isMain = true;
        JS_SetContextOpaque(main_, meta);
        ctxMeta_[main_].reset(meta);
        contexts_.push_back(main_);

        if (jvm_) {
            qjsasync::JniEnvGuard guard(jvm_);
            JNIEnv *env = guard.valid() ? guard.get() : nullptr;
            if (env && javaIsolate) javaIsolateWeak_ = env->NewWeakGlobalRef(javaIsolate);
        }
        return true;
    }

    void releaseJavaRefs(JNIEnv *env) {
        if (env) {
            if (javaIsolateWeak_) { env->DeleteWeakGlobalRef(javaIsolateWeak_); javaIsolateWeak_ = nullptr; }
            if (pendingPromiseClass_) { env->DeleteGlobalRef(pendingPromiseClass_); pendingPromiseClass_ = nullptr; }
        }
        /* 若拿不到 JNIEnv（极端情况），弱引用随 JVM 退出回收，不导致 C++ 崩溃 */
        {
            std::lock_guard<std::mutex> lk(callbackMutex_);
            for (auto &kv : callbacks_) {
                /* 无 env 时不能 DeleteWeakGlobalRef；留待 JVM 回收 */
                if (env && kv.second.weak) env->DeleteWeakGlobalRef(kv.second.weak);
                kv.second.weak = nullptr;
            }
            callbacks_.clear();
        }
        {
            std::lock_guard<std::mutex> lk(moduleLoader_.mu);
            if (env && moduleLoader_.loaderWeak) env->DeleteWeakGlobalRef(moduleLoader_.loaderWeak);
            if (env && moduleLoader_.loaderClass) env->DeleteGlobalRef(moduleLoader_.loaderClass);
            moduleLoader_.loaderWeak = nullptr;
            moduleLoader_.loaderClass = nullptr;
        }
    }

    void unbindCallbacksOfLocked(JSContext *ctx) {
        std::lock_guard<std::mutex> lk(callbackMutex_);
        qjsasync::JniEnvGuard guard(jvm_);
        JNIEnv *env = guard.valid() ? guard.get() : nullptr;
        for (auto it = callbacks_.begin(); it != callbacks_.end();) {
            if (it->second.ctx == ctx) {
                if (env && it->second.weak) env->DeleteWeakGlobalRef(it->second.weak);
                it = callbacks_.erase(it);
            } else ++it;
        }
    }

    void purgeContextRecordsLocked(JSContext *ctx) {
        {
            std::lock_guard<std::mutex> lk(promiseMutex_);
            for (auto it = promises_.begin(); it != promises_.end();) {
                if (it->second.ctx == ctx) {
                    JS_FreeValue(ctx, it->second.resolve);
                    JS_FreeValue(ctx, it->second.reject);
                    JS_FreeValue(ctx, it->second.promise);
                    it = promises_.erase(it);
                } else ++it;
            }
        }
        {
            std::lock_guard<std::mutex> lk(rejectionMutex_);
            std::queue<RejectRecord> remaining;
            while (!rejections_.empty()) {
                auto f = std::move(rejections_.front()); rejections_.pop();
                if (f.ctx == ctx) {
                    JS_FreeValue(f.ctx, f.promise); JS_FreeValue(f.ctx, f.reason);
                } else remaining.push(std::move(f));
            }
            rejections_.swap(remaining);
        }
    }

    /* 在 JS 线程把 Java 异步结果投递给 Promise resolver。 */
    void flushResolutions(JSContext *ctx, qjsasync::JSExceptionInfo *err) {
        std::queue<PendingResolution> pending;
        {
            std::lock_guard<std::mutex> lk(resolutionMutex_);
            pending.swap(resolutions_);
        }
        qjsasync::JniEnvGuard guard(jvm_);
        JNIEnv *env = guard.valid() ? guard.get() : nullptr;
        while (!pending.empty()) {
            auto r = std::move(pending.front()); pending.pop();
            std::shared_ptr<PendingPromiseRecord> rec;
            {
                std::lock_guard<std::mutex> lk(promiseMutex_);
                auto it = promises_.find(r.handle);
                if (it == promises_.end()) {
                    /* record 已不存在（context 销毁/重复 resolve）：释放可能的全局引用 */
                    if (r.objectRef && env) env->DeleteGlobalRef(r.objectRef);
                    continue;
                }
                /* 复制记录后从表移除，避免 resolver 重入时重复处理 */
                rec = std::make_shared<PendingPromiseRecord>(std::move(it->second));
                promises_.erase(it);
            }
            JSContext *target = rec->ctx ? rec->ctx : ctx;
            JSValue arg = JS_UNDEFINED;
            switch (r.kind) {
                case 0: arg = JS_UNDEFINED; break;
                case 1: arg = JS_NULL; break;
                case 2: arg = JS_NewBool(target, r.boolean); break;
                case 3: arg = JS_NewFloat64(target, r.number); break;
                case 4: arg = JS_NewString(target, r.text.c_str()); break;
                case 5: arg = JS_NewString(target, r.text.c_str()); break;
                case 6: /* Java 对象真值直通 */
                    if (env && r.objectRef) {
                        arg = javaObjectToJSValue(env, target, r.objectRef);
                        env->DeleteGlobalRef(r.objectRef);
                        r.objectRef = nullptr;
                        if (env->ExceptionCheck()) env->ExceptionClear();
                    } else arg = JS_UNDEFINED;
                    break;
                default: arg = JS_UNDEFINED; break;
            }
            JSValue resolver = (r.kind == 5) ? rec->reject : rec->resolve;
            if (!JS_IsUndefined(resolver)) {
                JSValue ret = JS_Call(target, resolver, JS_UNDEFINED, 1, &arg);
                if (JS_IsException(ret)) {
                    bool itr = interrupted();
                    if (err) *err = qjsasync::getJSException(target, itr);
                    else qjsasync::getJSException(target, itr);
                }
                JS_FreeValue(target, ret);
            }
            /* 释放 resolving funcs 与 Promise 本体（record 已移出表，所有权在此） */
            JS_FreeValue(target, rec->resolve);
            JS_FreeValue(target, rec->reject);
            JS_FreeValue(target, rec->promise);
            JS_FreeValue(target, arg);
            if (r.objectRef && env) env->DeleteGlobalRef(r.objectRef);
        }
    }

    /* C 函数：JS 调用 hostCallback_<id> 时进入，回调 Java。 */
    static JSValue jsHostCallback(JSContext *ctx, JSValueConst this_val,
                                  int argc, JSValueConst *argv,
                                  int magic, JSValue *func_data) {
        (void)this_val; (void)magic;
        auto *iso = static_cast<QuickJSIsolate *>(
            JS_GetRuntimeOpaque(JS_GetRuntime(ctx)));
        if (!iso) return JS_ThrowInternalError(ctx, "isolate unavailable");
        int32_t id = 0;
        if (JS_ToInt32(ctx, &id, func_data[0]) < 0) return JS_EXCEPTION;
        qjsasync::JniEnvGuard guard(iso->jvm_);
        JNIEnv *env = guard.valid() ? guard.get() : nullptr;
        if (!env) return JS_ThrowInternalError(ctx, "JNIEnv unavailable");

        bool async = false;
        bool threw = false;
        jobject result = iso->invokeCallback(id, ctx, argc, argv, env, &async, &threw);
        if (threw) return JS_EXCEPTION; /* Java 回调抛异常，invokeCallback 已转成 JS Error */
        /* Java 回调正常返回：result 可能为 null（void/返回 null）→ JS null，不能当异常。 */
        if (!result) return JS_NULL;

        /* 判断 Java 返回值是否为 PendingPromise（异步完成）。
           Java 侧 createPromise(ctx) 已登记 Promise 本体并持有 handle；
           这里读出该 handle，返回对应的【真 JS Promise】，使 JS 侧 await
           真正挂起，待 Java 后台 resolve 后由 pump 投递结果恢复。 */
        if (iso->pendingPromiseClass_ &&
            env->IsInstanceOf(result, iso->pendingPromiseClass_)) {
            int64_t handle = iso->pendingPromiseHandleOf(env, result);
            env->DeleteLocalRef(result);
            if (!handle) return JS_ThrowInternalError(ctx, "invalid pending promise handle");
            JSValue p = iso->promiseValueForHandle(handle);
            if (JS_IsUndefined(p))
                return JS_ThrowInternalError(ctx, "pending promise record not found");
            return p; /* 真 Promise，JS 侧可 await */
        }
        JSValue out = javaObjectToJSValue(env, ctx, result);
        env->DeleteLocalRef(result);
        return out;
    }

    JSValue makeHostFunction(JSContext *ctx, int32_t id) {
        JSValue data[1] = { JS_NewInt32(ctx, id) };
        JSValue fn = JS_NewCFunctionData(ctx, &QuickJSIsolate::jsHostCallback,
                                        /*length*/1, /*magic*/0, /*data_len*/1, data);
        JS_FreeValue(ctx, data[0]);
        return fn;
    }

    static void promiseRejectionTracker(JSContext *ctx, JSValueConst promise,
                                        JSValueConst reason, JS_BOOL isHandled, void *opaque) {
        auto *iso = static_cast<QuickJSIsolate *>(opaque);
        if (iso) iso->onRejection(ctx, promise, reason, isHandled);
    }

    /* ---- JNI/JS 值转换（完整数据直通：基础类型 + 对象/数组/字节 + 递归嵌套） ----
       铁律：所有 JNI 局部引用配对 DeleteLocalRef；所有 JSValue 配对 JS_FreeValue；
       递归设置深度上限防止栈溢出；循环引用不追踪（按值拷贝语义，超出即拒绝）。 */
    static constexpr int kMaxConvertDepth = 64;

    static jclass findObjectClass(JNIEnv *env) {
        static jclass cached = nullptr; /* 进程级缓存，稳定类引用 */
        if (!cached) {
            jclass c = env->FindClass("java/lang/Object");
            if (c) cached = (jclass)env->NewGlobalRef(c);
        }
        return cached;
    }

    /* boxed 数字：整数保留 int/long 语义，浮点用 double */
    static jobject boxNumber(JNIEnv *env, JSValueConst v) {
        jclass c = nullptr;
        jmethodID m = nullptr;
        if (JS_VALUE_GET_NORM_TAG(v) == JS_TAG_INT) {
            c = env->FindClass("java/lang/Integer");
            m = c ? env->GetStaticMethodID(c, "valueOf", "(I)Ljava/lang/Integer;") : nullptr;
            jobject o = (m && !env->ExceptionCheck())
                ? env->CallStaticObjectMethod(c, m, (jint)JS_VALUE_GET_INT(v)) : nullptr;
            if (c) env->DeleteLocalRef(c);
            return o;
        }
        c = env->FindClass("java/lang/Double");
        m = c ? env->GetStaticMethodID(c, "valueOf", "(D)Ljava/lang/Double;") : nullptr;
        jobject o = (m && !env->ExceptionCheck())
            ? env->CallStaticObjectMethod(c, m, JS_VALUE_GET_FLOAT64(v)) : nullptr;
        if (c) env->DeleteLocalRef(c);
        return o;
    }

    static jobject jsValueToJava(JNIEnv *env, JSContext *ctx, JSValueConst v, int depth = 0) {
        if (depth > kMaxConvertDepth) return nullptr;
        if (env->ExceptionCheck()) env->ExceptionClear();
        switch (JS_VALUE_GET_NORM_TAG(v)) {
            case JS_TAG_INT:
            case JS_TAG_FLOAT64:
                return boxNumber(env, v);
            case JS_TAG_BOOL: {
                jclass c = env->FindClass("java/lang/Boolean");
                jmethodID m = c ? env->GetStaticMethodID(c, "valueOf", "(Z)Ljava/lang/Boolean;") : nullptr;
                jobject o = (m && !env->ExceptionCheck())
                    ? env->CallStaticObjectMethod(c, m, JS_VALUE_GET_BOOL(v)) : nullptr;
                if (c) env->DeleteLocalRef(c);
                return o;
            }
            case JS_TAG_STRING: {
                /* 精准转换（方向2）：JS_ToCStringLen 是标准 UTF-8 且带长度，
                   必须自实现 UTF-8->UTF-16，避免 NewStringUTF 对 emoji/\0 的乱码与崩溃，
                   同时保留内嵌 \0（不用 strlen）。 */
                size_t slen = 0;
                const char *s = JS_ToCStringLen(ctx, &slen, v);
                jobject o = nullptr;
                if (s) { o = qjsasync::jsUtf8ToJString(env, s, slen); JS_FreeCString(ctx, s); }
                return o;
            }
            case JS_TAG_NULL:
            case JS_TAG_UNDEFINED:
            case JS_TAG_EXCEPTION:
                return nullptr;
            default:
                break;
        }
        /* TypedArray (Uint8Array 等) → byte[]（JS_GetUint8Array 安全封装，处理偏移/越界） */
        if (JS_IsTypedArray(v)) {
            size_t len = 0;
            uint8_t *data = JS_GetUint8Array(ctx, &len, v);
            if (!data) { if (env->ExceptionCheck()) env->ExceptionClear(); return nullptr; }
            jbyteArray arr = env->NewByteArray((jsize)len);
            if (arr && len) env->SetByteArrayRegion(arr, 0, (jsize)len, (const jbyte *)data);
            return arr;
        }
        /* ArrayBuffer → byte[]（psize 必须有效，JS_GetArrayBuffer 内部会写入） */
        if (JS_IsArrayBuffer(v)) {
            size_t len = 0;
            uint8_t *buf = JS_GetArrayBuffer(ctx, &len, v);
            if (!buf) { if (env->ExceptionCheck()) env->ExceptionClear(); return nullptr; }
            jbyteArray arr = env->NewByteArray((jsize)len);
            if (arr && len) env->SetByteArrayRegion(arr, 0, (jsize)len, (const jbyte *)buf);
            return arr;
        }
        /* Array → Object[] */
        if (JS_IsArray(ctx, v)) {
            uint32_t len = 0;
            JSValue lv = JS_GetPropertyStr(ctx, v, "length");
            if (!JS_IsException(lv)) JS_ToUint32(ctx, &len, lv);
            JS_FreeValue(ctx, lv);
            if (len > (uint32_t)kMaxConvertDepth * 100000) return nullptr; /* 防御性上限 */
            jobjectArray arr = env->NewObjectArray((jsize)len, findObjectClass(env), nullptr);
            for (uint32_t i = 0; i < len && !env->ExceptionCheck(); ++i) {
                JSValue e = JS_GetPropertyUint32(ctx, v, i);
                jobject jo = jsValueToJava(env, ctx, e, depth + 1);
                if (jo) { env->SetObjectArrayElement(arr, i, jo); env->DeleteLocalRef(jo); }
                JS_FreeValue(ctx, e);
            }
            if (env->ExceptionCheck()) { env->ExceptionClear(); env->DeleteLocalRef(arr); return nullptr; }
            return arr;
        }
        /* Plain Object → java.util.HashMap<String,Object> */
        if (JS_IsObject(v)) {
            JSPropertyEnum *props = nullptr; uint32_t n = 0;
            if (JS_GetOwnPropertyNames(ctx, &props, &n, v,
                    JS_GPN_STRING_MASK | JS_GPN_ENUM_ONLY) < 0) return nullptr;
            jclass hm = env->FindClass("java/util/HashMap");
            jmethodID init = hm ? env->GetMethodID(hm, "<init>", "()V") : nullptr;
            jmethodID put = hm ? env->GetMethodID(hm, "put",
                             "(Ljava/lang/Object;Ljava/lang/Object;)Ljava/lang/Object;") : nullptr;
            jobject map = (init && !env->ExceptionCheck()) ? env->NewObject(hm, init) : nullptr;
            if (hm) env->DeleteLocalRef(hm);
            for (uint32_t i = 0; i < n && map && !env->ExceptionCheck(); ++i) {
                const char *key = JS_AtomToCString(ctx, props[i].atom);
                if (!key) continue;
                JSValue pv = JS_GetProperty(ctx, v, props[i].atom);
                jobject jo = jsValueToJava(env, ctx, pv, depth + 1);
                if (jo) {
                    jstring jk = qjsasync::jsUtf8ToJString(env, key);
                    env->CallObjectMethod(map, put, jk, jo);
                    env->DeleteLocalRef(jk);
                    env->DeleteLocalRef(jo);
                }
                JS_FreeValue(ctx, pv);
                JS_FreeCString(ctx, key);
            }
            JS_FreePropertyEnum(ctx, props, n);
            /* Error 的 name/message/stack 是 non-enumerable，上面的 ENUM_ONLY 遍历拿不到，
               导致 rejected Promise reason.toJava() 变成空 Map、错误信息退化为 "async rejected"。
               这里对 Error 显式补读这三个标准字段（JS_GetPropertyStr 不受 enumerable 限制），
               复用递归转换保证 UTF-8/emoji/内嵌 \0 安全，与 getJSException 的提取语义一致。 */
            if (map && JS_IsError(ctx, v)) {
                static const char *kErrFields[] = {"name", "message", "stack"};
                for (int ki = 0; ki < 3; ++ki) {
                    JSValue ev = JS_GetPropertyStr(ctx, v, kErrFields[ki]);
                    if (!JS_IsUndefined(ev) && !JS_IsNull(ev)) {
                        jobject jv = jsValueToJava(env, ctx, ev, depth + 1);
                        jstring jk = qjsasync::jsUtf8ToJString(env, kErrFields[ki]);
                        if (jk && jv) env->CallObjectMethod(map, put, jk, jv);
                        if (jk) env->DeleteLocalRef(jk);
                        if (jv) env->DeleteLocalRef(jv);
                    }
                    JS_FreeValue(ctx, ev);
                }
            }
            if (env->ExceptionCheck()) { env->ExceptionClear(); env->DeleteLocalRef(map); return nullptr; }
            return map;
        }
        return nullptr;
    }

    static JSValue javaObjectToJSValue(JNIEnv *env, JSContext *ctx, jobject o, int depth = 0) {
        if (depth > kMaxConvertDepth) return JS_NULL;
        if (!o) return JS_NULL;
        if (env->IsInstanceOf(o, findStringClass(env))) {
            /* 精准转换（方向2）：jstring 是 UTF-16，必须先转成标准 UTF-8
               再交给 JS_NewString；GetStringUTFChars 的 Modified UTF-8 会让
               emoji 变乱码并可能截断内嵌 \0。 */
            std::string cs = qjsasync::jstringToJsUtf8(env, (jstring)o);
            if (env->ExceptionCheck()) { env->ExceptionClear(); return JS_ThrowInternalError(ctx, "string conversion failed"); }
            return JS_NewStringLen(ctx, cs.c_str(), cs.size());
        }
        if (env->IsInstanceOf(o, findNumberClass(env))) {
            jclass c = env->GetObjectClass(o);
            /* 整数类型保留 int 语义（JS_TAG_INT），避免大整数精度问题 */
            jmethodID lv = nullptr;
            if (env->IsInstanceOf(o, findLongClass(env))) lv = env->GetMethodID(c, "longValue", "()J");
            else if (env->IsInstanceOf(o, findIntegerClass(env)) ||
                     env->IsInstanceOf(o, findShortClass(env)) ||
                     env->IsInstanceOf(o, findByteClass(env))) lv = env->GetMethodID(c, "intValue", "()I");
            if (lv) {
                jlong val = env->IsInstanceOf(o, findLongClass(env))
                    ? env->CallLongMethod(o, lv) : (jlong)env->CallIntMethod(o, lv);
                env->DeleteLocalRef(c);
                if (val >= INT32_MIN && val <= INT32_MAX) return JS_NewInt32(ctx, (int32_t)val);
                return JS_NewInt64(ctx, (int64_t)val);
            }
            jmethodID m = env->GetMethodID(c, "doubleValue", "()D");
            double d = m ? env->CallDoubleMethod(o, m) : 0;
            env->DeleteLocalRef(c);
            return JS_NewFloat64(ctx, d);
        }
        if (env->IsInstanceOf(o, findBooleanClass(env))) {
            jclass c = env->GetObjectClass(o);
            jmethodID m = env->GetMethodID(c, "booleanValue", "()Z");
            bool b = m ? env->CallBooleanMethod(o, m) : false;
            env->DeleteLocalRef(c);
            return JS_NewBool(ctx, b);
        }
        /* byte[] → Uint8Array（有 length 语义，且可双向直传回 byte[]） */
        if (env->IsInstanceOf(o, findByteArrayClass(env))) {
            jsize len = env->GetArrayLength((jbyteArray)o);
            JSValue r;
            if (len == 0) {
                JSValue buf = JS_NewArrayBufferCopy(ctx, nullptr, 0);
                if (JS_IsException(buf)) return buf;
                /* js_typed_array_constructor 会读 argv[1]/argv[2]，必须传满 3 个 */
                JSValue argv[3] = { buf, JS_UNDEFINED, JS_UNDEFINED };
                r = JS_NewTypedArray(ctx, 3, argv, JS_TYPED_ARRAY_UINT8);
                JS_FreeValue(ctx, buf);
                return r;
            }
            jbyte *data = env->GetByteArrayElements((jbyteArray)o, nullptr);
            if (!data) return JS_ThrowInternalError(ctx, "byte[] access failed");
            /* 从真实数据一次性拷贝创建 ArrayBuffer（避免 nullptr+len 的不确定行为） */
            JSValue buf = JS_NewArrayBufferCopy(ctx, (const uint8_t *)data, (size_t)len);
            env->ReleaseByteArrayElements((jbyteArray)o, data, JNI_ABORT);
            if (JS_IsException(buf)) return buf;
            /* js_typed_array_constructor 会读 argv[1]/argv[2]，必须传满 3 个 */
            JSValue argv[3] = { buf, JS_UNDEFINED, JS_UNDEFINED };
            r = JS_NewTypedArray(ctx, 3, argv, JS_TYPED_ARRAY_UINT8);
            JS_FreeValue(ctx, buf); /* TypedArray 持有 buffer 引用 */
            return r;
        }
        /* Map → JS Object（键转字符串，值递归） */
        if (env->IsInstanceOf(o, findMapClass(env))) {
            JSValue obj = JS_NewObject(ctx);
            jclass oc = env->GetObjectClass(o);
            jmethodID entrySet = env->GetMethodID(oc, "entrySet", "()Ljava/util/Set;");
            jobject es = entrySet ? env->CallObjectMethod(o, entrySet) : nullptr;
            if (es) {
                jclass setc = env->GetObjectClass(es);
                jmethodID itM = env->GetMethodID(setc, "iterator", "()Ljava/util/Iterator;");
                jobject it = itM ? env->CallObjectMethod(es, itM) : nullptr;
                jclass itc = it ? env->GetObjectClass(it) : nullptr;
                jmethodID hasNext = itc ? env->GetMethodID(itc, "hasNext", "()Z") : nullptr;
                jmethodID next = itc ? env->GetMethodID(itc, "next", "()Ljava/lang/Object;") : nullptr;
                jclass entryc = env->FindClass("java/util/Map$Entry");
                jmethodID getKey = entryc ? env->GetMethodID(entryc, "getKey", "()Ljava/lang/Object;") : nullptr;
                jmethodID getValue = entryc ? env->GetMethodID(entryc, "getValue", "()Ljava/lang/Object;") : nullptr;
                while (it && hasNext && next && env->CallBooleanMethod(it, hasNext) && !env->ExceptionCheck()) {
                    jobject entry = env->CallObjectMethod(it, next);
                    if (!entry || env->ExceptionCheck()) break;
                    jobject key = getKey ? env->CallObjectMethod(entry, getKey) : nullptr;
                    jobject val = getValue ? env->CallObjectMethod(entry, getValue) : nullptr;
                    if (key && !env->ExceptionCheck()) {
                        jclass kc = env->GetObjectClass(key);
                        jmethodID tsM = kc ? env->GetMethodID(kc, "toString", "()Ljava/lang/String;") : nullptr;
                        jstring ks = (tsM && !env->ExceptionCheck())
                            ? (jstring)env->CallObjectMethod(key, tsM) : nullptr;
                        if (kc) env->DeleteLocalRef(kc);
                        if (ks && !env->ExceptionCheck()) {
                            std::string cs = qjsasync::jstringToJsUtf8(env, (jstring)ks);
                            if (!env->ExceptionCheck()) {
                                JSValue jv = javaObjectToJSValue(env, ctx, val, depth + 1);
                                JS_SetPropertyStr(ctx, obj, cs.c_str(), jv); /* 接管 jv */
                            }
                            env->DeleteLocalRef(ks);
                        }
                    }
                    if (key) env->DeleteLocalRef(key);
                    if (val) env->DeleteLocalRef(val);
                    env->DeleteLocalRef(entry);
                }
                if (entryc) env->DeleteLocalRef(entryc);
                if (itc) env->DeleteLocalRef(itc);
                if (it) env->DeleteLocalRef(it);
                if (setc) env->DeleteLocalRef(setc);
                if (es) env->DeleteLocalRef(es);
            }
            if (oc) env->DeleteLocalRef(oc);
            if (env->ExceptionCheck()) { env->ExceptionClear(); JS_FreeValue(ctx, obj); return JS_NULL; }
            return obj;
        }
        /* Collection / Object[] → JS Array */
        jobject iterable = nullptr;
        jclass arrCls = env->FindClass("[Ljava/lang/Object;");
        if (arrCls && env->IsInstanceOf(o, arrCls)) { iterable = o; }
        else if (env->IsInstanceOf(o, findCollectionClass(env))) {
            jclass oc = env->GetObjectClass(o);
            /* 无参 toArray 返回 Object[]，签名 ()[Ljava/lang/Object; */
            jmethodID toArr = env->GetMethodID(oc, "toArray", "()[Ljava/lang/Object;");
            if (toArr && !env->ExceptionCheck()) iterable = env->CallObjectMethod(o, toArr);
            if (env->ExceptionCheck()) env->ExceptionClear();
            env->DeleteLocalRef(oc);
        }
        if (arrCls) env->DeleteLocalRef(arrCls);
        if (iterable) {
            JSValue arr = JS_NewArray(ctx);
            jsize len = env->GetArrayLength((jobjectArray)iterable);
            for (jsize i = 0; i < len && !env->ExceptionCheck(); ++i) {
                jobject e = env->GetObjectArrayElement((jobjectArray)iterable, i);
                JSValue jv = javaObjectToJSValue(env, ctx, e, depth + 1);
                JS_SetPropertyUint32(ctx, arr, (uint32_t)i, jv);
                if (e) env->DeleteLocalRef(e);
            }
            if (iterable != o) env->DeleteLocalRef(iterable);
            if (env->ExceptionCheck()) { env->ExceptionClear(); JS_FreeValue(ctx, arr); return JS_NULL; }
            return arr;
        }
        /* 兜底：其余对象走 toString → JS string，不泄露引用 */
        jclass oc = env->GetObjectClass(o);
        jmethodID ts = env->GetMethodID(oc, "toString", "()Ljava/lang/String;");
        JSValue r = JS_NULL;
        if (ts && !env->ExceptionCheck()) {
            jstring js = (jstring)env->CallObjectMethod(o, ts);
            if (js && !env->ExceptionCheck()) {
                std::string cs = qjsasync::jstringToJsUtf8(env, js);
                if (!env->ExceptionCheck()) r = JS_NewStringLen(ctx, cs.c_str(), cs.size());
                env->DeleteLocalRef(js);
            }
        }
        if (env->ExceptionCheck()) env->ExceptionClear();
        env->DeleteLocalRef(oc);
        return r;
    }

    static jclass findStringClass(JNIEnv *env) {
        static jclass c = nullptr; if (!c) { jclass t = env->FindClass("java/lang/String"); if (t) c = (jclass)env->NewGlobalRef(t); } return c;
    }
    static jclass findNumberClass(JNIEnv *env) {
        static jclass c = nullptr; if (!c) { jclass t = env->FindClass("java/lang/Number"); if (t) c = (jclass)env->NewGlobalRef(t); } return c;
    }
    static jclass findBooleanClass(JNIEnv *env) {
        static jclass c = nullptr; if (!c) { jclass t = env->FindClass("java/lang/Boolean"); if (t) c = (jclass)env->NewGlobalRef(t); } return c;
    }
    static jclass findLongClass(JNIEnv *env) {
        static jclass c = nullptr; if (!c) { jclass t = env->FindClass("java/lang/Long"); if (t) c = (jclass)env->NewGlobalRef(t); } return c;
    }
    static jclass findIntegerClass(JNIEnv *env) {
        static jclass c = nullptr; if (!c) { jclass t = env->FindClass("java/lang/Integer"); if (t) c = (jclass)env->NewGlobalRef(t); } return c;
    }
    static jclass findShortClass(JNIEnv *env) {
        static jclass c = nullptr; if (!c) { jclass t = env->FindClass("java/lang/Short"); if (t) c = (jclass)env->NewGlobalRef(t); } return c;
    }
    static jclass findByteClass(JNIEnv *env) {
        static jclass c = nullptr; if (!c) { jclass t = env->FindClass("java/lang/Byte"); if (t) c = (jclass)env->NewGlobalRef(t); } return c;
    }
    static jclass findByteArrayClass(JNIEnv *env) {
        static jclass c = nullptr; if (!c) { jclass t = env->FindClass("[B"); if (t) c = (jclass)env->NewGlobalRef(t); } return c;
    }
    static jclass findMapClass(JNIEnv *env) {
        static jclass c = nullptr; if (!c) { jclass t = env->FindClass("java/util/Map"); if (t) c = (jclass)env->NewGlobalRef(t); } return c;
    }
    static jclass findCollectionClass(JNIEnv *env) {
        static jclass c = nullptr; if (!c) { jclass t = env->FindClass("java/util/Collection"); if (t) c = (jclass)env->NewGlobalRef(t); } return c;
    }

    /* ---- 字段 ---- */
    JavaVM *jvm_ = nullptr;
    jweak javaIsolateWeak_ = nullptr;         /* Java isolate 弱引用（打破环） */
    jclass pendingPromiseClass_ = nullptr;    /* PendingPromise 类全局引用 */

    JSRuntime *rt_ = nullptr;
    JSContext *main_ = nullptr;
    void *interruptState_ = nullptr;
    int64_t timeoutMs_ = 0;
    /* 批量泵送的绝对 deadline（单调毫秒，0=未设）。由 execMutex_ 保护赋值；
       prepareExecution 在 interruptMutex_ 内读取（赋值发生在持 exec 锁的泵送调用序列，
       与读取之间无并发写，安全）。 */
    int64_t execDeadlineAbsMs_ = 0;
    mutable std::mutex interruptMutex_;

    std::vector<JSContext *> contexts_;
    std::unordered_map<JSContext *, std::unique_ptr<IsolateContextMeta>> ctxMeta_;
    mutable std::mutex ctxMutex_;

    std::unordered_map<int32_t, JsCallbackBinding> callbacks_;
    int32_t nextCallbackId_ = 1;
    mutable std::mutex callbackMutex_;

    std::unordered_map<int64_t, PendingPromiseRecord> promises_;
    int64_t nextPromiseId_ = 1;
    mutable std::mutex promiseMutex_;

    std::queue<PendingResolution> resolutions_;
    mutable std::mutex resolutionMutex_;

    std::queue<RejectRecord> rejections_;
    static constexpr size_t kMaxRejections = 64;
    mutable std::mutex rejectionMutex_;

    /* JSValue 句柄引用表（Java 侧 JSObject/JSArray/... 后端）。
       锁序：execMutex_ → ctxMutex_ → refMutex_（任何路径不得反转）。 */
    std::unordered_map<int64_t, JSValueRefRecord> refs_;
    mutable std::mutex refMutex_;
    int64_t nextRefId_ = 1;

    ModuleLoaderBridge moduleLoader_; /* ES 模块加载桥（runtime 级，全 context 共享） */
    std::atomic<bool> enableStackTrace_{true}; /* 异常信息是否附带 stack */

    std::atomic<bool> alive_{true};
    mutable std::atomic<int> activeCalls_{0};
    mutable std::mutex callMutex_;
    mutable std::condition_variable destroyCv_;
    /* 串行化 JS 执行；recursive 允许 Java 回调重入（深度交互） */
    mutable std::recursive_mutex execMutex_;
};

/* JNI 调用守卫：RAII beginCall/endCall，析构安全。
   用法：IsolateCallGuard g(iso); if (!g.engaged()) return; */
class IsolateCallGuard {
public:
    explicit IsolateCallGuard(const QuickJSIsolate::Ptr &iso)
        : iso_(iso), engaged_(iso && iso->beginCall()) {}
    ~IsolateCallGuard() { if (engaged_) iso_->endCall(); }
    bool engaged() const { return engaged_; }
    IsolateCallGuard(const IsolateCallGuard &) = delete;
    IsolateCallGuard &operator=(const IsolateCallGuard &) = delete;
private:
    QuickJSIsolate::Ptr iso_;
    bool engaged_;
};

#endif /* QUICKJS_ISOLATE_H */
