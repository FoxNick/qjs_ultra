/*
 * quickjs_wrapper.h - QuickJS JNI 包装器头文件
 *
 * 声明 QuickJSWrapper 类（JNI 宿主层）。
 * wasm3 环境由引擎层按 runtime 持有（qjs_ext_get_data/set_data），JNI 不直接管理。
 *
 * Copyright (C) QuickJS Native 项目 contributors
 */

//
// Created by yonglan.whl on 2021/7/14.
//

#ifndef QUICKJS_TEST_CONTEXT_WRAPPER_H
#define QUICKJS_TEST_CONTEXT_WRAPPER_H

#include <iostream>
#include <set>
#include <vector>
#include <queue>
#include <memory>
#include <condition_variable>
using namespace std;
#include "qjs_native.h"          /* 项目统一头文件 */
#include "quickjs_interrupt.h"   /* 执行中断/超时支持 */
#include <jni.h>
#include <map>
#include <mutex>
#include <atomic>
#include <cstddef>   /* P2: std::size_t for kMaxUnhandledRejections */

class QuickJSWrapper {
    friend class CallGuard;
private:
    jstring toJavaString(JNIEnv *env, JSValue value) const;
    jobject toJavaObject(JNIEnv *env, jobject thiz, JSValueConst this_obj, JSValueConst value) const;
    JSValue toJSValue(JNIEnv *env, jobject thiz, jobject value) const;
    /* 递归转换 Java 集合/数组为 JS Array/Object */
    JSValue toJSValueRecursive(JNIEnv *env, jobject thiz, jobject value,
                               std::vector<jobject>& visiting) const;
    /* P0/P1: 执行前准备——校准栈顶 + 重置中断/超时状态 */
    void prepareExecution();

public:
    JNIEnv *jniEnv = nullptr;
    jobject jniThiz = nullptr;
    JSRuntime *runtime = nullptr;
    JSContext *context = nullptr;

    /* P1: Promise rejection 记录——保存 Promise 身份和 reason，
     * 以便 handled 回调按 Promise 身份匹配删除对应记录，
     * 而非按 FIFO 盲删队首。 */
    struct RejectionRecord {
        JSValue promise;  /* JS_DupValue'd — 用于身份匹配 */
        JSValue reason;   /* JS_DupValue'd — 未处理拒绝的原因 */
    };
    queue<RejectionRecord> unhandledRejections;
    /* P2: 未处理 rejection 队列上限——超限时释放最旧记录（保最新），
     * 与 bridge 版定长环形队列语义对齐，防止异常脚本无限堆积。 */
    static constexpr size_t kMaxUnhandledRejections = 64;

    jclass objectClass = nullptr;
    jclass booleanClass = nullptr;
    jclass integerClass = nullptr;
    jclass longClass = nullptr;
    jclass doubleClass = nullptr;
    jclass stringClass = nullptr;
    jclass jsObjectClass = nullptr;
    jclass jsArrayClass = nullptr;
    jclass jsFunctionClass = nullptr;
    jclass jsCallFunctionClass = nullptr;
    jclass quickjsContextClass = nullptr;
    jclass moduleLoaderClass = nullptr;
    jclass creatorClass = nullptr;
    /* 缓存的 JSObjectCreator 全局引用（toJavaObject 热路径免每次 getCreator JNI 调用） */
    jobject creatorObj = nullptr;
    jclass byteArrayClass = nullptr;
    /* 集合/数组递归转换支持 */
    jclass collectionClass = nullptr;
    jclass mapClass = nullptr;
    jclass iteratorClass = nullptr;
    jclass mapEntryClass = nullptr;
    jclass numberClass = nullptr;
    jclass characterClass = nullptr;
    jclass intArrayClass = nullptr;
    jclass longArrayClass = nullptr;
    jclass doubleArrayClass = nullptr;
    jclass booleanArrayClass = nullptr;
    jclass floatArrayClass = nullptr;
    jclass shortArrayClass = nullptr;
    jclass charArrayClass = nullptr;
    jclass objectArrayClass = nullptr;
    JSValue ownPropertyNames = JS_UNDEFINED;

