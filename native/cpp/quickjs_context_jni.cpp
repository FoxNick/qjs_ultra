/*
 * quickjs_context_jni.cpp - QuickJS 上下文 JNI 接口实现
 *
 * 实现 Java 层 QuickJSContext 类对应的 JNI 方法，
 * 包括 eval、call、getProperty、setProperty 等操作。
 *
 * P0 生命周期安全改造：
 *   所有 context 级入口通过 QuickJSHandleTable 管理的整数句柄
 *   获取 shared_ptr<QuickJSWrapper> 安全强引用，消除裸指针 TOCTOU 竞态。
 *   - createContext: 创建 wrapper 并注册到句柄表，返回句柄 ID
 *   - destroyContext: 先中断运行中的 JS，再擦除表项；活动引用释放后才析构
 *   - 其他入口: acquire() 获取 shared_ptr，不存在则安全返回 null/0/false
 *
 * P1 并发安全改造：
 *   - 所有 context 级入口（除 destroyContext/createContext）统一接入 CallGuard，
 *     提供析构屏障（beginCall/endCall）和执行串行化（execMutex）
 *   - 所有 runtime 级入口（除 createRuntime）通过 acquireByRuntime() 获取
 *     shared_ptr 安全强引用，并接入 CallGuard
 *   - interruptEvaluation/setEvaluationTimeout 保持 acquire-only（不持有 execMutex），
 *     避免与 destroy() 的析构等待形成死锁
 *
 * Copyright (C) QuickJS Native 项目 contributors
 */

#include <jni.h>
#include <string>
#include "quickjs_wrapper.h"
#include "quickjs_handle.h"
#include <vector>
#if !defined(_WIN32)
#include <cstdio>
#include <unistd.h>
#endif

/* ─── Context 级入口（通过句柄表安全访问 + CallGuard 执行保护） ─── */

extern "C"
JNIEXPORT void JNICALL
Java_com_whl_quickjs_wrapper_QuickJSContext_destroyContext(JNIEnv *env, jobject thiz,
                                                           jlong context) {
    /* P0: 通过句柄表安全销毁。
     * destroy() 先中断运行中的 JS，再擦除表项；
     * 若有活动 JNI 调用持有 shared_ptr，wrapper 延迟到其释放后析构。
     * 不使用 CallGuard：destroy() 自身提供析构屏障（alive=false + 等待 activeCalls=0）。 */
    QuickJSHandleTable::instance().destroy(static_cast<QuickJSHandleTable::Handle>(context));
}

extern "C"
JNIEXPORT jobject JNICALL
Java_com_whl_quickjs_wrapper_QuickJSContext_evaluate(JNIEnv *env, jobject thiz, jlong context, jstring script,
                                                     jstring file_name) {
    if (script == nullptr) {
        env->ThrowNew(env->FindClass("java/lang/NullPointerException"), "Script cannot be null");
        return nullptr;
    }

    if (file_name == nullptr) {
        env->ThrowNew(env->FindClass("java/lang/NullPointerException"), "File name cannot be null");
        return nullptr;
    }

    auto wrapper = QuickJSHandleTable::instance().acquire(static_cast<QuickJSHandleTable::Handle>(context));
    if (!wrapper) {
        return nullptr;
    }
    /* P1: CallGuard 提供析构屏障 + 执行串行化。
     * 若 wrapper 正在析构（alive=false），guard.engaged() 为 false，安全返回。 */
    CallGuard guard(wrapper.get());
    if (!guard.engaged()) {
        return nullptr;
    }
    return wrapper->evaluate(env, thiz, script, file_name);
}

extern "C"
JNIEXPORT jobject JNICALL
Java_com_whl_quickjs_wrapper_QuickJSContext_getGlobalObject(JNIEnv *env, jobject thiz,
                                                            jlong context) {
    auto wrapper = QuickJSHandleTable::instance().acquire(static_cast<QuickJSHandleTable::Handle>(context));
    if (!wrapper) {
        return nullptr;
    }
    CallGuard guard(wrapper.get());
    if (!guard.engaged()) {
        return nullptr;
    }
    return wrapper->getGlobalObject(env, thiz);
}