    /* P0: 执行中断/超时状态 */
    void *interruptState = nullptr;
    int64_t timeoutMs = 0;
    /* P0: 保护 interruptState 的跨线程互斥锁 */
    std::mutex interruptMutex;
    /* P0: wrapper 存活标志，用于 JNI 跨线程入口安全检测 */
    std::atomic<bool> alive{true};
    /* P1: 统一执行串行化锁（recursive 允许 Java 回调重入 native） */
    mutable std::recursive_mutex execMutex;
    /* P1: 析构屏障——等待所有活动调用退出后再释放资源 */
    mutable std::mutex callMutex;
    mutable std::condition_variable destroyCv;
    mutable std::atomic<int> activeCalls{0};
    /* P1: Promise rejection 队列并发保护 */
    mutable std::mutex rejectionMutex;
    /* P1: runtime 句柄 ID（用于 runtime 级 JNI 入口安全访问和析构时擦除） */
    int64_t runtimeHandle = 0;
    /* P2: JavaVM 指针，用于在析构线程（可能非创建线程）获取有效 JNIEnv */
    JavaVM *jvm = nullptr;
    /* P2: 获取当前线程的 JNIEnv；若当前线程未 attached 则 attach。
     * 用于析构函数和回调（finalizer 等）中跨线程安全访问 JNI。 */
    JNIEnv *getEnv() const;
    /* P1: 析构屏障入口——返回 false 表示 wrapper 已开始析构，调用方应立即退出 */
    bool beginCall() const;
    void endCall() const;

    jmethodID booleanValueOf = nullptr;
    jmethodID integerValueOf = nullptr;
    jmethodID longValueOf = nullptr;
    jmethodID doubleValueOf = nullptr;

    jmethodID booleanGetValue = nullptr;
    jmethodID integerGetValue = nullptr;
    jmethodID longGetValue = nullptr;
    jmethodID doubleGetValue = nullptr;
    jmethodID jsObjectGetValue = nullptr;

    jmethodID callFunctionBackM = nullptr;
    jmethodID removeCallFunctionM = nullptr;
    jmethodID callFunctionHashCodeM = nullptr;
    jmethodID creatorM = nullptr;
    jmethodID newObjectM = nullptr;
    jmethodID newArrayM = nullptr;
    jmethodID newFunctionM = nullptr;

    /* 集合/数组递归转换支持的方法 ID */
    jmethodID collectionIteratorM = nullptr;
    jmethodID iteratorHasNextM = nullptr;
    jmethodID iteratorNextM = nullptr;
    jmethodID mapEntrySetM = nullptr;
    jmethodID mapEntryGetKeyM = nullptr;
    jmethodID mapEntryGetValueM = nullptr;
    jmethodID numberDoubleValueM = nullptr;
    jmethodID charCharValueM = nullptr;
    /* P2: String 构造与模块加载器 methodID 缓存 */
    jmethodID stringInitM = nullptr;
    jmethodID getModuleLoaderM = nullptr;
    jmethodID moduleNormalizeNameM = nullptr;
    jmethodID isBytecodeModeM = nullptr;
    jmethodID getModuleBytecodeM = nullptr;
    jmethodID getModuleStringCodeM = nullptr;

    QuickJSWrapper(JNIEnv *env, jobject thiz, JSRuntime *rt);
    ~QuickJSWrapper();

    jobject evaluate(JNIEnv*, jobject thiz, jstring script, jstring file_name);
    jobject getGlobalObject(JNIEnv*, jobject thiz) const;
    jobject getProperty(JNIEnv*, jobject thiz, jlong value, jstring name);
    void setProperty(JNIEnv*, jobject thiz, jlong this_obj, jstring name, jobject value) const;
    jobject call(JNIEnv *env, jobject thiz, jlong func, jlong this_obj, jint this_obj_tag, jobjectArray args);
    jstring jsonStringify(JNIEnv *env, jlong value) const;
    jint length(JNIEnv *env, jlong value) const;
    jobject get(JNIEnv *env, jobject thiz, jlong value, jint index);
    void set(JNIEnv *env, jobject thiz, jlong this_obj, jobject value, jint index);
    JSValue jsFuncCall(int callback_id, JSValueConst this_val, int argc, JSValueConst *argv);
    void removeCallFunction(int callback_id) const;
    void freeValue(jlong) const;
    void dupValue(jlong) const;
    void freeDupValue(jlong) const;
    jobject parseJSON(JNIEnv*, jobject, jstring);