extern "C"
JNIEXPORT jobject JNICALL
Java_com_whl_quickjs_wrapper_QuickJSContext_getProperty(JNIEnv *env, jobject thiz, jlong context, jlong value,
                                                 jstring name) {
    if (name == nullptr) {
        env->ThrowNew(env->FindClass("java/lang/NullPointerException"), "Property Name cannot be null");
        return nullptr;
    }

    auto wrapper = QuickJSHandleTable::instance().acquire(static_cast<QuickJSHandleTable::Handle>(context));
    if (!wrapper) {
        return nullptr;
    }
    CallGuard guard(wrapper.get());
    if (!guard.engaged()) {
        return nullptr;
    }
    return wrapper->getProperty(env, thiz, value, name);
}

extern "C"
JNIEXPORT jobject JNICALL
Java_com_whl_quickjs_wrapper_QuickJSContext_call(JNIEnv *env, jobject thiz, jlong context,
                                                 jlong func, jlong this_obj, jint this_obj_tag, jobjectArray args) {
    auto wrapper = QuickJSHandleTable::instance().acquire(static_cast<QuickJSHandleTable::Handle>(context));
    if (!wrapper) {
        return nullptr;
    }
    CallGuard guard(wrapper.get());
    if (!guard.engaged()) {
        return nullptr;
    }
    return wrapper->call(env, thiz, func, this_obj, this_obj_tag, args);
}

extern "C"
JNIEXPORT jstring JNICALL
Java_com_whl_quickjs_wrapper_QuickJSContext_stringify(JNIEnv *env, jobject thiz, jlong context,
                                               jlong value) {
    auto wrapper = QuickJSHandleTable::instance().acquire(static_cast<QuickJSHandleTable::Handle>(context));
    if (!wrapper) {
        return nullptr;
    }
    CallGuard guard(wrapper.get());
    if (!guard.engaged()) {
        return nullptr;
    }
    return wrapper->jsonStringify(env, value);
}

extern "C"
JNIEXPORT jint JNICALL
Java_com_whl_quickjs_wrapper_QuickJSContext_length(JNIEnv *env, jobject thiz, jlong context,
                                               jlong value) {
    auto wrapper = QuickJSHandleTable::instance().acquire(static_cast<QuickJSHandleTable::Handle>(context));
    if (!wrapper) {
        return 0;
    }
    CallGuard guard(wrapper.get());
    if (!guard.engaged()) {
        return 0;
    }
    return wrapper->length(env, value);
}

extern "C"
JNIEXPORT jobject JNICALL
Java_com_whl_quickjs_wrapper_QuickJSContext_get(JNIEnv *env, jobject thiz, jlong context, jlong value,
                                         jint index) {
    auto wrapper = QuickJSHandleTable::instance().acquire(static_cast<QuickJSHandleTable::Handle>(context));
    if (!wrapper) {
        return nullptr;
    }
    CallGuard guard(wrapper.get());
    if (!guard.engaged()) {
        return nullptr;
    }
    return wrapper->get(env, thiz, value, index);
}

extern "C"
JNIEXPORT jlong JNICALL
Java_com_whl_quickjs_wrapper_QuickJSContext_createContext(JNIEnv *env, jobject thiz, jlong runtime) {
    /* P0: 通过句柄表创建 wrapper，返回整数句柄而非裸指针。
     * 句柄表内部创建 shared_ptr<QuickJSWrapper>，确保生命周期安全。
     * 不使用 CallGuard：这是创建操作，wrapper 尚不存在。 */
    return static_cast<jlong>(
        QuickJSHandleTable::instance().create(
            env, thiz, reinterpret_cast<JSRuntime*>(runtime)));
}

extern "C"
JNIEXPORT void JNICALL
Java_com_whl_quickjs_wrapper_QuickJSContext_setProperty(JNIEnv *env, jobject thiz, jlong context,
                                                        jlong this_obj, jstring name,
                                                        jobject value) {
    if (name == nullptr) {
        env->ThrowNew(env->FindClass("java/lang/NullPointerException"), "Property Name cannot be null");
        return;
    }

    auto wrapper = QuickJSHandleTable::instance().acquire(static_cast<QuickJSHandleTable::Handle>(context));
    if (!wrapper) {
        return;
    }
    CallGuard guard(wrapper.get());
    if (!guard.engaged()) {
        return;
    }
    wrapper->setProperty(env, thiz, this_obj, name, value);
}

extern "C"
JNIEXPORT void JNICALL
Java_com_whl_quickjs_wrapper_QuickJSContext_freeValue(JNIEnv *env, jobject thiz, jlong context,
                                                      jlong value) {
    auto wrapper = QuickJSHandleTable::instance().acquire(static_cast<QuickJSHandleTable::Handle>(context));
    if (!wrapper) {
        return;
    }
    /* P1: JS_FreeValue 可能触发 finalizer → Java 回调，需要 CallGuard */
    CallGuard guard(wrapper.get());
    if (!guard.engaged()) {
        return;
    }
    wrapper->freeValue(value);
}

extern "C"
JNIEXPORT void JNICALL
Java_com_whl_quickjs_wrapper_QuickJSContext_dupValue(JNIEnv *env, jobject thiz, jlong context,
                                                     jlong value) {
    auto wrapper = QuickJSHandleTable::instance().acquire(static_cast<QuickJSHandleTable::Handle>(context));
    if (!wrapper) {
        return;
    }
    CallGuard guard(wrapper.get());
    if (!guard.engaged()) {
        return;
    }
    wrapper->dupValue(value);
}

extern "C"
JNIEXPORT void JNICALL
Java_com_whl_quickjs_wrapper_QuickJSContext_freeDupValue(JNIEnv *env, jobject thiz, jlong context,
                                                         jlong value) {
    auto wrapper = QuickJSHandleTable::instance().acquire(static_cast<QuickJSHandleTable::Handle>(context));
    if (!wrapper) {
        return;
    }
    CallGuard guard(wrapper.get());
    if (!guard.engaged()) {
        return;
    }
    wrapper->freeDupValue(value);
}

extern "C"
JNIEXPORT jobject JNICALL
Java_com_whl_quickjs_wrapper_QuickJSContext_parseJSON(JNIEnv *env, jobject thiz, jlong context,
                                                      jstring json) {
    if (json == nullptr) {
        env->ThrowNew(env->FindClass("java/lang/NullPointerException"), "JSON cannot be null");
        return nullptr;
    }

    auto wrapper = QuickJSHandleTable::instance().acquire(static_cast<QuickJSHandleTable::Handle>(context));
    if (!wrapper) {
        return nullptr;
    }
    CallGuard guard(wrapper.get());
    if (!guard.engaged()) {
        return nullptr;
    }
    return wrapper->parseJSON(env, thiz, json);
}

extern "C"
JNIEXPORT jbyteArray JNICALL
Java_com_whl_quickjs_wrapper_QuickJSContext_compile(JNIEnv *env, jobject thiz, jlong context,
                                                    jstring source_code, jstring file_name, jboolean isModule) {
    if (source_code == nullptr) {
        env->ThrowNew(env->FindClass("java/lang/NullPointerException"), "Source code cannot be null");
        return nullptr;
    }

    if (file_name == nullptr) {
        env->ThrowNew(env->FindClass("java/lang/NullPointerException"), "File name cannot be null");
        return nullptr;
    }

    auto wrapper = QuickJSHandleTable::instance().acquire(static_cast<QuickJSHandleTable::Handle>(context));
    if (!wrapper) {
        return nullptr;
    }
    CallGuard guard(wrapper.get());
    if (!guard.engaged()) {
        return nullptr;
    }
    return wrapper->compile(env, source_code, file_name, isModule);
}

extern "C"
JNIEXPORT jobject JNICALL
Java_com_whl_quickjs_wrapper_QuickJSContext_execute(JNIEnv *env, jobject thiz, jlong context,
                                                    jbyteArray bytecode) {
    auto wrapper = QuickJSHandleTable::instance().acquire(static_cast<QuickJSHandleTable::Handle>(context));
    if (!wrapper) {
        return nullptr;
    }
    CallGuard guard(wrapper.get());
    if (!guard.engaged()) {
        return nullptr;
    }
    return wrapper->execute(env, thiz, bytecode);
}

extern "C"
JNIEXPORT jobject JNICALL
Java_com_whl_quickjs_wrapper_QuickJSContext_evaluateModule(JNIEnv *env, jobject thiz, jlong context,
                                                           jstring script, jstring file_name) {
    if (script == nullptr) {
        env->ThrowNew(env->FindClass("java/lang/NullPointerException"), "Script cannot be null");
        return nullptr;
    }

    if (file_name == nullptr) {
        env->ThrowNew(env->FindClass("java/lang/NullPointerException"), "File name cannot be null");
        return nullptr;
    }

    auto wrapper = QuickJSHandleTable::instance().acquire(static_cast<QuickJSHandleTable::Handle>(context));
    if (!wrapper) {
        return nullptr;
    }
    CallGuard guard(wrapper.get());
    if (!guard.engaged()) {
        return nullptr;
    }
    return wrapper->evaluateModule(env, thiz, script, file_name);
}