    // JS --> bytecode
    jbyteArray compile(JNIEnv*, jstring, jstring, jboolean) const;
    // bytecode --> result
    jobject execute(JNIEnv*, jobject, jbyteArray);

    jobject evaluateModule(JNIEnv *env, jobject thiz, jstring script, jstring file_name);

    jobject getOwnPropertyNames(JNIEnv *env, jobject thiz, jlong obj);

    jobjectArray getKeys(JNIEnv *env, jlong this_obj) const;
    jboolean contains(JNIEnv *env, jlong this_obj, jstring key) const;
    void arrayAdd(JNIEnv *env, jobject thiz, jlong this_obj, jobject value);

    /* P0: 请求中断当前正在执行的 JS（跨线程安全） */
    void interruptEvaluation();
    /* P0: 设置下次执行的超时（毫秒，<=0 表示不超时） */
    void setEvaluationTimeout(int64_t timeoutMs);

};

/* P1: RAII 守卫——统一管理 JNI 入口的活动调用登记和执行串行化。
 * 构造时调用 beginCall() 并加锁 execMutex；析构时先解锁 execMutex 再调用 endCall()。
 * 通过 engaged() 判断是否成功获取（wrapper 已开始析构时返回 false）。
 * execMutex 为 recursive_mutex，允许同一线程内 Java 回调重入 native。 */
class CallGuard {
public:
    explicit CallGuard(const QuickJSWrapper *w) : wrapper_(w), engaged_(false) {
        if (wrapper_ && wrapper_->beginCall()) {
            try {
                execLock_ = std::unique_lock<std::recursive_mutex>(wrapper_->execMutex);
                engaged_ = true;
            } catch (...) {
                wrapper_->endCall();
            }
        }
    }
    ~CallGuard() {
        if (engaged_) {
            execLock_.unlock();
            wrapper_->endCall();
        }
    }
    bool engaged() const { return engaged_; }
    CallGuard(const CallGuard&) = delete;
    CallGuard& operator=(const CallGuard&) = delete;
private:
    const QuickJSWrapper *wrapper_;
    std::unique_lock<std::recursive_mutex> execLock_;
    bool engaged_;
};

/* P2: RAII 守卫——管理 native 主动 attach 的线程在作用域结束时 detach。
 * 仅当 getEnv() 发起了 AttachCurrentThread 时才需要在析构时 detach。
 * 如果线程已 attached（由 JVM 外部管理），不执行 detach。 */
class JniEnvGuard {
public:
    JniEnvGuard() : jvm_(nullptr), env_(nullptr), shouldDetach_(false) {}
    explicit JniEnvGuard(JavaVM *jvm) : jvm_(jvm), env_(nullptr), shouldDetach_(false) {
        if (!jvm_) return;
        if (jvm_->GetEnv((void **)&env_, JNI_VERSION_1_6) == JNI_EDETACHED) {
#if defined(__ANDROID__)
            /* Android NDK jni.h (C++) 的 AttachCurrentThread 参数为 JNIEnv** */
            if (jvm_->AttachCurrentThread(&env_, nullptr) == JNI_OK) {
#else
            if (jvm_->AttachCurrentThread((void **)&env_, nullptr) == JNI_OK) {
#endif
                shouldDetach_ = true;
            } else {
                env_ = nullptr;
            }
        }
    }
    ~JniEnvGuard() {
        if (shouldDetach_ && jvm_) {
            jvm_->DetachCurrentThread();
        }
    }
    JNIEnv* get() const { return env_; }
    bool valid() const { return env_ != nullptr; }
    JniEnvGuard(const JniEnvGuard&) = delete;
    JniEnvGuard& operator=(const JniEnvGuard&) = delete;
private:
    JavaVM *jvm_;
    JNIEnv *env_;
    bool shouldDetach_;
};

#endif //QUICKJS_TEST_CONTEXT_WRAPPER_H