extern "C"
JNIEXPORT void JNICALL
Java_com_whl_quickjs_wrapper_QuickJSContext_set(JNIEnv *env, jobject thiz, jlong context,
                                                jlong this_obj, jobject value, jint index) {
    auto wrapper = QuickJSHandleTable::instance().acquire(static_cast<QuickJSHandleTable::Handle>(context));
    if (!wrapper) {
        return;
    }
    CallGuard guard(wrapper.get());
    if (!guard.engaged()) {
        return;
    }
    wrapper->set(env, thiz, this_obj, value, index);
}

extern "C"
JNIEXPORT jobject JNICALL
Java_com_whl_quickjs_wrapper_QuickJSContext_getOwnPropertyNames(JNIEnv *env, jobject thiz,
                                                                jlong context, jlong obj_value) {
    auto wrapper = QuickJSHandleTable::instance().acquire(static_cast<QuickJSHandleTable::Handle>(context));
    if (!wrapper) {
        return nullptr;
    }
    CallGuard guard(wrapper.get());
    if (!guard.engaged()) {
        return nullptr;
    }
    return wrapper->getOwnPropertyNames(env, thiz, obj_value);
}

extern "C"
JNIEXPORT jboolean JNICALL
Java_com_whl_quickjs_wrapper_QuickJSContext_contains(JNIEnv *env, jobject clazz, jlong context,
                                                                jlong object_handle, jstring key) {
    auto wrapper = QuickJSHandleTable::instance().acquire(static_cast<QuickJSHandleTable::Handle>(context));
    if (!wrapper) {
        return JNI_FALSE;
    }
    CallGuard guard(wrapper.get());
    if (!guard.engaged()) {
        return JNI_FALSE;
    }
    return wrapper->contains(env, object_handle, key);
}

extern "C"
JNIEXPORT jobjectArray JNICALL
Java_com_whl_quickjs_wrapper_QuickJSContext_getKeys(JNIEnv *env, jobject clazz, jlong context,
                                                                jlong object_handle) {
    auto wrapper = QuickJSHandleTable::instance().acquire(static_cast<QuickJSHandleTable::Handle>(context));
    if (!wrapper) {
        return nullptr;
    }
    CallGuard guard(wrapper.get());
    if (!guard.engaged()) {
        return nullptr;
    }
    return wrapper->getKeys(env, object_handle);
}

extern "C"
JNIEXPORT void JNICALL
Java_com_whl_quickjs_wrapper_QuickJSContext_arrayAdd(JNIEnv *env, jobject thiz, jlong context,
                                                                jlong object_handle, jobject value) {
    auto wrapper = QuickJSHandleTable::instance().acquire(static_cast<QuickJSHandleTable::Handle>(context));
    if (!wrapper) {
        return;
    }
    CallGuard guard(wrapper.get());
    if (!guard.engaged()) {
        return;
    }
    wrapper->arrayAdd(env, thiz, object_handle, value);
}

/* ─── Runtime 级入口（通过 acquireByRuntime 安全访问 + CallGuard 执行保护） ─── */

extern "C"
JNIEXPORT void JNICALL
Java_com_whl_quickjs_wrapper_QuickJSContext_setMaxStackSize(JNIEnv *env, jclass thiz,
                                                            jlong runtime, jint size) {
    /* P1: 通过 runtimePtrTable_ 安全查找 wrapper，避免访问已释放的 runtime。
     * Java 层传入的 runtime 是 createRuntime() 返回的裸指针整数，
     * 在 createContext() 后该指针已注册到 runtimePtrTable_。 */
    auto wrapper = QuickJSHandleTable::instance().acquireByRuntime(
        reinterpret_cast<JSRuntime*>(runtime));
    if (!wrapper) {
        return;
    }
    CallGuard guard(wrapper.get());
    if (!guard.engaged()) {
        return;
    }
    JS_SetMaxStackSize(wrapper->runtime, size);
}

extern "C"
JNIEXPORT jboolean JNICALL
Java_com_whl_quickjs_wrapper_QuickJSContext_isLiveObject(JNIEnv *env, jclass thiz, jlong runtime,
                                                         jlong value) {
    auto wrapper = QuickJSHandleTable::instance().acquireByRuntime(
        reinterpret_cast<JSRuntime*>(runtime));
    if (!wrapper) {
        return JNI_FALSE;
    }
    CallGuard guard(wrapper.get());
    if (!guard.engaged()) {
        return JNI_FALSE;
    }
    JSValue jsObj = JS_MKPTR(JS_TAG_OBJECT, reinterpret_cast<void *>(value));
    if (JS_IsLiveObject(wrapper->runtime, jsObj)) {
        return JNI_TRUE;
    }

    return JNI_FALSE;
}

extern "C"
JNIEXPORT void JNICALL
Java_com_whl_quickjs_wrapper_QuickJSContext_runGC(JNIEnv *env, jclass thiz, jlong runtime) {
    /* P1: JS_RunGC 可能触发 finalizer → Java 回调，需要 CallGuard */
    auto wrapper = QuickJSHandleTable::instance().acquireByRuntime(
        reinterpret_cast<JSRuntime*>(runtime));
    if (!wrapper) {
        return;
    }
    CallGuard guard(wrapper.get());
    if (!guard.engaged()) {
        return;
    }
    JS_RunGC(wrapper->runtime);
}

extern "C"
JNIEXPORT jlong JNICALL
Java_com_whl_quickjs_wrapper_QuickJSContext_createRuntime(JNIEnv *env, jclass clazz) {
    /* P1: createRuntime 仍返回裸 JSRuntime* 指针整数。
     * 该指针在后续 createContext() 时被注册到 runtimePtrTable_。
     * createRuntime 到 createContext 之间的窗口期，runtime 不在句柄表中，
     * Java 层负责在此窗口期内不调用其他 runtime 级方法。
     * 若 createContext() 失败（返回 0），native 层已释放 runtime，
     * Java 层应标记 destroyed=true 阻止后续使用。 */
    auto *rt = JS_NewRuntime();
    return reinterpret_cast<jlong>(rt);
}

extern "C"
JNIEXPORT void JNICALL
Java_com_whl_quickjs_wrapper_QuickJSContext_setMemoryLimit(JNIEnv *env, jclass clazz, jlong runtime,
                                                           jint size) {
    auto wrapper = QuickJSHandleTable::instance().acquireByRuntime(
        reinterpret_cast<JSRuntime*>(runtime));
    if (!wrapper) {
        return;
    }
    CallGuard guard(wrapper.get());
    if (!guard.engaged()) {
        return;
    }
    JS_SetMemoryLimit(wrapper->runtime, size);
}

extern "C"
JNIEXPORT void JNICALL
Java_com_whl_quickjs_wrapper_QuickJSContext_dumpMemoryUsage(JNIEnv *env, jclass clazz,
                                                            jlong runtime, jstring file_name) {
    auto wrapper = QuickJSHandleTable::instance().acquireByRuntime(
        reinterpret_cast<JSRuntime*>(runtime));
    if (!wrapper) {
        return;
    }
    CallGuard guard(wrapper.get());
    if (!guard.engaged()) {
        return;
    }

    if (file_name == nullptr) {
        JSMemoryUsage stats;
        JS_ComputeMemoryUsage(wrapper->runtime, &stats);
        JS_DumpMemoryUsage(stdout, &stats, wrapper->runtime);
    } else {
        const char *path = env->GetStringUTFChars(file_name, JNI_FALSE);
        if (!path) {
            if (env->ExceptionCheck()) env->ExceptionClear();
            env->ThrowNew(env->FindClass("java/lang/NullPointerException"), "Failed to convert file path");
            return;
        }
        auto file = fopen(path, "w");
        env->ReleaseStringUTFChars(file_name, path);
        if (!file) {
            env->ThrowNew(env->FindClass("java/lang/NullPointerException"), "File cannot be null");
            return;
        }

        JSMemoryUsage stats;
        JS_ComputeMemoryUsage(wrapper->runtime, &stats);
        JS_DumpMemoryUsage(file, &stats, wrapper->runtime);

        fclose(file);
    }
}

extern "C"
JNIEXPORT void JNICALL
Java_com_whl_quickjs_wrapper_QuickJSContext_dumpObjects(JNIEnv *env, jobject thiz, jlong runtime,
                                                        jstring file_name) {
    auto wrapper = QuickJSHandleTable::instance().acquireByRuntime(
        reinterpret_cast<JSRuntime*>(runtime));
    if (!wrapper) {
        return;
    }
    CallGuard guard(wrapper.get());
    if (!guard.engaged()) {
        return;
    }

    if (file_name == nullptr) {
        JS_DumpObjects(wrapper->runtime);
    } else {
        const char *path = env->GetStringUTFChars(file_name, JNI_FALSE);
        if (!path) {
            if (env->ExceptionCheck()) env->ExceptionClear();
            env->ThrowNew(env->FindClass("java/lang/NullPointerException"), "Failed to convert file path");
            return;
        }
#if !defined(_WIN32)
        /* 用 fd 级重定向替代 freopen + fclose(stdout)：后者会永久关闭 stdout，
         * 导致后续所有 Java/native 日志输出失效。 */
        FILE *file = fopen(path, "w");
        env->ReleaseStringUTFChars(file_name, path);
        if (!file) {
            env->ThrowNew(env->FindClass("java/lang/NullPointerException"), "File cannot be null");
            return;
        }
        fflush(stdout);
        int saved_stdout = dup(fileno(stdout));
        if (saved_stdout >= 0) {
            dup2(fileno(file), fileno(stdout));
        }

        JSMemoryUsage stats;
        JS_ComputeMemoryUsage(wrapper->runtime, &stats);
        JS_DumpMemoryUsage(stdout, &stats, wrapper->runtime);
        JS_DumpObjects(wrapper->runtime);
        fflush(stdout);

        if (saved_stdout >= 0) {
            dup2(saved_stdout, fileno(stdout));
            close(saved_stdout);
        }
        fclose(file);
#else
        auto file = freopen(path, "w", stdout);
        env->ReleaseStringUTFChars(file_name, path);
        if (!file) {
            env->ThrowNew(env->FindClass("java/lang/NullPointerException"), "File cannot be null");
            return;
        }

        JSMemoryUsage stats;
        JS_ComputeMemoryUsage(wrapper->runtime, &stats);
        JS_DumpMemoryUsage(stdout, &stats, wrapper->runtime);
        JS_DumpObjects(wrapper->runtime);
        fflush(stdout);
#endif
    }

}

extern "C"
JNIEXPORT jlong JNICALL
Java_com_whl_quickjs_wrapper_QuickJSContext_getMemoryUsedSize(JNIEnv *env, jobject thiz,
                                                               jlong runtime) {
    auto wrapper = QuickJSHandleTable::instance().acquireByRuntime(
        reinterpret_cast<JSRuntime*>(runtime));
    if (!wrapper) {
        return 0;
    }
    CallGuard guard(wrapper.get());
    if (!guard.engaged()) {
        return 0;
    }
    JSMemoryUsage usage;
    JS_ComputeMemoryUsage(wrapper->runtime, &usage);
    return (jlong)usage.memory_used_size;
}

/* ─── 执行中断/超时入口（通过句柄表安全访问） ─── */

/* P0: 请求中断当前正在执行的 JS（跨线程安全）。
 * 通过句柄表获取 shared_ptr，保证调用期间 wrapper 存活。
 * interruptEvaluation() 内部使用 atomic 标志和互斥锁，
 * 不直接访问 JSContext，可安全从非创建线程调用。
 * P1: 不使用 CallGuard——interruptEvaluation 需要在 JS 执行期间设置中断标志，
 * 若持有 execMutex 会阻塞直到 JS 执行结束，反而无法中断。
 * interruptMutex 已保护 interruptState 的并发访问。 */
extern "C"
JNIEXPORT void JNICALL
Java_com_whl_quickjs_wrapper_QuickJSContext_interruptEvaluation(JNIEnv *env, jobject thiz,
                                                                jlong context) {
    auto wrapper = QuickJSHandleTable::instance().acquire(static_cast<QuickJSHandleTable::Handle>(context));
    if (wrapper) {
        wrapper->interruptEvaluation();
    }
}

/* P0: 设置下次 JS 执行的超时（毫秒）。
 * timeoutMs <= 0 表示禁用超时。
 * 通过句柄表获取 shared_ptr，保证调用期间 wrapper 存活。
 * P1: 不使用 CallGuard——仅设置 timeoutMs 值，不执行 JS，不访问 context。
 * interruptMutex 已保护 timeoutMs 的并发写入。 */
extern "C"
JNIEXPORT void JNICALL
Java_com_whl_quickjs_wrapper_QuickJSContext_setEvaluationTimeout(JNIEnv *env, jobject thiz,
                                                                jlong context, jlong timeoutMs) {
    auto wrapper = QuickJSHandleTable::instance().acquire(static_cast<QuickJSHandleTable::Handle>(context));
    if (wrapper) {
        wrapper->setEvaluationTimeout(static_cast<int64_t>(timeoutMs));
    }
}
