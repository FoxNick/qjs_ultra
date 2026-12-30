/*
 * quickjs_wrapper.cpp - QuickJS JNI 包装器主实现文件
 *
 * 实现 QuickJSWrapper 类，封装 QuickJS 引擎的初始化、模块加载、
脚本执行和内存管理。提供 Java/JNI 接口供 Android 层调用。
主要功能：
  - 创建和销毁 JSRuntime/JSContext
  - 注册内置模块（crypto/webcrypto/buffer/fs/zlib/sqlite/wasm 等）
  - 执行 JS 脚本并处理 Promise 微任务
  - JS 异常到 Java 异常的转换
  - 模块导入与 require() 支持
 *
 * Copyright (C) QuickJS Native 项目 contributors
 */

//
// Created by yonglan.whl on 2021/7/14.
//
#include "quickjs_wrapper.h"
#include <cstring>
#include <cmath>
#include <atomic>
#include <new>

#define MAX_SAFE_INTEGER (((int64_t)1 << 53) - 1)

/* 定义在下方 utf16ToUtf8 之后；此处前向声明供 throwJavaException 使用 */
static jstring utf8ToJavaString(JNIEnv *env, const char *s, size_t len);

// util
static string getJavaName(JNIEnv* env, jobject javaClass) {
    auto classType = env->GetObjectClass(javaClass);
    if (!classType || env->ExceptionCheck()) {
        if (env->ExceptionCheck()) env->ExceptionClear();
        if (classType) env->DeleteLocalRef(classType);
        return {};
    }
    const auto method = env->GetMethodID(classType, "getName", "()Ljava/lang/String;");
    if (!method || env->ExceptionCheck()) {
        if (env->ExceptionCheck()) env->ExceptionClear();
        env->DeleteLocalRef(classType);
        return {};
    }
    auto javaString = (jstring)(env->CallObjectMethod(javaClass, method));
    if (!javaString || env->ExceptionCheck()) {
        /* FIX: CallObjectMethod 失败或返回 null */
        if (env->ExceptionCheck()) env->ExceptionClear();
        if (javaString) env->DeleteLocalRef(javaString);
        env->DeleteLocalRef(classType);
        return {};
    }
    const auto s = env->GetStringUTFChars(javaString, nullptr);
    if (!s) {
        /* FIX: GetStringUTFChars 失败（OOM 或已抛异常） */
        if (env->ExceptionCheck()) env->ExceptionClear();
        env->DeleteLocalRef(javaString);
        env->DeleteLocalRef(classType);
        return {};
    }

    std::string str(s);
    env->ReleaseStringUTFChars(javaString, s);
    env->DeleteLocalRef(javaString);
    env->DeleteLocalRef(classType);
    return str;
}

static void tryToTriggerOnError(JSContext *ctx, JSValueConst *error) {
    JSValue global = JS_GetGlobalObject(ctx);
    JSValue onerror = JS_GetPropertyStr(ctx, global, "onError");
    if (JS_IsNull(onerror)) {
        // may be lowercase
        onerror = JS_GetPropertyStr(ctx, global, "onerror");
    }

    if (JS_IsNullOrUndefined(onerror)) {
        JS_FreeValue(ctx, onerror);
        JS_FreeValue(ctx, global);
        return;
    }

    JSValue ret = JS_Call(ctx, onerror, global, 1, error);
    if (JS_IsException(ret) && JS_HasException(ctx)) {
        /* onerror 自身抛异常：清掉避免污染后续 getJSErrorStr 属性读取 */
        JSValue exc = JS_GetException(ctx);
        JS_FreeValue(ctx, exc);
    }
    JS_FreeValue(ctx, ret);
    JS_FreeValue(ctx, onerror);
    JS_FreeValue(ctx, global);
}

static string getJSErrorStr(JSContext *ctx, JSValueConst error) {
    JSValue val;
    bool is_error;
    is_error = JS_IsError(error);
    string jsException;
    if (is_error) {
        tryToTriggerOnError(ctx, &error);

        JSValue message = JS_GetPropertyStr(ctx, error, "message");
        if (JS_IsException(message)) {
            if (JS_HasException(ctx)) {
                JSValue exc = JS_GetException(ctx);
                JS_FreeValue(ctx, exc);
            }
        } else {
            const char *msg_str = JS_ToCString(ctx, message);
            if (msg_str) jsException += msg_str;
            if (!msg_str && JS_HasException(ctx)) {
                JSValue exc = JS_GetException(ctx);
                JS_FreeValue(ctx, exc);
            }
            JS_FreeCString(ctx, msg_str);
        }
        JS_FreeValue(ctx, message);

        val = JS_GetPropertyStr(ctx, error, "stack");
        if (JS_IsException(val)) {
            if (JS_HasException(ctx)) {
                JSValue exc = JS_GetException(ctx);
                JS_FreeValue(ctx, exc);
            }
        } else if (!JS_IsUndefined(val)) {
            jsException += "\n";

            const char *stack_str = JS_ToCString(ctx, val);
            if (stack_str) jsException += stack_str;
            if (!stack_str && JS_HasException(ctx)) {
                JSValue exc = JS_GetException(ctx);
                JS_FreeValue(ctx, exc);
            }
            JS_FreeCString(ctx, stack_str);
        }
        JS_FreeValue(ctx, val);
    } else {
        const char *error_str = JS_ToCString(ctx, error);
        if (error_str) jsException += error_str;
        if (!error_str && JS_HasException(ctx)) {
            JSValue exc = JS_GetException(ctx);
            JS_FreeValue(ctx, exc);
        }
        JS_FreeCString(ctx, error_str);
    }
    return jsException;
}

static string getJSErrorStr(JSContext *ctx) {
    if (!JS_HasException(ctx)) {
        return "JS exception";
    }
    JSValue error = JS_GetException(ctx);
    string error_str = getJSErrorStr(ctx, error);
    JS_FreeValue(ctx, error);
    return error_str;
}

static void throwJavaException(JNIEnv *env, const char *exceptionClass, const char *fmt, ...) {
    char msg[512];
    va_list args;
    va_start (args, fmt);
    vsnprintf(msg, sizeof(msg), fmt, args);
    va_end (args);
    /* FIX: 若已有 pending exception，先清除避免干扰后续 JNI 调用 */
    if (env->ExceptionCheck()) {
        env->ExceptionClear();
    }
    jclass e = env->FindClass(exceptionClass);
    if (!e || env->ExceptionCheck()) {
        /* FIX: FindClass 失败，用 RuntimeException 兜底 */
        env->ExceptionClear();
        if (e) env->DeleteLocalRef(e);
        jclass re = env->FindClass("java/lang/RuntimeException");
        if (re) {
            env->ThrowNew(re, msg);
            env->DeleteLocalRef(re);
        }
        return;
    }
    env->ThrowNew(e, msg);
    env->DeleteLocalRef(e);
}

static void throwJSException(JNIEnv *env, const char* msg) {
    if (env->ExceptionCheck()) {
        return;
    }

    jclass e = env->FindClass("com/whl/quickjs/wrapper/QuickJSException");
    if (!e || env->ExceptionCheck()) {
        /* FIX: FindClass 失败，清理后用 RuntimeException 兜底 */
        env->ExceptionClear();
        if (e) env->DeleteLocalRef(e);
        jclass re = env->FindClass("java/lang/RuntimeException");
        if (re) {
            env->ThrowNew(re, msg);
            env->DeleteLocalRef(re);
        }
        /* 若 RuntimeException 也找不到，已无法抛出，静默返回 */
        return;
    }
    jmethodID init = env->GetMethodID(e, "<init>", "(Ljava/lang/String;Z)V");
    if (!init || env->ExceptionCheck()) {
        /* FIX: GetMethodID 失败，清理后用 ThrowNew 兜底 */
        env->ExceptionClear();
        env->ThrowNew(e, msg);
        env->DeleteLocalRef(e);
        return;
    }
    jstring ret = utf8ToJavaString(env, msg, strlen(msg));
    if (!ret || env->ExceptionCheck()) {
        /* FIX: NewStringUTF 失败（OOM），清理后用 ThrowNew 兜底 */
        env->ExceptionClear();
        env->ThrowNew(e, msg);
        env->DeleteLocalRef(e);
        return;
    }
    auto t = (jthrowable)env->NewObject(e, init, ret, JNI_TRUE);
    if (!t || env->ExceptionCheck()) {
        /* FIX: NewObject 失败，清理后用 ThrowNew 兜底 */
        env->ExceptionClear();
        if (t) env->DeleteLocalRef(t);
        env->ThrowNew(e, msg);
    } else {
        env->Throw(t);
    }
    env->DeleteLocalRef(ret);
    env->DeleteLocalRef(e);
}

/**
 * P0: 中断/超时触发时抛出 QuickJSInterruptedException。
 */
static void throwJSInterruptedException(JNIEnv *env) {
    if (env->ExceptionCheck()) {
        return;
    }
    jclass e = env->FindClass("com/whl/quickjs/wrapper/QuickJSInterruptedException");
    if (!e || env->ExceptionCheck()) {
        /* FIX: FindClass 失败，清理后用 RuntimeException 兜底 */
        env->ExceptionClear();
        if (e) env->DeleteLocalRef(e);
        jclass re = env->FindClass("java/lang/RuntimeException");
        if (re) {
            env->ThrowNew(re, "JS execution interrupted (cancelled or timed out)");
            env->DeleteLocalRef(re);
        }
        return;
    }
    jmethodID init = env->GetMethodID(e, "<init>", "(Ljava/lang/String;)V");
    if (!init || env->ExceptionCheck()) {
        /* FIX: GetMethodID 失败，清理后用 ThrowNew 兜底 */
        env->ExceptionClear();
        env->ThrowNew(e, "JS execution interrupted (cancelled or timed out)");
        env->DeleteLocalRef(e);
        return;
    }
    jstring msg = env->NewStringUTF("JS execution interrupted (cancelled or timed out)");
    if (!msg || env->ExceptionCheck()) {
        /* FIX: NewStringUTF 失败（OOM），清理后用 ThrowNew 兜底 */
        env->ExceptionClear();
        env->ThrowNew(e, "JS execution interrupted (cancelled or timed out)");
        env->DeleteLocalRef(e);
        return;
    }
    auto t = (jthrowable)env->NewObject(e, init, msg);
    if (!t || env->ExceptionCheck()) {
        /* FIX: NewObject 失败，清理后用 ThrowNew 兜底 */
        env->ExceptionClear();
        if (t) env->DeleteLocalRef(t);
        env->ThrowNew(e, "JS execution interrupted (cancelled or timed out)");
    } else {
        env->Throw(t);
    }
    env->DeleteLocalRef(msg);
    env->DeleteLocalRef(e);
}

static void throwJSException(JNIEnv *env, JSContext *ctx) {
    /* P0: 若中断/超时已触发，抛出 QuickJSInterruptedException 而非普通异常 */
    JSRuntime *rt = JS_GetRuntime(ctx);
    auto wrapper = reinterpret_cast<QuickJSWrapper*>(JS_GetRuntimeOpaque(rt));
    if (wrapper && qjs_interrupt_fired(wrapper->interruptState)) {
        /* 中断/超时同样会在 QuickJS 侧留下 pending exception；不清理会污染
         * 后续 evaluate/call 调用。 */
        if (JS_HasException(ctx)) {
            JSValue exc = JS_GetException(ctx);
            JS_FreeValue(ctx, exc);
        }
        throwJSInterruptedException(env);
        return;
    }
    string error = getJSErrorStr(ctx);
    throwJSException(env, error.c_str());
}

// js function callback：turbo C closure 直连（省去 JSFuncCallback 对象 +
// func_data 数组的分配，Java→JS 回调高频路径更轻）

struct JsFnCallbackOpaque {
    const QuickJSWrapper *wrapper;
    int callbackId;
};

static void jsFnCallbackFinalizer(void *opaque) {
    auto *data = static_cast<JsFnCallbackOpaque *>(opaque);
    if (!data) return;
    if (data->wrapper) {
        data->wrapper->removeCallFunction(data->callbackId);
    }
    delete data;
}

static JSValue jsFnClosure(JSContext *ctx,
                           JSValueConst this_obj,
                           int argc, JSValueConst *argv,
                           int magic, void *opaque) {
    (void)magic;
    auto *data = static_cast<JsFnCallbackOpaque *>(opaque);
    if (!data) {
        return JS_ThrowTypeError(ctx, "invalid Java callback");
    }
    const QuickJSWrapper *wrapper = data->wrapper;
    if (!wrapper) {
        wrapper = reinterpret_cast<const QuickJSWrapper*>(
            JS_GetRuntimeOpaque(JS_GetRuntime(ctx)));
    }
    if (!wrapper) {
        return JS_ThrowTypeError(ctx, "QuickJSContext has been destroyed");
    }
    return const_cast<QuickJSWrapper *>(wrapper)->jsFuncCall(
        data->callbackId, this_obj, argc, argv);
}

/* P0: Java 字符串（UTF-16 码元序列）→ 合法 UTF-8 字节序列。
 * 未配对代理项映射为 U+FFFD（替换字符），保证输出总是合法 UTF-8，
 * 供 JS_NewStringLen 使用；GetStringUTFChars 的 modified UTF-8（CESU-8）
 * 路径无法正确处理增补平面字符，此函数是字符串双向转换的关键补齐。 */
static void utf16ToUtf8(const uint16_t *src, size_t srcLen, std::string &out) {
    out.clear();
    out.reserve(srcLen * 3);
    size_t i = 0;
    while (i < srcLen) {
        uint32_t cp = src[i];
        i++;
        if (cp >= 0xD800 && cp <= 0xDBFF) {
            if (i < srcLen && src[i] >= 0xDC00 && src[i] <= 0xDFFF) {
                cp = 0x10000 + ((cp - 0xD800) << 10) + (src[i] - 0xDC00);
                i++;
            } else {
                cp = 0xFFFD; /* 孤立高代理 */
            }
        } else if (cp >= 0xDC00 && cp <= 0xDFFF) {
            cp = 0xFFFD; /* 孤立低代理 */
        }
        if (cp < 0x80) {
            out.push_back(static_cast<char>(cp));
        } else if (cp < 0x800) {
            out.push_back(static_cast<char>(0xC0 | (cp >> 6)));
            out.push_back(static_cast<char>(0x80 | (cp & 0x3F)));
        } else if (cp < 0x10000) {
            out.push_back(static_cast<char>(0xE0 | (cp >> 12)));
            out.push_back(static_cast<char>(0x80 | ((cp >> 6) & 0x3F)));
            out.push_back(static_cast<char>(0x80 | (cp & 0x3F)));
        } else {
            out.push_back(static_cast<char>(0xF0 | (cp >> 18)));
            out.push_back(static_cast<char>(0x80 | ((cp >> 12) & 0x3F)));
            out.push_back(static_cast<char>(0x80 | ((cp >> 6) & 0x3F)));
            out.push_back(static_cast<char>(0x80 | (cp & 0x3F)));
        }
    }
}

/* Java String（UTF-16）→ 标准 UTF-8（NUL 结尾），失败返回 false。
 * 替代 GetStringUTFChars：后者产出 modified UTF-8（CESU-8），增补平面字符
 * 与内嵌 NUL 均会破坏 JS 源码/属性名/模块名的语义。 */
static bool javaStringToUtf8(JNIEnv *env, jstring jstr, std::string &out) {
    out.clear();
    if (!jstr) return true;
    const jchar *u16 = env->GetStringChars(jstr, nullptr);
    if (!u16) {
        if (env->ExceptionCheck()) env->ExceptionClear();
        return false;
    }
    const jsize len = env->GetStringLength(jstr);
    utf16ToUtf8(u16, static_cast<size_t>(len), out);
    env->ReleaseStringChars(jstr, u16);
    return true;
}

/* 标准 UTF-8 → Java String（UTF-16）。替代 NewStringUTF：
 * 后者按 modified UTF-8 解析，增补平面字符会乱码、内嵌 NUL 截断。 */
static jstring utf8ToJavaString(JNIEnv *env, const char *s, size_t len) {
    if (!s) return nullptr;
    bool ascii = true;
    for (size_t i = 0; i < len; i++) {
        unsigned char c = static_cast<unsigned char>(s[i]);
        if (c >= 0x80 || c == 0) {
            ascii = false;
            break;
        }
    }
    if (ascii && s[len] == '\0') {
        return env->NewStringUTF(s);
    }
    std::vector<jchar> u16;
    u16.reserve(len);
    size_t i = 0;
    while (i < len) {
        unsigned char c = static_cast<unsigned char>(s[i++]);
        uint32_t cp;
        if (c < 0x80) {
            cp = c;
        } else if ((c & 0xE0) == 0xC0 && i < len) {
            unsigned char c2 = static_cast<unsigned char>(s[i]);
            if ((c2 & 0xC0) != 0x80) {
                cp = 0xFFFD;
            } else {
                cp = ((c & 0x1F) << 6) | (c2 & 0x3F);
                i++;
                if (cp < 0x80) cp = 0xFFFD;
            }
        } else if ((c & 0xF0) == 0xE0 && i + 1 < len) {
            unsigned char c2 = static_cast<unsigned char>(s[i]);
            unsigned char c3 = static_cast<unsigned char>(s[i + 1]);
            if ((c2 & 0xC0) != 0x80 || (c3 & 0xC0) != 0x80) {
                cp = 0xFFFD;
            } else {
                cp = ((c & 0x0F) << 12) | ((c2 & 0x3F) << 6) | (c3 & 0x3F);
                i += 2;
                if (cp < 0x800 || (cp >= 0xD800 && cp <= 0xDFFF)) cp = 0xFFFD;
            }
        } else if ((c & 0xF8) == 0xF0 && i + 2 < len) {
            unsigned char c2 = static_cast<unsigned char>(s[i]);
            unsigned char c3 = static_cast<unsigned char>(s[i + 1]);
            unsigned char c4 = static_cast<unsigned char>(s[i + 2]);
            if ((c2 & 0xC0) != 0x80 || (c3 & 0xC0) != 0x80 ||
                (c4 & 0xC0) != 0x80) {
                cp = 0xFFFD;
            } else {
                cp = ((c & 0x07) << 18) | ((c2 & 0x3F) << 12) |
                     ((c3 & 0x3F) << 6) | (c4 & 0x3F);
                i += 3;
                if (cp < 0x10000 || cp > 0x10FFFF) cp = 0xFFFD;
            }
        } else {
            cp = 0xFFFD;
        }
        if (cp >= 0x10000) {
            cp -= 0x10000;
            u16.push_back(static_cast<jchar>(0xD800 + (cp >> 10)));
            u16.push_back(static_cast<jchar>(0xDC00 + (cp & 0x3FF)));
        } else {
            u16.push_back(static_cast<jchar>(cp));
        }
    }
    return env->NewString(u16.data(), static_cast<jsize>(u16.size()));
}

/* P2: JNI 局部引用帧 RAII——构造时 PushLocalFrame，析构时 PopLocalFrame。
 * 用于 Java 回调参数装箱、集合/数组递归转换等大量创建局部引用的路径，
 * 统一在作用域结束释放，避免深递归/大集合场景下局部引用表溢出。
 * 注意：JSValue 指向 QuickJS 堆而非 JNI 引用表，跨帧返回安全。 */
struct LocalFrameGuard {
    JNIEnv *env;
    bool active;
    explicit LocalFrameGuard(JNIEnv *e, jint capacity) : env(e) {
        active = (env->PushLocalFrame(capacity) == JNI_OK);
        if (!active && env->ExceptionCheck()) {
            env->ExceptionClear();
        }
    }
    ~LocalFrameGuard() {
        if (active) {
            env->PopLocalFrame(nullptr);
        }
    }
    LocalFrameGuard(const LocalFrameGuard &) = delete;
    LocalFrameGuard &operator=(const LocalFrameGuard &) = delete;
};

// js module
static char *jsModuleNormalizeFunc(JSContext *ctx, const char *module_base_name,
                                   const char *module_name, void *opaque) {
    auto wrapper = reinterpret_cast<const QuickJSWrapper*>(JS_GetRuntimeOpaque(JS_GetRuntime(ctx)));
    /* P2: 使用 getEnv() 获取当前线程有效 JNIEnv，避免跨线程使用缓存 jniEnv */
    auto env = wrapper->getEnv();
    if (!env) {
        JS_ThrowInternalError(ctx, "Failed to obtain JNIEnv for module normalization");
        return nullptr;
    }
    const char *base_name = module_base_name ? module_base_name : "";
    const char *req_name = module_name ? module_name : "";

    // module loader handle.
    /* P2: methodID 已在构造期缓存——回调线程为 Java 发起线程（本已 attached），
     * getEnv 不触发 attach，无需 JniEnvGuard */
    jmethodID getModuleLoaderM = wrapper->getModuleLoaderM;
    if (!getModuleLoaderM || env->ExceptionCheck()) {
        env->ExceptionClear();
        JS_ThrowInternalError(ctx, "Failed to get getModuleLoader method ID");
        return nullptr;
    }
    jobject moduleLoader = env->CallObjectMethod(wrapper->jniThiz, getModuleLoaderM);
    if (env->ExceptionCheck() || moduleLoader == nullptr) {
        if (env->ExceptionCheck()) env->ExceptionClear();
        JS_ThrowInternalError(ctx, "Failed to load module, the ModuleLoader can not be null!");
        return nullptr;
    }
    /* P2: methodID 已在构造期缓存 */
    jmethodID moduleNormalizeName = wrapper->moduleNormalizeNameM;
    if (!moduleNormalizeName || env->ExceptionCheck()) {
        env->ExceptionClear();
        JS_ThrowInternalError(ctx, "Failed to get moduleNormalizeName method ID");
        env->DeleteLocalRef(moduleLoader);
        return nullptr;
    }

    jstring j_module_base_name = utf8ToJavaString(env, base_name, strlen(base_name));
    if (!j_module_base_name) {
        /* FIX: 字符串转换失败（OOM），清除异常并返回错误 */
        env->ExceptionClear();
        JS_ThrowInternalError(ctx, "Failed to create Java string for module base name (out of memory)");
        env->DeleteLocalRef(moduleLoader);
        return nullptr;
    }
    jstring j_module_name = utf8ToJavaString(env, req_name, strlen(req_name));
    if (!j_module_name) {
        /* FIX: 字符串转换失败（OOM），清除异常并返回错误 */
        env->ExceptionClear();
        JS_ThrowInternalError(ctx, "Failed to create Java string for module name (out of memory)");
        env->DeleteLocalRef(j_module_base_name);
        env->DeleteLocalRef(moduleLoader);
        return nullptr;
    }
    auto result = env->CallObjectMethod(moduleLoader, moduleNormalizeName, j_module_base_name, j_module_name);
    if (env->ExceptionCheck()) {
        /* FIX: Java moduleLoader.moduleNormalizeName 抛异常，需捕获并传回 QuickJS */
        jthrowable jEx = env->ExceptionOccurred();
        env->ExceptionClear();
        JS_ThrowInternalError(ctx, "Java module loader threw exception during normalization");
        if (jEx) env->DeleteLocalRef(jEx);
        env->DeleteLocalRef(j_module_base_name);
        env->DeleteLocalRef(j_module_name);
        env->DeleteLocalRef(moduleLoader);
        return nullptr;
    }
    if (result == nullptr) {
        /* FIX: 这是 QuickJS 引擎回调，不是 JNI 入口点。
         * 应使用 JS_ThrowInternalError 设置 QuickJS 异常，而非 throwJSException 抛 Java 异常。
         * throwJSException 在此上下文中设置的 Java pending exception 对 QuickJS 引擎不可见，
         * 可能导致引擎继续执行并产生未定义行为。 */
        JS_ThrowInternalError(ctx, "Failed to load module, cause moduleName was null!");
        env->DeleteLocalRef(j_module_base_name);
        env->DeleteLocalRef(j_module_name);
        env->DeleteLocalRef(moduleLoader);
        return nullptr;
    }

    env->DeleteLocalRef(j_module_base_name);
    env->DeleteLocalRef(j_module_name);
    env->DeleteLocalRef(moduleLoader);

    /* 引擎用 js_free(ctx, ret) 释放返回值，必须用 js_malloc 分配 */
    std::string normalized;
    if (!javaStringToUtf8(env, (jstring) result, normalized)) {
        JS_ThrowInternalError(ctx, "Failed to convert normalized module name to UTF-8");
        env->DeleteLocalRef(result);
        return nullptr;
    }
    env->DeleteLocalRef(result);
    char *ret = (char *)js_malloc(ctx, normalized.size() + 1);
    if (!ret) {
        JS_ThrowOutOfMemory(ctx);
        return nullptr;
    }
    memcpy(ret, normalized.c_str(), normalized.size() + 1);
    return ret;
}

static int json_module_init(JSContext *ctx, JSModuleDef *m)
{
    JSValue val;
    val = JS_GetModulePrivateValue(ctx, m);
    /* JS_SetModuleExport 消费 val，失败返回 -1（异常已挂起） */
    return JS_SetModuleExport(ctx, m, "default", val);
}

static JSModuleDef *create_json_module(JSContext *ctx, const char *module_name, JSValue val)
{
    JSModuleDef *m;
    m = JS_NewCModule(ctx, module_name, json_module_init);
    if (!m) {
        JS_FreeValue(ctx, val);
        return NULL;
    }
    /* only export the "default" symbol which will contain the JSON object */
    JS_AddModuleExport(ctx, m, "default");
    JS_SetModulePrivateValue(ctx, m, val);
    return m;
}

/* return > 0 if the attributes indicate a JSON module */
static int js_module_test_json(JSContext *ctx, JSValueConst attributes)
{
    JSValue str;
    const char *cstr;
    size_t len;
    bool res;

    if (JS_IsUndefined(attributes))
        return FALSE;
    str = JS_GetPropertyStr(ctx, attributes, "type");
    if (!JS_IsString(str)) {
        JS_FreeValue(ctx, str);
        if (JS_HasException(ctx)) {
            JSValue exc = JS_GetException(ctx);
            JS_FreeValue(ctx, exc);
        }
        return FALSE;
    }
    cstr = JS_ToCStringLen(ctx, &len, str);
    JS_FreeValue(ctx, str);
    if (!cstr) {
        if (JS_HasException(ctx)) {
            JSValue exc = JS_GetException(ctx);
            JS_FreeValue(ctx, exc);
        }
        return FALSE;
    }
    /* XXX: raise an error if unknown type ? */
    if (len == 4 && !memcmp(cstr, "json", len)) {
        res = 1;
    } else if (len == 5 && !memcmp(cstr, "json5", len)) {
        res = 2;
    } else {
        res = 0;
    }
    JS_FreeCString(ctx, cstr);
    return res;
}

static int js_module_check_attributes(JSContext *ctx, void *opaque,
                                      JSValueConst attributes)
{
    JSPropertyEnum *tab;
    uint32_t i, len;
    int ret;
    const char *cstr;
    size_t cstr_len;

    if (JS_GetOwnPropertyNames(ctx, &tab, &len, attributes, JS_GPN_ENUM_ONLY | JS_GPN_STRING_MASK))
        return -1;
    ret = 0;
    for(i = 0; i < len; i++) {
        cstr = JS_AtomToCStringLen(ctx, &cstr_len, tab[i].atom);
        if (!cstr) {
            ret = -1;
            break;
        }
        if (!(cstr_len == 4 && !memcmp(cstr, "type", cstr_len))) {
            JS_ThrowTypeError(ctx, "import attribute '%s' is not supported", cstr);
            ret = -1;
        }
        JS_FreeCString(ctx, cstr);
        if (ret)
            break;
    }
    JS_FreePropertyEnum(ctx, tab, len);
    return ret;
}

static JSModuleDef *
jsModuleLoaderFunc(JSContext *ctx, const char *module_name, void *opaque, JSValueConst attributes) {
    auto wrapper = reinterpret_cast<const QuickJSWrapper*>(JS_GetRuntimeOpaque(JS_GetRuntime(ctx)));
    /* P2: 使用 getEnv() 获取当前线程有效 JNIEnv */
    auto env = wrapper->getEnv();
    if (!env) {
        JS_ThrowInternalError(ctx, "Failed to obtain JNIEnv for module loading");
        return nullptr;
    }
    auto arg = utf8ToJavaString(env, module_name ? module_name : "",
                                module_name ? strlen(module_name) : 0);
    if (!arg) {
        /* FIX: 字符串转换失败（OOM），清除异常并返回错误 */
        env->ExceptionClear();
        JS_ThrowInternalError(ctx, "Failed to create Java string for module name (out of memory)");
        return nullptr;
    }

    // module loader handle.
    /* P2: methodID 已在构造期缓存——回调线程为 Java 发起线程（本已 attached），
     * getEnv 不触发 attach，无需 JniEnvGuard */
    jmethodID getModuleLoaderM = wrapper->getModuleLoaderM;
    if (!getModuleLoaderM || env->ExceptionCheck()) {
        env->ExceptionClear();
        JS_ThrowInternalError(ctx, "Failed to get getModuleLoader method ID");
        env->DeleteLocalRef(arg);
        return (JSModuleDef *) JS_VALUE_GET_PTR(JS_EXCEPTION);
    }
    jobject moduleLoader = env->CallObjectMethod(wrapper->jniThiz, getModuleLoaderM);
    if (env->ExceptionCheck() || moduleLoader == nullptr) {
        if (env->ExceptionCheck()) env->ExceptionClear();
        JS_ThrowInternalError(ctx, "Failed to load module, the ModuleLoader can not be null!");
        env->DeleteLocalRef(arg);
        return (JSModuleDef *) JS_VALUE_GET_PTR(JS_EXCEPTION);
    }

    /* P2: methodID 已在构造期缓存 */
    jmethodID isBytecodeModeM = wrapper->isBytecodeModeM;
    if (!isBytecodeModeM || env->ExceptionCheck()) {
        env->ExceptionClear();
        JS_ThrowInternalError(ctx, "Failed to get isBytecodeMode method ID");
        env->DeleteLocalRef(arg);
        env->DeleteLocalRef(moduleLoader);
        return (JSModuleDef *) JS_VALUE_GET_PTR(JS_EXCEPTION);
    }
    bool isBytecodeModule = env->CallBooleanMethod(moduleLoader, isBytecodeModeM);
    if (env->ExceptionCheck()) {
        env->ExceptionClear();
        JS_ThrowInternalError(ctx, "Java module loader threw exception in isBytecodeMode()");
        env->DeleteLocalRef(arg);
        env->DeleteLocalRef(moduleLoader);
        return nullptr;
    }

    void *m;
    if (isBytecodeModule) {
        /* P2: methodID 已在构造期缓存 */
        jmethodID getModuleBytecode = wrapper->getModuleBytecodeM;
        if (!getModuleBytecode || env->ExceptionCheck()) {
            env->ExceptionClear();
            JS_ThrowInternalError(ctx, "Failed to get getModuleBytecode method ID");
            env->DeleteLocalRef(arg);
            env->DeleteLocalRef(moduleLoader);
            return (JSModuleDef *) JS_VALUE_GET_PTR(JS_EXCEPTION);
        }

        auto bytecode = (jbyteArray) (env->CallObjectMethod(moduleLoader, getModuleBytecode, arg));
        if (env->ExceptionCheck()) {
            /* Java 回调抛异常：必须清除 JNI pending 异常再继续 JNI/JS 调用 */
            env->ExceptionClear();
            JS_ThrowInternalError(ctx, "Java module loader threw exception in getModuleBytecode()");
            if (bytecode) env->DeleteLocalRef(bytecode);
            env->DeleteLocalRef(arg);
            env->DeleteLocalRef(moduleLoader);
            return nullptr;
        }
        if (bytecode == nullptr) {
            /* FIX: QuickJS 引擎回调中，应设置 QuickJS 异常而非 Java 异常 */
            JS_ThrowInternalError(ctx, "Failed to load module, cause bytecode was null!");
            env->DeleteLocalRef(arg);
            env->DeleteLocalRef(moduleLoader);
            return nullptr;
        }
        auto fg = JS_READ_OBJ_BYTECODE;
        if (has_suffix(module_name, ".json") || has_suffix(module_name, ".json5")) {
            fg = 0;
        }
        const auto buffer = env->GetByteArrayElements(bytecode, nullptr);
        if (!buffer) {
            /* FIX: GetByteArrayElements 失败（OOM 或已抛异常），清 JNI 异常并设置 JS 异常 */
            if (env->ExceptionCheck()) env->ExceptionClear();
            JS_ThrowInternalError(ctx, "Failed to get module bytecode elements (out of memory)");
            env->DeleteLocalRef(bytecode);
            env->DeleteLocalRef(arg);
            env->DeleteLocalRef(moduleLoader);
            return nullptr;
        }
        const auto bufferLength = env->GetArrayLength(bytecode);
        auto obj = JS_ReadObject(ctx, reinterpret_cast<const uint8_t*>(buffer), bufferLength, fg);
        env->ReleaseByteArrayElements(bytecode, buffer, JNI_ABORT);

        if (JS_IsException(obj)) {
            /* FIX: 这是 QuickJS 引擎回调。JS_ReadObject 失败时 pending exception 已设置在 ctx 中。
             * 不应调用 throwJSException(env, ctx) 消费它——那会使引擎找不到原始异常，
             * 只能产生泛化的 "could not load module" 错误，丢失具体错误信息（如语法错误行号）。
             * 正确做法：释放异常哨兵值，保留 pending exception，返回 NULL 让引擎自行传播。 */
            JS_FreeValue(ctx, obj);
            env->DeleteLocalRef(bytecode);
            env->DeleteLocalRef(arg);
            env->DeleteLocalRef(moduleLoader);
            return nullptr;
        }
        if (has_suffix(module_name, ".json") || has_suffix(module_name, ".json5")) {
            m = create_json_module(ctx, module_name, obj);
            env->DeleteLocalRef(bytecode);
        } else {
            if (JS_ResolveModule(ctx, obj)) {
                JS_FreeValue(ctx, obj);
                /* FIX: 引擎回调中保留 pending exception，不消费。返回 NULL 让引擎自行传播。 */
                env->DeleteLocalRef(bytecode);
                env->DeleteLocalRef(arg);
                env->DeleteLocalRef(moduleLoader);
                return nullptr;
            }
            if (js_module_set_import_meta(ctx, obj, FALSE, FALSE, module_name) < 0) {
                JS_FreeValue(ctx, obj);
                env->DeleteLocalRef(bytecode);
                env->DeleteLocalRef(arg);
                env->DeleteLocalRef(moduleLoader);
                return nullptr;
            }

            m = JS_VALUE_GET_PTR(obj);
            JS_FreeValue(ctx, obj);
            env->DeleteLocalRef(bytecode);
        }
    } else {
    /* P2: methodID 已在构造期缓存（见构造函数 CACHE_METHOD 区） */
    jmethodID getModuleStringCode = wrapper->getModuleStringCodeM;
        if (!getModuleStringCode || env->ExceptionCheck()) {
            env->ExceptionClear();
            JS_ThrowInternalError(ctx, "Failed to get getModuleStringCode method ID");
            env->DeleteLocalRef(arg);
            env->DeleteLocalRef(moduleLoader);
            return (JSModuleDef *) JS_VALUE_GET_PTR(JS_EXCEPTION);
        }

        auto result = env->CallObjectMethod(moduleLoader, getModuleStringCode, arg);
        if (env->ExceptionCheck()) {
            env->ExceptionClear();
            JS_ThrowInternalError(ctx, "Java module loader threw exception in getModuleStringCode()");
            if (result) env->DeleteLocalRef(result);
            env->DeleteLocalRef(arg);
            env->DeleteLocalRef(moduleLoader);
            return nullptr;
        }
        if (result == nullptr) {
            /* FIX: QuickJS 引擎回调中，应设置 QuickJS 异常而非 Java 异常 */
            JS_ThrowInternalError(ctx, "Failed to load module, cause string code was null!");
            env->DeleteLocalRef(arg);
            env->DeleteLocalRef(moduleLoader);
            return nullptr;
        }

        std::string script_utf8;
        if (!javaStringToUtf8(env, (jstring) result, script_utf8)) {
            /* 转换失败（OOM/异常）：清 JNI 异常并设置 JS 异常 */
            if (env->ExceptionCheck()) env->ExceptionClear();
            JS_ThrowInternalError(ctx, "Failed to convert module source to UTF-8 (out of memory)");
            env->DeleteLocalRef(result);
            env->DeleteLocalRef(arg);
            env->DeleteLocalRef(moduleLoader);
            return nullptr;
        }
        const char *script = script_utf8.c_str();
        int scriptLen = (int) script_utf8.size();
        int res = js_module_test_json(ctx, attributes);
        if (has_suffix(module_name, ".json") || res > 0) {
            /* compile as JSON or JSON5 depending on "type" */
            JSValue val;
            int flags;
            if (res == 2)
                flags = JS_PARSE_JSON_EXT;
            else
                flags = 0;
            val = JS_ParseJSON2(ctx, script, scriptLen, module_name, flags);
            if (JS_IsException(val)) {
                /* FIX: 引擎回调中保留 pending exception，不消费。返回 NULL 让引擎自行传播。 */
                JS_FreeValue(ctx, val);
                env->DeleteLocalRef(result);
                env->DeleteLocalRef(arg);
                env->DeleteLocalRef(moduleLoader);
                return nullptr;
            }
            m = create_json_module(ctx, module_name, val);
            env->DeleteLocalRef(result);
        } else {
            JSValue func_val = JS_Eval(ctx, script, scriptLen, module_name,
                                       JS_EVAL_TYPE_MODULE | JS_EVAL_FLAG_COMPILE_ONLY);
            if (JS_IsException(func_val)) {
                /* FIX: 引擎回调中保留 pending exception，不消费。返回 NULL 让引擎自行传播。 */
                JS_FreeValue(ctx, func_val);
                env->DeleteLocalRef(result);
                env->DeleteLocalRef(arg);
                env->DeleteLocalRef(moduleLoader);
                return nullptr;
            }
            /* turbo 不在 JS_GetImportMeta 自动补 url/main，loader 内显式填充 */
            if (js_module_set_import_meta(ctx, func_val, FALSE, FALSE, module_name) < 0) {
                JS_FreeValue(ctx, func_val);
                env->DeleteLocalRef(result);
                env->DeleteLocalRef(arg);
                env->DeleteLocalRef(moduleLoader);
                return nullptr;
            }
            m = JS_VALUE_GET_PTR(func_val);
            JS_FreeValue(ctx, func_val);
            env->DeleteLocalRef(result);
        }
    }

    env->DeleteLocalRef(arg);
    env->DeleteLocalRef(moduleLoader);
    return (JSModuleDef *) m;
}

/* P1: 使用 swap 策略——短暂持有 rejectionMutex 交换出队列，
 * 然后在无锁状态下处理（提取错误信息、释放 JSValue、抛 Java 异常）。
 * 避免持有锁执行复杂 QuickJS/JNI 操作导致死锁或重入问题。
 * P2: 使用 getEnv() 获取当前线程 JNIEnv 抛出 Java 异常。 */
static bool throwIfUnhandledRejections(QuickJSWrapper *wrapper, JSContext *ctx) {
    if (!wrapper) {
        return false;
    }
    queue<QuickJSWrapper::RejectionRecord> localQueue;
    {
        std::lock_guard<std::mutex> lock(wrapper->rejectionMutex);
        std::swap(localQueue, wrapper->unhandledRejections);
    }

    string error;
    while (!localQueue.empty()) {
        QuickJSWrapper::RejectionRecord &rec = localQueue.front();
        error += getJSErrorStr(ctx, rec.reason);
        error += "\n";
        /* P1: 释放 record 中 dup 的两个 JS 引用 */
        JS_FreeValue(ctx, rec.reason);
        JS_FreeValue(ctx, rec.promise);
        localQueue.pop();
    }

    bool is_error = !error.empty();
    if (is_error) {
        error = "UnhandledPromiseRejectionException: " + error;
        /* P2: 使用 JniEnvGuard 管理跨线程 JNI attach/detach */
        JniEnvGuard guard(wrapper->jvm);
        JNIEnv *env = guard.valid() ? guard.get() : wrapper->jniEnv;
        if (env) {
            throwJSException(env, error.c_str());
        }
    }
    return is_error;
}

/*
 * 停止运行时（原 uv__stop + qjs_stop 的合并实现）。
 * 移除 libuv 后不再需要异步通知，直接设置 success 标记即可。
 */
/*
 * 执行所有待处理的 JS 微任务（Promise 回调等），出错时抛 JS 异常。
 * 返回 false 表示执行出错或存在未处理的 Promise 拒绝。
 * 原实现拆为 qjs_stop / qjs__execute_jobs / executePendingJobLoop 三个函数，
 * 不依赖任何运行时级共享状态，全部使用调用方局部变量。
 */
static bool executePendingJobLoop(JNIEnv *env, JSRuntime *rt, JSContext *ctx) {
    /* 提前终止：若 JVM 层已有异常，清除后返回 */
    if (env->ExceptionCheck()) {
        env->ExceptionClear();
        return false;
    }
    /* 循环执行待处理任务，直到没有任务或出错 */
    /* P1: 泵循环前刷新栈顶基线——与 prepareExecution 的 JS_UpdateStackTop 对齐。
     * pending job 可能在与求值入口不同的栈深执行，不刷新会让
     * JS_StackOverflow 检查使用过期的栈基线（bridge 版每轮泵前刷新）。 */
    JS_UpdateStackTop(rt);

    for (;;) {
        /* turbo（quickjs-ng 0.18）的 JS_ExecutePendingJob 无条件解引用
         * pctx（`*pctx = NULL`），传 NULL 必 SIGSEGV——必须给有效指针。 */
        JSContext *job_ctx = NULL;
        int err = JS_ExecutePendingJob(rt, &job_ctx);
        if (err <= 0) {
            if (err < 0) {
                /* P0: 中断/超时在 pending job 中触发时抛出 QuickJSInterruptedException */
                auto wrapper = reinterpret_cast<QuickJSWrapper*>(JS_GetRuntimeOpaque(rt));
                if (wrapper && qjs_interrupt_fired(wrapper->interruptState)) {
                    if (JS_HasException(ctx)) {
                        JSValue exc = JS_GetException(ctx);
                        JS_FreeValue(ctx, exc);
                    }
                    throwJSInterruptedException(env);
                    return false;
                }
                string error = getJSErrorStr(ctx);
                throwJSException(env, error.c_str());
                return false;
            }
            break;
        }
    }
    /* 检查未处理的 Promise 拒绝 */
    return !throwIfUnhandledRejections(reinterpret_cast<QuickJSWrapper *>(JS_GetRuntimeOpaque(rt)), ctx);
}
/* P1: Promise rejection 追踪器——通过 rejectionMutex 保护队列并发访问。
 * 从 runtime opaque 获取 wrapper（而非使用 opaque 参数），以便访问互斥锁。
 * 此函数在 QuickJS 内部（JS_Eval/JS_Call/JS_ExecutePendingJob）中被调用，
 * 已在 execMutex 保护范围内，rejectionMutex 与 execMutex 无嵌套关系，不会死锁。 */
static void promiseRejectionTracker(JSContext *ctx, JSValueConst promise,
                                     JSValueConst reason, bool is_handled, void *opaque) {
    auto wrapper = reinterpret_cast<QuickJSWrapper*>(JS_GetRuntimeOpaque(JS_GetRuntime(ctx)));
    if (!wrapper) return;
    std::lock_guard<std::mutex> lock(wrapper->rejectionMutex);
    if (!is_handled) {
        /* P2: 队列上限保护——超过 kMaxUnhandledRejections 时释放最旧记录（保最新），
         * 与 bridge 版定长环形队列语义对齐，防止异常脚本无限堆积。 */
        while (wrapper->unhandledRejections.size() >= QuickJSWrapper::kMaxUnhandledRejections) {
            auto &front = wrapper->unhandledRejections.front();
            JS_FreeValue(ctx, front.promise);
            JS_FreeValue(ctx, front.reason);
            wrapper->unhandledRejections.pop();
        }
        /* P1: 保存 Promise 身份和 reason，两者均 dup 以独立管理生命周期 */
        QuickJSWrapper::RejectionRecord rec;
        rec.promise = JS_DupValue(ctx, promise);
        rec.reason = JS_DupValue(ctx, reason);
        wrapper->unhandledRejections.push(std::move(rec));
    } else {
        /* P1: 按 Promise 身份匹配删除对应记录，而非盲删队首。
         * 遍历队列查找与 promise 相同的记录，释放其引用并移除。 */
        queue<QuickJSWrapper::RejectionRecord> remaining;
        bool found = false;
        while (!wrapper->unhandledRejections.empty()) {
            QuickJSWrapper::RejectionRecord &front = wrapper->unhandledRejections.front();
            if (!found && JS_IsSameValue(ctx, front.promise, promise)) {
                JS_FreeValue(ctx, front.promise);
                JS_FreeValue(ctx, front.reason);
                found = true;
            } else {
                remaining.push(std::move(front));
            }
            wrapper->unhandledRejections.pop();
        }
        /* 将未匹配的记录放回队列 */
        wrapper->unhandledRejections = std::move(remaining);
    }
}

QuickJSWrapper::QuickJSWrapper(JNIEnv *env, jobject thiz, JSRuntime *rt) {
    jniEnv = env;
    runtime = rt;
    jniThiz = jniEnv->NewGlobalRef(thiz);
    if (!jniThiz) {
        throwJavaException(env, "java/lang/RuntimeException",
                           "Failed to create global reference for QuickJSContext");
        return;
    }
    if (!runtime) {
        throwJavaException(env, "java/lang/RuntimeException",
                           "JS_NewRuntime returned null");
        return;
    }

    /* P2: 缓存 JavaVM 指针，用于析构线程（可能非创建线程）获取有效 JNIEnv */
    if (env->GetJavaVM(&jvm) != JNI_OK) {
        jvm = nullptr;
    }

    JS_SetModuleLoaderFunc2(runtime, jsModuleNormalizeFunc, jsModuleLoaderFunc, js_module_check_attributes, nullptr);

    JS_SetHostPromiseRejectionTracker(runtime, promiseRejectionTracker, &unhandledRejections);
    /* QuickJS-Turbo 不在 JS_NewContext 内部挂钩扩展；创建 context 后由
     * qjs_ext_install_all() 显式注册全部扩展模块（Buffer/zlib/fs/crypto/
     * webcrypto/sqlite/wasm/path/HTML/URL/TextCodec + JS 层封装库）并
     * 按 runtime 初始化 wasm3 环境（JNI 不直接管理其生命周期）。 */
    context = JS_NewContext(runtime);
    if (context && !qjs_ext_install_all(context)) {
        JS_FreeContext(context);
        context = nullptr;
    }
    if (!context) {
        throwJavaException(env, "java/lang/RuntimeException",
                           "Failed to create QuickJS context (extension modules registration failed)");
        return;
    }

    /* wasm3 环境已由 qjs_ext_install_all() 按 runtime 创建并挂接
     * runtime finalizer，JNI 层无需再补充任何状态 */

    JS_SetRuntimeOpaque(runtime, this);
    /* P0: 安装执行中断/超时 handler */
    interruptState = qjs_interrupt_install(runtime);

    const char *getOwnPropertyNames = "Object.getOwnPropertyNames";
    ownPropertyNames = JS_Eval(context, getOwnPropertyNames, strlen(getOwnPropertyNames), getOwnPropertyNames, JS_EVAL_TYPE_GLOBAL);

    /* FIX: 逐个 FindClass + 检查，避免 FindClass 失败时 NewGlobalRef(nullptr)
     * 留下空类缓存和 pending exception 影响后续 JNI 调用。
     * 若任一类查找失败，清除 pending exception 并抛 RuntimeException。 */
    #define CACHE_CLASS(member, name) do { \
        jclass lc = jniEnv->FindClass(name); \
        if (!lc || jniEnv->ExceptionCheck()) { \
            if (jniEnv->ExceptionCheck()) jniEnv->ExceptionClear(); \
            if (lc) jniEnv->DeleteLocalRef(lc); \
            throwJavaException(env, "java/lang/RuntimeException", \
                               "Failed to FindClass: %s", name); \
            if (context) { \
                JS_FreeValue(context, ownPropertyNames); \
                ownPropertyNames = JS_UNDEFINED; \
                JS_FreeContext(context); \
                context = nullptr; \
            } \
            return; \
        } \
        member = (jclass) jniEnv->NewGlobalRef(lc); \
        jniEnv->DeleteLocalRef(lc); \
        if (!member) { \
            throwJavaException(env, "java/lang/RuntimeException", \
                               "Failed to NewGlobalRef for class: %s", name); \
            if (context) { \
                JS_FreeValue(context, ownPropertyNames); \
                ownPropertyNames = JS_UNDEFINED; \
                JS_FreeContext(context); \
                context = nullptr; \
            } \
            return; \
        } \
    } while(0)

    CACHE_CLASS(objectClass, "java/lang/Object");
    CACHE_CLASS(booleanClass, "java/lang/Boolean");
    CACHE_CLASS(integerClass, "java/lang/Integer");
    CACHE_CLASS(longClass, "java/lang/Long");
    CACHE_CLASS(doubleClass, "java/lang/Double");
    CACHE_CLASS(stringClass, "java/lang/String");
    CACHE_CLASS(jsObjectClass, "com/whl/quickjs/wrapper/JSObject");
    CACHE_CLASS(jsArrayClass, "com/whl/quickjs/wrapper/JSArray");
    CACHE_CLASS(jsFunctionClass, "com/whl/quickjs/wrapper/JSFunction");
    CACHE_CLASS(jsCallFunctionClass, "com/whl/quickjs/wrapper/JSCallFunction");
    CACHE_CLASS(quickjsContextClass, "com/whl/quickjs/wrapper/QuickJSContext");
    CACHE_CLASS(moduleLoaderClass, "com/whl/quickjs/wrapper/ModuleLoader");
    CACHE_CLASS(creatorClass, "com/whl/quickjs/wrapper/JSObjectCreator");
    CACHE_CLASS(byteArrayClass, "[B");
    /* 集合/数组递归转换支持 */
    CACHE_CLASS(collectionClass, "java/util/Collection");
    CACHE_CLASS(mapClass, "java/util/Map");
    CACHE_CLASS(iteratorClass, "java/util/Iterator");
    CACHE_CLASS(mapEntryClass, "java/util/Map$Entry");
    CACHE_CLASS(numberClass, "java/lang/Number");
    CACHE_CLASS(characterClass, "java/lang/Character");
    CACHE_CLASS(intArrayClass, "[I");
    CACHE_CLASS(longArrayClass, "[J");
    CACHE_CLASS(doubleArrayClass, "[D");
    CACHE_CLASS(booleanArrayClass, "[Z");
    CACHE_CLASS(floatArrayClass, "[F");
    CACHE_CLASS(shortArrayClass, "[S");
    CACHE_CLASS(charArrayClass, "[C");
    CACHE_CLASS(objectArrayClass, "[Ljava/lang/Object;");
    #undef CACHE_CLASS

    /* FIX: 逐个 GetMethodID/GetStaticMethodID + 检查，避免方法签名错误
     * 或类不存在时返回 null 方法 ID，后续 Call*Method 崩溃。
     * 若任一方法查找失败，清除 pending exception 并抛 RuntimeException。 */
    #define CACHE_STATIC_METHOD(member, cls, name, sig) do { \
        member = jniEnv->GetStaticMethodID(cls, name, sig); \
        if (!member || jniEnv->ExceptionCheck()) { \
            if (jniEnv->ExceptionCheck()) jniEnv->ExceptionClear(); \
            throwJavaException(env, "java/lang/RuntimeException", \
                               "Failed to GetStaticMethodID: %s %s", name, sig); \
            if (context) { \
                JS_FreeValue(context, ownPropertyNames); \
                ownPropertyNames = JS_UNDEFINED; \
                JS_FreeContext(context); \
                context = nullptr; \
            } \
            return; \
        } \
    } while(0)

    #define CACHE_METHOD(member, cls, name, sig) do { \
        member = jniEnv->GetMethodID(cls, name, sig); \
        if (!member || jniEnv->ExceptionCheck()) { \
            if (jniEnv->ExceptionCheck()) jniEnv->ExceptionClear(); \
            throwJavaException(env, "java/lang/RuntimeException", \
                               "Failed to GetMethodID: %s %s", name, sig); \
            if (context) { \
                JS_FreeValue(context, ownPropertyNames); \
                ownPropertyNames = JS_UNDEFINED; \
                JS_FreeContext(context); \
                context = nullptr; \
            } \
            return; \
        } \
    } while(0)

    CACHE_STATIC_METHOD(booleanValueOf, booleanClass, "valueOf", "(Z)Ljava/lang/Boolean;");
    CACHE_STATIC_METHOD(integerValueOf, integerClass, "valueOf", "(I)Ljava/lang/Integer;");
    CACHE_STATIC_METHOD(longValueOf, longClass, "valueOf", "(J)Ljava/lang/Long;");
    CACHE_STATIC_METHOD(doubleValueOf, doubleClass, "valueOf", "(D)Ljava/lang/Double;");

    CACHE_METHOD(booleanGetValue, booleanClass, "booleanValue", "()Z");
    CACHE_METHOD(integerGetValue, integerClass, "intValue", "()I");
    CACHE_METHOD(longGetValue, longClass, "longValue", "()J");
    CACHE_METHOD(doubleGetValue, doubleClass, "doubleValue", "()D");
    CACHE_METHOD(jsObjectGetValue, jsObjectClass, "getPointer", "()J");

    CACHE_METHOD(callFunctionBackM, quickjsContextClass, "callFunctionBack", "(I[Ljava/lang/Object;)Ljava/lang/Object;");
    CACHE_METHOD(removeCallFunctionM, quickjsContextClass, "removeCallFunction", "(I)V");
    CACHE_METHOD(callFunctionHashCodeM, objectClass, "hashCode", "()I");
    CACHE_METHOD(creatorM, quickjsContextClass, "getCreator", "()Lcom/whl/quickjs/wrapper/JSObjectCreator;");
    CACHE_METHOD(newObjectM, creatorClass, "newObject",
                 "(Lcom/whl/quickjs/wrapper/QuickJSContext;J)Lcom/whl/quickjs/wrapper/JSObject;");
    CACHE_METHOD(newArrayM, creatorClass, "newArray",
                 "(Lcom/whl/quickjs/wrapper/QuickJSContext;J)Lcom/whl/quickjs/wrapper/JSArray;");
    CACHE_METHOD(newFunctionM, creatorClass, "newFunction",
                 "(Lcom/whl/quickjs/wrapper/QuickJSContext;JJI)Lcom/whl/quickjs/wrapper/JSFunction;");
    /* 集合/数组递归转换支持的方法 ID */
    CACHE_METHOD(collectionIteratorM, collectionClass, "iterator", "()Ljava/util/Iterator;");
    CACHE_METHOD(iteratorHasNextM, iteratorClass, "hasNext", "()Z");
    CACHE_METHOD(iteratorNextM, iteratorClass, "next", "()Ljava/lang/Object;");
    CACHE_METHOD(mapEntrySetM, mapClass, "entrySet", "()Ljava/util/Set;");
    CACHE_METHOD(mapEntryGetKeyM, mapEntryClass, "getKey", "()Ljava/lang/Object;");
    CACHE_METHOD(mapEntryGetValueM, mapEntryClass, "getValue", "()Ljava/lang/Object;");
    CACHE_METHOD(numberDoubleValueM, numberClass, "doubleValue", "()D");
    CACHE_METHOD(charCharValueM, characterClass, "charValue", "()C");
    /* P2: String 构造与模块加载器 methodID 缓存——原每次回调现查 GetMethodID */
    CACHE_METHOD(stringInitM, stringClass, "<init>", "([B)V");
    CACHE_METHOD(getModuleLoaderM, quickjsContextClass, "getModuleLoader", "()Lcom/whl/quickjs/wrapper/ModuleLoader;");
    CACHE_METHOD(moduleNormalizeNameM, moduleLoaderClass, "moduleNormalizeName", "(Ljava/lang/String;Ljava/lang/String;)Ljava/lang/String;");
    CACHE_METHOD(isBytecodeModeM, moduleLoaderClass, "isBytecodeMode", "()Z");
    CACHE_METHOD(getModuleBytecodeM, moduleLoaderClass, "getModuleBytecode", "(Ljava/lang/String;)[B");
    CACHE_METHOD(getModuleStringCodeM, moduleLoaderClass, "getModuleStringCode", "(Ljava/lang/String;)Ljava/lang/String;");

    #undef CACHE_STATIC_METHOD
    #undef CACHE_METHOD

    /* 缓存 Java JSObjectCreator 全局引用：toJavaObject/getGlobalObject 每次
     * 对象转换不再经 JNI 调 getCreator()。 */
    {
        jobject creatorLocal = jniEnv->CallObjectMethod(thiz, creatorM);
        if (creatorLocal && !jniEnv->ExceptionCheck()) {
            creatorObj = jniEnv->NewGlobalRef(creatorLocal);
        }
        if (creatorLocal) jniEnv->DeleteLocalRef(creatorLocal);
        if (jniEnv->ExceptionCheck()) jniEnv->ExceptionClear();
    }
}

/* P2: 获取当前线程的 JNIEnv；若析构发生在非创建线程，
 * 通过 JavaVM AttachCurrentThread 获取有效 JNIEnv。
 * 调用方应使用 JniEnvGuard RAII 在作用域结束时 detach，
 * 避免永久保持 attached。对于需要长期有效的场景（如 finalizer 路径），
 * 直接使用本方法但不 detach 是可接受的，因为 finalizer 线程通常短生命周期。 */
JNIEnv *QuickJSWrapper::getEnv() const {
    if (!jvm) {
        return jniEnv;  /* fallback：无法获取 JavaVM 时使用缓存值 */
    }
    JNIEnv *env = nullptr;
    if (jvm->GetEnv((void **)&env, JNI_VERSION_1_6) == JNI_EDETACHED) {
        /* 当前线程未 attached，临时 attach。
         * 注意：调用方负责在适当时机 detach（使用 JniEnvGuard）。
         * 对于 QuickJS finalizer 等短生命周期回调，不 detach 是可接受的。 */
#if defined(__ANDROID__)
        /* Android NDK jni.h (C++) 的 AttachCurrentThread 参数为 JNIEnv** */
        if (jvm->AttachCurrentThread(&env, nullptr) != JNI_OK) {
#else
        if (jvm->AttachCurrentThread((void **)&env, nullptr) != JNI_OK) {
#endif
            return nullptr;
        }
    }
    return env;
}

/* P1: 析构屏障入口——检查 wrapper 是否仍存活，存活则递增活动调用计数。
 * 返回 false 表示 wrapper 已开始析构，调用方应立即退出。
 * 使用 callMutex 保护 alive 检查与 activeCalls 递增的原子性，
 * 防止与 destroy() 中的 alive=false + wait 竞态。 */
bool QuickJSWrapper::beginCall() const {
    /* 快速路径：无锁检查 alive，避免每次调用都获取 callMutex */
    if (!alive.load(std::memory_order_acquire)) {
        return false;
    }
    std::lock_guard<std::mutex> lk(callMutex);
    /* 持锁后再次检查，防止在锁外检查通过后 destroy 线程已设置 alive=false */
    if (!alive.load(std::memory_order_acquire)) {
        return false;
    }
    activeCalls.fetch_add(1, std::memory_order_relaxed);
    return true;
}

/* P1: 析构屏障出口——递减活动调用计数并通知等待析构的线程。 */
void QuickJSWrapper::endCall() const {
    std::lock_guard<std::mutex> lk(callMutex);
    activeCalls.fetch_sub(1, std::memory_order_relaxed);
    destroyCv.notify_all();
}

QuickJSWrapper::~QuickJSWrapper() {
    /* P0: 首先标记 wrapper 不再存活，阻止跨线程 JNI 入口（如 interruptEvaluation）
     * 在析构过程中进入成员函数。使用 atomic 确保 destroy 线程的 store(release)
     * 与 JNI 入口线程的 load(acquire) 建立 happens-before 关系。 */
    alive.store(false, std::memory_order_release);

    /* P1: 析构屏障——等待所有活动调用退出后再释放资源。
     * beginCall() 在 callMutex 保护下检查 alive，若 false 则拒绝新调用；
     * 持锁后再次检查 alive，确保与本 store 的 happens-before 顺序。
     * 此处等待 activeCalls 归零，防止在 QuickJS 调用进行中释放 context/runtime。 */
    {
        std::unique_lock<std::mutex> lk(callMutex);
        destroyCv.wait(lk, [this]() {
            return activeCalls.load(std::memory_order_acquire) == 0;
        });
    }

    /* P2: 通过 JniEnvGuard 获取当前线程有效的 JNIEnv，
     * 而非直接使用可能已失效的缓存 jniEnv（析构可能发生在非创建线程）。
     * JniEnvGuard 在作用域结束时自动 detach 本次 attach 的线程。 */
    JniEnvGuard envGuard(jvm);
    JNIEnv *env = envGuard.valid() ? envGuard.get() : jniEnv;

    if (!context) {
        /* 构造失败路径：context 为空，但 jniThiz 全局引用和 runtime 回调可能已设置。
         * 构造函数在 JS_NewContext() 失败前已完成：
         *   - jniThiz = NewGlobalRef(thiz)          ← 必须释放
         *   - JS_SetModuleLoaderFunc2(runtime, ...) ← 由 JS_FreeRuntime 清理
         *   - JS_SetHostPromiseRejectionTracker     ← 由 JS_FreeRuntime 清理
         *   - JS_SetRuntimeOpaque(runtime, this)    ← 由 JS_FreeRuntime 清理
         * 其他 jclass/jmethodID 成员尚未初始化（构造函数在 JS_NewContext 失败后直接 return），
         * 此处不触碰它们。 */
        if (runtime) {
            /* P0: 加锁保护，防止并发取消线程在释放 state 时访问 */
            {
                std::lock_guard<std::mutex> lock(interruptMutex);
                qjs_interrupt_free(runtime, interruptState);
                interruptState = nullptr;
            }
            JS_FreeRuntime(runtime);
        }
        /* P0 修复：构造失败时 jniThiz 与已缓存的部分 jclass 全局引用必须释放 */
        if (env) {
            #define QJS_DEL_GLOBAL_CLASS(field) \
                do { if (field) { env->DeleteGlobalRef(field); field = nullptr; } } while (0)
            QJS_DEL_GLOBAL_CLASS(jniThiz);
            QJS_DEL_GLOBAL_CLASS(objectClass);
            QJS_DEL_GLOBAL_CLASS(booleanClass);
            QJS_DEL_GLOBAL_CLASS(integerClass);
            QJS_DEL_GLOBAL_CLASS(longClass);
            QJS_DEL_GLOBAL_CLASS(doubleClass);
            QJS_DEL_GLOBAL_CLASS(stringClass);
            QJS_DEL_GLOBAL_CLASS(jsObjectClass);
            QJS_DEL_GLOBAL_CLASS(jsArrayClass);
            QJS_DEL_GLOBAL_CLASS(jsFunctionClass);
            QJS_DEL_GLOBAL_CLASS(jsCallFunctionClass);
            QJS_DEL_GLOBAL_CLASS(quickjsContextClass);
            QJS_DEL_GLOBAL_CLASS(moduleLoaderClass);
            QJS_DEL_GLOBAL_CLASS(creatorClass);
            QJS_DEL_GLOBAL_CLASS(byteArrayClass);
            QJS_DEL_GLOBAL_CLASS(collectionClass);
            QJS_DEL_GLOBAL_CLASS(mapClass);
            QJS_DEL_GLOBAL_CLASS(iteratorClass);
            QJS_DEL_GLOBAL_CLASS(mapEntryClass);
            QJS_DEL_GLOBAL_CLASS(numberClass);
            QJS_DEL_GLOBAL_CLASS(characterClass);
            QJS_DEL_GLOBAL_CLASS(intArrayClass);
            QJS_DEL_GLOBAL_CLASS(longArrayClass);
            QJS_DEL_GLOBAL_CLASS(doubleArrayClass);
            QJS_DEL_GLOBAL_CLASS(booleanArrayClass);
            QJS_DEL_GLOBAL_CLASS(floatArrayClass);
            QJS_DEL_GLOBAL_CLASS(shortArrayClass);
            QJS_DEL_GLOBAL_CLASS(charArrayClass);
            QJS_DEL_GLOBAL_CLASS(objectArrayClass);
            if (creatorObj) {
                env->DeleteGlobalRef(creatorObj);
                creatorObj = nullptr;
            }
            #undef QJS_DEL_GLOBAL_CLASS
        }
        return;
    }

    /* 摘除 rejection tracker 并释放队列中尚未消费的 promise/reason 引用：
     * 旧实现直接释放 runtime，队列里的 dup 引用无人归还。 */
    JS_SetHostPromiseRejectionTracker(runtime, nullptr, nullptr);
    {
        std::lock_guard<std::mutex> lock(rejectionMutex);
        while (!unhandledRejections.empty()) {
            auto &rec = unhandledRejections.front();
            JS_FreeValue(context, rec.promise);
            JS_FreeValue(context, rec.reason);
            unhandledRejections.pop();
        }
    }
    /* wasm3 环境的释放由 runtime finalizer（JS_AddRuntimeFinalizer →
     * qjs_ext_free）在 JS_FreeRuntime 末尾执行，JNI 层只需按顺序释放
     * JS 引用、context 与 runtime。 */
    JS_FreeValue(context, ownPropertyNames);
    JS_FreeContext(context);
    /* P0: 加锁保护，防止并发取消线程在释放 state 时访问 */
    {
        std::lock_guard<std::mutex> lock(interruptMutex);
        qjs_interrupt_free(runtime, interruptState);
        interruptState = nullptr;
    }
    JS_FreeRuntime(runtime);

    /* P2: 使用 getEnv() 获取的有效环境释放 JNI 全局引用 */
    if (env) {
        env->DeleteGlobalRef(jniThiz);
        env->DeleteGlobalRef(objectClass);
        env->DeleteGlobalRef(doubleClass);
        env->DeleteGlobalRef(integerClass);
        env->DeleteGlobalRef(longClass);
        env->DeleteGlobalRef(booleanClass);
        env->DeleteGlobalRef(stringClass);
        env->DeleteGlobalRef(jsObjectClass);
        env->DeleteGlobalRef(jsArrayClass);
        env->DeleteGlobalRef(jsFunctionClass);
        env->DeleteGlobalRef(jsCallFunctionClass);
        env->DeleteGlobalRef(moduleLoaderClass);
        env->DeleteGlobalRef(quickjsContextClass);
        env->DeleteGlobalRef(creatorClass);
        if (creatorObj) {
            env->DeleteGlobalRef(creatorObj);
            creatorObj = nullptr;
        }
        env->DeleteGlobalRef(byteArrayClass);
        env->DeleteGlobalRef(collectionClass);
        env->DeleteGlobalRef(mapClass);
        env->DeleteGlobalRef(iteratorClass);
        env->DeleteGlobalRef(mapEntryClass);
        env->DeleteGlobalRef(numberClass);
        env->DeleteGlobalRef(characterClass);
        env->DeleteGlobalRef(intArrayClass);
        env->DeleteGlobalRef(longArrayClass);
        env->DeleteGlobalRef(doubleArrayClass);
        env->DeleteGlobalRef(booleanArrayClass);
        env->DeleteGlobalRef(floatArrayClass);
        env->DeleteGlobalRef(shortArrayClass);
        env->DeleteGlobalRef(charArrayClass);
        env->DeleteGlobalRef(objectArrayClass);
    }
    jniThiz = nullptr;
}

/* P0/P1: 执行前准备——校准栈顶 + 重置中断/超时状态 */
void QuickJSWrapper::prepareExecution() {
    /* P1: 校准 native 栈顶，确保 QuickJS 栈溢出检测基于当前线程的实际栈位置 */
    JS_UpdateStackTop(runtime);
    /* P0: 重置中断标志并设置本次执行的超时 deadline */
    std::lock_guard<std::mutex> lock(interruptMutex);
    qjs_interrupt_reset(interruptState, timeoutMs);
}

/* P0: 请求中断当前正在执行的 JS（跨线程安全：仅设置 atomic 标志）
 * 调用者（JNI 层）已通过 alive 检查确保 wrapper 未进入析构。
 * 本方法持有 interruptMutex 保护 interruptState 指针不为空，
 * 与析构中的 qjs_interrupt_free() 互斥。 */
void QuickJSWrapper::interruptEvaluation() {
    /* P1: 防御性检查——若 wrapper 已开始析构，不访问 interruptState。
     * JNI 入口虽已检查 alive，但并发析构可能在此处完成。 */
    if (!alive.load(std::memory_order_acquire)) return;
    std::lock_guard<std::mutex> lock(interruptMutex);
    qjs_interrupt_request(interruptState);
}

/* P0: 设置下次执行的超时（毫秒，<=0 表示不超时） */
void QuickJSWrapper::setEvaluationTimeout(int64_t timeoutMs) {
    /* P1: 防御性检查——若 wrapper 已开始析构，不修改状态 */
    if (!alive.load(std::memory_order_acquire)) return;
    std::lock_guard<std::mutex> lock(interruptMutex);
    this->timeoutMs = timeoutMs;
}

jobject QuickJSWrapper::toJavaObject(JNIEnv *env, jobject thiz, JSValueConst this_obj, JSValueConst value) const{
    jobject result = nullptr;
    switch (JS_VALUE_GET_NORM_TAG(value)) {
        case JS_TAG_EXCEPTION: {
            result = nullptr;
            break;
        }

        case JS_TAG_NULL: {
            /* JS null → Java null，语义明确 */
            result = nullptr;
            break;
        }

        case JS_TAG_UNDEFINED: {
            /* JS undefined → Java null
             * Java 无 undefined 概念，统一映射为 null。
             * 注意：round-trip 时 Java null → JS_NULL（见 toJSValue），
             * 因此 undefined 经 Java 中转后会变为 null，
             * 这是 Java 类型系统的固有限制。 */
            result = nullptr;
            break;
        }

        case JS_TAG_STRING:
        case JS_TAG_STRING_ROPE:{
            result = toJavaString(env, value);
            break;
        }

        case JS_TAG_BOOL: {
            jvalue v;
            v.z = static_cast<jboolean>(JS_VALUE_GET_BOOL(value));
            result = env->CallStaticObjectMethodA(booleanClass, booleanValueOf, &v);
            /* FIX: 装箱失败（OOM）时清除 pending exception，避免干扰后续 JNI 调用 */
            if (!result || env->ExceptionCheck()) {
                if (env->ExceptionCheck()) env->ExceptionClear();
                result = nullptr;
            }
            break;
        }

        case JS_TAG_INT: {
            jvalue v;
            v.j = static_cast<jint>(JS_VALUE_GET_INT(value));
            result = env->CallStaticObjectMethodA(integerClass, integerValueOf, &v);
            /* FIX: 装箱失败（OOM）时清除 pending exception */
            if (!result || env->ExceptionCheck()) {
                if (env->ExceptionCheck()) env->ExceptionClear();
                result = nullptr;
            }
            break;
        }

        case JS_TAG_BIG_INT:
        case JS_TAG_SHORT_BIG_INT: {
            int64_t e;
            if (JS_ToBigInt64(context, &e, value) != 0) {
                /* 转换失败会挂 JS 异常，必须清掉避免污染后续调用 */
                if (JS_HasException(context)) {
                    JSValue exc = JS_GetException(context);
                    JS_FreeValue(context, exc);
                }
                result = nullptr;
            } else {
                jvalue v;
                v.j = e;
                result = env->CallStaticObjectMethodA(longClass, longValueOf, &v);
                /* FIX: 装箱失败（OOM）时清除 pending exception */
                if (!result || env->ExceptionCheck()) {
                    if (env->ExceptionCheck()) env->ExceptionClear();
                    result = nullptr;
                }
            }
            JS_FreeValue(context, value);
            break;
        }

        case JS_TAG_FLOAT64: {
            jvalue v;
            double d = JS_VALUE_GET_FLOAT64(value);
            /* NaN/Inf/超出 int64 范围的整数值直接强转 jlong 是 UB，
             * 统一走 Double 装箱。 */
            bool fitsLong = std::isfinite(d) && floor(d) == d &&
                            d >= -9223372036854775808.0 &&
                            d < 9223372036854775808.0;
            if (fitsLong) {
                v.j = static_cast<jlong>(d);
                result = env->CallStaticObjectMethodA(longClass, longValueOf, &v);
            } else {
                v.d = static_cast<jdouble>(d);
                result = env->CallStaticObjectMethodA(doubleClass, doubleValueOf, &v);
            }
            /* FIX: 装箱失败（OOM）时清除 pending exception */
            if (!result || env->ExceptionCheck()) {
                if (env->ExceptionCheck()) env->ExceptionClear();
                result = nullptr;
            }
            break;
        }

        case JS_TAG_OBJECT: {
            auto value_ptr = reinterpret_cast<jlong>(JS_VALUE_GET_PTR(value));
            /* 热路径：直接复用构造期缓存的 JSObjectCreator 全局引用 */
            jobject creatorLocal = nullptr;
            jobject creator = creatorObj;
            if (!creator) {
                creatorLocal = env->CallObjectMethod(thiz, creatorM);
                creator = creatorLocal;
            }
            if (!creator || env->ExceptionCheck()) {
                /* FIX: creator 获取失败（OOM 或 Java 方法异常），释放 value 并返回 null */
                if (env->ExceptionCheck()) env->ExceptionClear();
                if (creatorLocal) env->DeleteLocalRef(creatorLocal);
                JS_FreeValue(context, value);
                return nullptr;
            }
            if (JS_IsFunction(context, value)) {
                auto obj_ptr = reinterpret_cast<jlong>(JS_VALUE_GET_PTR(this_obj));
                const int this_tag = JS_VALUE_GET_TAG(this_obj);
                /* Java QuickJSFunction 保存 thisPointer 用于后续 call；若 this_obj
                 * 是对象则必须持有独立引用，否则父对象 release 后 thisPointer
                 * 悬空（UAF）。QuickJSFunction 生命周期归零时负责释放该引用。 */
                const bool dup_this = (this_tag == JS_TAG_OBJECT);
                if (dup_this) {
                    JS_DupValue(context, this_obj);
                }
                result = env->CallObjectMethod(creator, newFunctionM, thiz, value_ptr, obj_ptr, this_tag);
                /* FIX: Java 创建失败时 JSValue 未泄漏——这些分支不释放 value（所有权转移至 Java wrapper），
                 * 但当 Java 方法抛异常时所有权未成功转移，需显式释放 */
                if (!result || env->ExceptionCheck()) {
                    if (env->ExceptionCheck()) env->ExceptionClear();
                    if (dup_this) JS_FreeValue(context, this_obj);
                    JS_FreeValue(context, value);
                    if (creatorLocal) env->DeleteLocalRef(creatorLocal);
                    return nullptr;
                }
            } else if (JS_IsArray(value)) {
                result = env->CallObjectMethod(creator, newArrayM, thiz, value_ptr);
                if (!result || env->ExceptionCheck()) {
                    if (env->ExceptionCheck()) env->ExceptionClear();
                    JS_FreeValue(context, value);
                    if (creatorLocal) env->DeleteLocalRef(creatorLocal);
                    return nullptr;
                }
            } else if (JS_IsTypedArray(value) || JS_IsDataView(value) ||
                       JS_IsArrayBuffer(value) ||
                       qjs_is_shared_array_buffer(context, value)) {
                /* 二进制直传 → Java byte[]：统一走 ext 层 qjs_typed_array_data
                 * 它内部覆盖三类二进制：任意 TypedArray（Int8/Int32/Float64...）、
                 * DataView、ArrayBuffer/SharedArrayBuffer；
                 * 自动处理 byte_offset/byte_length 子视图、detached 抛异常 */
                qjs_str_t data = qjs_null_str;
                if (JS_VALUE_GET_TAG(qjs_typed_array_data(context, value, &data)) != JS_TAG_EXCEPTION) {
                    jbyteArray byteArray = env->NewByteArray((jsize) data.length); /* 空 buffer 也能得到 byte[0] */
                    if (!byteArray) {
                        /* FIX: NewByteArray 失败（OOM），清除 pending exception 并显式失败 */
                        if (env->ExceptionCheck()) env->ExceptionClear();
                        JS_FreeValue(context, value);
                        if (creatorLocal) env->DeleteLocalRef(creatorLocal);
                        throwJavaException(env, "java/lang/OutOfMemoryError",
                                           "Failed to allocate byte array for binary data");
                        return nullptr;
                    }
                    if (data.length > 0) {
                        void *elementsPtr = env->GetPrimitiveArrayCritical(byteArray, nullptr);
                        if (!elementsPtr) {
                            /* FIX: GetPrimitiveArrayCritical 失败，释放 byteArray 并显式失败 */
                            if (env->ExceptionCheck()) env->ExceptionClear();
                            env->DeleteLocalRef(byteArray);
                            JS_FreeValue(context, value);
                            if (creatorLocal) env->DeleteLocalRef(creatorLocal);
                            throwJavaException(env, "java/lang/RuntimeException",
                                               "Failed to get primitive array elements for binary data copy");
                            return nullptr;
                        }
                        memcpy(elementsPtr, data.start, data.length);
                        env->ReleasePrimitiveArrayCritical(byteArray, elementsPtr, JNI_ABORT);
                    }
                    result = byteArray;
                } else {
                    /* 提取失败（如 detached）：消费并释放 JS 异常对象（旧代码
                     * JS_GetException() 丢弃返回值导致异常引用泄漏） */
                    if (JS_HasException(context)) {
                        JSValue exc = JS_GetException(context);
                        JS_FreeValue(context, exc);
                    }
                    JS_FreeValue(context, value);
                    if (creatorLocal) env->DeleteLocalRef(creatorLocal);
                    throwJavaException(env, "java/lang/RuntimeException",
                                       "Failed to extract binary data from TypedArray/DataView/ArrayBuffer (possibly detached)");
                    return nullptr;
                }
                JS_FreeValue(context, value);
                if (creatorLocal) env->DeleteLocalRef(creatorLocal);
                break;
            } else if (JS_IsError(value)) {
                /* JS Error 对象 → Java QuickJSException
                 * 提取 message 和 stack，拼接为异常信息，
                 * jsError=true 标记来源为 JS 引擎。 */
                std::string errorMsg;

                JSValue nameVal = JS_GetPropertyStr(context, value, "name");
                if (JS_IsException(nameVal)) {
                    if (JS_HasException(context)) {
                        JSValue exc = JS_GetException(context);
                        JS_FreeValue(context, exc);
                    }
                } else {
                    const char *nameStr = JS_ToCString(context, nameVal);
                    if (nameStr && *nameStr) {
                        errorMsg += nameStr;
                        errorMsg += ": ";
                    }
                    if (!nameStr && JS_HasException(context)) {
                        JSValue exc = JS_GetException(context);
                        JS_FreeValue(context, exc);
                    }
                    JS_FreeCString(context, nameStr);
                }
                JS_FreeValue(context, nameVal);

                JSValue messageVal = JS_GetPropertyStr(context, value, "message");
                if (JS_IsException(messageVal)) {
                    if (JS_HasException(context)) {
                        JSValue exc = JS_GetException(context);
                        JS_FreeValue(context, exc);
                    }
                } else {
                    const char *messageStr = JS_ToCString(context, messageVal);
                    if (messageStr) {
                        errorMsg += messageStr;
                    }
                    if (!messageStr && JS_HasException(context)) {
                        JSValue exc = JS_GetException(context);
                        JS_FreeValue(context, exc);
                    }
                    JS_FreeCString(context, messageStr);
                }
                JS_FreeValue(context, messageVal);

                JSValue stackVal = JS_GetPropertyStr(context, value, "stack");
                if (JS_IsException(stackVal)) {
                    if (JS_HasException(context)) {
                        JSValue exc = JS_GetException(context);
                        JS_FreeValue(context, exc);
                    }
                } else if (!JS_IsUndefined(stackVal) && !JS_IsNull(stackVal)) {
                    const char *stackStr = JS_ToCString(context, stackVal);
                    if (stackStr && *stackStr) {
                        errorMsg += "\n";
                        errorMsg += stackStr;
                    }
                    if (!stackStr && JS_HasException(context)) {
                        JSValue exc = JS_GetException(context);
                        JS_FreeValue(context, exc);
                    }
                    JS_FreeCString(context, stackStr);
                }
                JS_FreeValue(context, stackVal);

                jclass exClass = env->FindClass("com/whl/quickjs/wrapper/QuickJSException");
                if (!exClass || env->ExceptionCheck()) {
                    /* FIX: FindClass 失败，清理后跳过，返回 null */
                    env->ExceptionClear();
                    if (exClass) env->DeleteLocalRef(exClass);
                    JS_FreeValue(context, value);
                    if (creatorLocal) env->DeleteLocalRef(creatorLocal);
                    break;
                }
                jmethodID exInit = env->GetMethodID(exClass, "<init>", "(Ljava/lang/String;Z)V");
                if (!exInit || env->ExceptionCheck()) {
                    /* FIX: GetMethodID 失败，清理后跳过，返回 null */
                    env->ExceptionClear();
                    env->DeleteLocalRef(exClass);
                    JS_FreeValue(context, value);
                    if (creatorLocal) env->DeleteLocalRef(creatorLocal);
                    break;
                }
                jstring jMsg = utf8ToJavaString(env, errorMsg.c_str(), errorMsg.size());
                if (!jMsg || env->ExceptionCheck()) {
                    /* FIX: NewStringUTF 失败（OOM），清理后跳过，返回 null */
                    env->ExceptionClear();
                    if (jMsg) env->DeleteLocalRef(jMsg);
                    env->DeleteLocalRef(exClass);
                    JS_FreeValue(context, value);
                    if (creatorLocal) env->DeleteLocalRef(creatorLocal);
                    break;
                }
                result = env->NewObject(exClass, exInit, jMsg, JNI_TRUE);
                if (!result || env->ExceptionCheck()) {
                    /* FIX: NewObject 失败，清理异常 */
                    env->ExceptionClear();
                }
                env->DeleteLocalRef(jMsg);
                env->DeleteLocalRef(exClass);

                JS_FreeValue(context, value);
                if (creatorLocal) env->DeleteLocalRef(creatorLocal);
                break;
            } else {
                result = env->CallObjectMethod(creator, newObjectM, thiz, value_ptr);
                if (!result || env->ExceptionCheck()) {
                    /* FIX: Java 创建失败时所有权未转移至 Java wrapper，需显式释放 */
                    if (env->ExceptionCheck()) env->ExceptionClear();
                    JS_FreeValue(context, value);
                    if (creatorLocal) env->DeleteLocalRef(creatorLocal);
                    return nullptr;
                }
            }
            if (creatorLocal) env->DeleteLocalRef(creatorLocal);
            break;
        }

        default:
            /* Symbol 等带引用计数的标签也必须释放，否则泄漏 */
            JS_FreeValue(context, value);
            result = nullptr;
            break;
    }

    return result;
}


jobject QuickJSWrapper::getGlobalObject(JNIEnv *env, jobject thiz) const {
    /* P1: CallGuard 保护——防止析构期间并发访问 QuickJS 状态 */
    CallGuard guard(this);
    if (!guard.engaged()) {
        throwJSException(env, "QuickJSContext has been destroyed");
        return nullptr;
    }

    JSValue value = JS_GetGlobalObject(context);

    auto value_ptr = reinterpret_cast<jlong>(JS_VALUE_GET_PTR(value));
    jobject creatorLocal = nullptr;
    jobject creator = creatorObj;
    if (!creator) {
        creatorLocal = env->CallObjectMethod(thiz, creatorM);
        creator = creatorLocal;
    }
    jobject result = nullptr;
    if (creator && !env->ExceptionCheck()) {
        result = env->CallObjectMethod(creator, newObjectM, thiz, value_ptr);
    } else if (env->ExceptionCheck()) {
        env->ExceptionClear();
    }
    if (creatorLocal) env->DeleteLocalRef(creatorLocal);
    if (result && !env->ExceptionCheck()) {
        /* 所有权转移给 Java JSObject 包装器：其 release() 会 freeValue，
         * 这里再 FreeValue 会造成引用计数下溢/悬空。 */
        return result;
    }
    if (env->ExceptionCheck()) env->ExceptionClear();
    JS_FreeValue(context, value);
    return nullptr;
}

jobject QuickJSWrapper::getProperty(JNIEnv *env, jobject thiz, jlong value, jstring name) {
    /* P1: CallGuard 保护——防止析构期间并发访问 QuickJS 状态 */
    CallGuard guard(this);
    if (!guard.engaged()) {
        throwJSException(env, "QuickJSContext has been destroyed");
        return nullptr;
    }

    JSValue jsObject = JS_MKPTR(JS_TAG_OBJECT, reinterpret_cast<void *>(value));

    std::string propsName;
    if (!javaStringToUtf8(env, name, propsName)) {
        /* FIX: 属性名转换失败（OOM 或已抛异常） */
        if (env->ExceptionCheck()) env->ExceptionClear();
        throwJSException(env, "Failed to get property name UTF chars (out of memory)");
        return nullptr;
    }
    JSValue propsValue = JS_GetPropertyStr(context, jsObject, propsName.c_str());
    if (JS_IsException(propsValue)) {
        /* FIX: 先释放异常哨兵值，再消费 QuickJS 异常，与其他路径保持一致 */
        JS_FreeValue(context, propsValue);
        throwJSException(env, context);
        return nullptr;
    }

    return toJavaObject(env, thiz, jsObject, propsValue);
}

jobject QuickJSWrapper::call(JNIEnv *env, jobject thiz, jlong func, jlong this_obj,
                             jint this_obj_tag, jobjectArray args) {
    /* P1: CallGuard 保护——防止析构期间并发执行 QuickJS 操作 */
    CallGuard guard(this);
    if (!guard.engaged()) {
        throwJSException(env, "QuickJSContext has been destroyed");
        return nullptr;
    }

    prepareExecution();
    if (args == nullptr) {
        /* FIX: args 为 null 时 GetArrayLength 会导致 native crash */
        throwJSException(env, "args can not be null");
        return nullptr;
    }
    int argc = env->GetArrayLength(args);
    vector<JSValue> arguments;
    vector<JSValue> freeArguments;
    // 预分配容量，减少动态扩容
    arguments.reserve(argc);
    freeArguments.reserve(argc);
    for (int numArgs = 0; numArgs < argc && !env->ExceptionCheck(); numArgs++) {
        jobject arg = env->GetObjectArrayElement(args, numArgs);
        auto jsArg = toJSValue(env, thiz, arg);
        if (JS_IsException(jsArg)) {
            /* 只释放 freeArguments（owned 类型），不释放 arguments（含借用引用的 jsObject） */
            for (JSValue arg : freeArguments) {
                JS_FreeValue(context, arg);
            }
            env->DeleteLocalRef(arg);
            return nullptr;
        }

        /* toJSValue 对所有类型统一返回新引用（含集合/Map/数组/Number/Character），
         * JS_Call 不会 steal 参数引用，因此所有参数都需要在使用完后 free。
         * 之前的条件判断只覆盖基础类型和 jsObjectClass，
         * 新增的集合/Map/数组/Number/Character 类型会遗漏释放，导致引用泄漏。
         * 现在统一加入 freeArguments。 */
        freeArguments.push_back(jsArg);

        env->DeleteLocalRef(arg);
        arguments.push_back(jsArg);
    }

    if (env->ExceptionCheck()) {
        /* JNI 调用中途抛异常（GetObjectArrayElement 等）：清理已转换参数并返回 */
        env->ExceptionClear();
        for (JSValue arg : freeArguments) {
            JS_FreeValue(context, arg);
        }
        vector<JSValue>().swap(arguments);
        vector<JSValue>().swap(freeArguments);
        return nullptr;
    }

    JSValue jsObj = JS_MKPTR(this_obj_tag, reinterpret_cast<void *>(this_obj));
    JSValue jsFunc = JS_MKPTR(JS_TAG_OBJECT, reinterpret_cast<void *>(func));

    JSValue ret = JS_Call(context, jsFunc, jsObj, arguments.size(), arguments.data());
    if (JS_IsException(ret)) {
        JS_FreeValue(context, ret);
        for (JSValue argument : freeArguments) {
            JS_FreeValue(context, argument);
        }
        throwJSException(env, context);
        return nullptr;
    }

    for (JSValue argument : freeArguments) {
        JS_FreeValue(context, argument);
    }

    // release vector by swap.
    vector<JSValue>().swap(arguments);
    vector<JSValue>().swap(freeArguments);

    if (!executePendingJobLoop(env, runtime, context)) {
        JS_FreeValue(context, ret);
        return nullptr;
    }

    if (JS_IsPromise(ret)) {
        JSValue thenRet = JS_PromiseResult(context, ret);
        JS_FreeValue(context, ret);
        return toJavaObject(env, thiz, jsObj, thenRet);
    }

    return toJavaObject(env, thiz, jsObj, ret);
}

jstring QuickJSWrapper::jsonStringify(JNIEnv *env, jlong value) const {
    /* P1: CallGuard 保护——防止析构期间并发访问 QuickJS 状态 */
    CallGuard guard(this);
    if (!guard.engaged()) {
        throwJSException(env, "QuickJSContext has been destroyed");
        return nullptr;
    }

    JSValue obj = JS_JSONStringify(context, JS_MKPTR(JS_TAG_OBJECT, reinterpret_cast<void *>(value)), JS_UNDEFINED, JS_UNDEFINED);
    if (JS_IsException(obj)){
        /* FIX: 先释放异常哨兵值，再消费 QuickJS 异常 */
        JS_FreeValue(context, obj);
        throwJSException(env, context);
        return nullptr;
    }

    return toJavaString(env, obj);
}

jint QuickJSWrapper::length(JNIEnv *env, jlong value) const {
    /* P1: CallGuard 保护——防止析构期间并发访问 QuickJS 状态 */
    CallGuard guard(this);
    if (!guard.engaged()) {
        throwJSException(env, "QuickJSContext has been destroyed");
        return -1;
    }

    JSValue jsObj = JS_MKPTR(JS_TAG_OBJECT, reinterpret_cast<void *>(value));

    /* turbo JS_GetLength：数组走内置长度槽，避免 "length" atom 查找/属性读取 */
    int64_t len = 0;
    if (JS_GetLength(context, jsObj, &len) < 0) {
        throwJSException(env, context);
        return -1;
    }
    if (len < 0 || len > INT32_MAX) {
        throwJavaException(env, "java/lang/RuntimeException",
                           "array length out of int32 range");
        return -1;
    }
    return (jint) len;
}

jstring QuickJSWrapper::toJavaString(JNIEnv *env, JSValue value) const {
    /* 标准 UTF-8 → Java String（UTF-16）：ASCII 快路径走 NewStringUTF，
     * 非 ASCII/含 NUL 走 UTF-8 解码 + NewString，保证增补平面字符与
     * 内嵌 NUL 均不丢失（旧 GetStringUTFChars/NewStringUTF 会乱码或截断）。 */
    const char *str;
    size_t len;
    str = JS_ToCStringLen(context, &len, value);
    if (str == nullptr) {
        /* FIX: JS_ToCStringLen 失败（可能挂起异常），清异常并释放 value */
        if (JS_HasException(context)) {
            JSValue exc = JS_GetException(context);
            JS_FreeValue(context, exc);
        }
        JS_FreeValue(context, value);
        return nullptr;
    }
    jstring result = utf8ToJavaString(env, str, len);
    if (!result && env->ExceptionCheck()) {
        env->ExceptionClear();
    }
    JS_FreeCString(context, str);
    // JSString 类型的 JSValue 需要手动释放掉，不然会泄漏
    JS_FreeValue(context, value);
    return result;
}

jobject QuickJSWrapper::get(JNIEnv *env, jobject thiz, jlong value, jint index) {
    /* P1: CallGuard 保护——防止析构期间并发访问 QuickJS 状态 */
    CallGuard guard(this);
    if (!guard.engaged()) {
        throwJSException(env, "QuickJSContext has been destroyed");
        return nullptr;
    }

    JSValue jsObj = JS_MKPTR(JS_TAG_OBJECT, reinterpret_cast<void *>(value));
    JSValue child = JS_GetPropertyUint32(context, jsObj, index);
    if (JS_IsException(child)) {
        /* FIX: JS_GetPropertyUint32 异常时消费 QuickJS 异常并传播给 Java 侧 */
        JS_FreeValue(context, child);
        throwJSException(env, context);
        return nullptr;
    }

    return toJavaObject(env, thiz, jsObj, child);
}

void QuickJSWrapper::set(JNIEnv *env, jobject thiz, jlong this_obj, jobject value, jint index) {
    /* P1: CallGuard 保护——防止析构期间并发访问 QuickJS 状态 */
    CallGuard guard(this);
    if (!guard.engaged()) {
        throwJSException(env, "QuickJSContext has been destroyed");
        return;
    }

    JSValue jsObj = JS_MKPTR(JS_TAG_OBJECT, reinterpret_cast<void *>(this_obj));
    /* toJSValue 现在对所有类型统一返回新引用，
     * JS_SetPropertyUint32 会 steal 这个新引用，无需 DupValue/FreeValue。
     * 之前的 if/else 分支对 jsObjectClass 的借用引用执行 FreeValue，
     * 导致引用计数下溢 → use-after-free → 崩溃。 */
    JSValue child = toJSValue(env, thiz, value);
    /* toJSValue 返回 JS_EXCEPTION 时已有 pending Java 异常，
     * 不能继续调用 JNI 函数（IsInstanceOf 等），直接返回让异常传播。 */
    if (JS_IsException(child)) {
        return;
    }
    if (JS_SetPropertyUint32(context, jsObj, index, child) < 0) {
        /* JS_SetPropertyUint32 消费 child（成功转移所有权，失败也会释放），
         * 不能再次 FreeValue → double-free。 */
        /* FIX: 返回 -1 表示 QuickJS 异常，消费并传播 */
        throwJSException(env, context);
        return;
    }
}

void
QuickJSWrapper::setProperty(JNIEnv *env, jobject thiz, jlong this_obj, jstring name, jobject value) const {
    /* P1: CallGuard 保护——防止析构期间并发访问 QuickJS 状态 */
    CallGuard guard(this);
    if (!guard.engaged()) {
        throwJSException(env, "QuickJSContext has been destroyed");
        return;
    }

    std::string propName;
    if (!javaStringToUtf8(env, name, propName)) {
        if (env->ExceptionCheck()) env->ExceptionClear();
        throwJSException(env, "Failed to get property name UTF chars (out of memory)");
        return;
    }
    const char *propNameC = propName.c_str();
    JSValue propValue = toJSValue(env, thiz, value);
    /* toJSValue 现在对所有类型统一返回新引用（含 jsObjectClass 已 DupValue），
     * 不再需要在此处手动 DupValue。
     * JS_SetPropertyStr 会 steal 这个新引用。 */
    /* toJSValue 返回 JS_EXCEPTION 时已有 pending Java 异常，
     * 不能继续调用 JNI/QuickJS 函数，直接返回让异常传播。 */
    if (JS_IsException(propValue)) {
        return;
    }
    if (env->IsInstanceOf(value, jsCallFunctionClass)) {
        // 通过 JS_NewCFunctionData 创建的 fn 对象的 name 属性值被定义为 Empty 了，
        // 这里需要额外定义下，不然 js 层拿到的 fn.name 的值为空.
        JSAtom name_atom = JS_NewAtom(context, propNameC);
        JSAtom name_atom_key = JS_NewAtom(context, "name");
        JSValue nameStr = JS_AtomToString(context, name_atom);
        if (JS_IsException(nameStr)) {
            /* FIX: JS_AtomToString 异常时释放资源并消费 QuickJS 异常 */
            JS_FreeValue(context, nameStr);
            JS_FreeAtom(context, name_atom);
            JS_FreeAtom(context, name_atom_key);
            JS_FreeValue(context, propValue);
            throwJSException(env, context);
            return;
        }
        /* JS_DefinePropertyValue steals nameStr; returns -1 on failure.
         * 失败时 QuickJS 内部已释放 nameStr，不能再次 FreeValue → double-free。 */
        if (JS_DefinePropertyValue(context, propValue, name_atom_key,
                                   nameStr, JS_PROP_CONFIGURABLE) < 0) {
            /* nameStr 已被 JS_DefinePropertyValue 消费/释放，不要再次 FreeValue */
            /* propValue 此时不再需要，因为函数 name 属性设置失败，整个 setProperty 操作中止 */
            JS_FreeValue(context, propValue);
            JS_FreeAtom(context, name_atom);
            JS_FreeAtom(context, name_atom_key);
            /* FIX: JS_DefinePropertyValue 返回 -1 表示 QuickJS 异常，消费并传播 */
            throwJSException(env, context);
            return;
        }
        JS_FreeAtom(context, name_atom);
        JS_FreeAtom(context, name_atom_key);
    }

    JSValue jsObj = JS_MKPTR(JS_TAG_OBJECT, reinterpret_cast<void *>(this_obj));
    /* JS_SetPropertyStr steals propValue; returns -1 on failure.
     * 失败时 QuickJS 内部已释放 propValue，不能再次 FreeValue → double-free。 */
    if (JS_SetPropertyStr(context, jsObj, propNameC, propValue) < 0) {
        /* FIX: JS_SetPropertyStr 返回 -1 表示 QuickJS 异常，消费并传播 */
        throwJSException(env, context);
        return;
    }
}

/* P2: 使用 getEnv() 获取当前线程 JNIEnv，避免跨线程使用缓存 jniEnv。
 * 此函数在 JS_Call 执行期间被调用（通过 jsFnClosure C closure），已在 execMutex 保护范围内。
 * P2: 回调线程即 Java 发起线程（本已 attached，getEnv 直接命中 JNI_OK
 * 不触发 attach），无需 JniEnvGuard；真正跨线程的析构与 rejection
 * 上报路径已由 JniEnvGuard 覆盖（见析构函数与 throwIfUnhandledRejections）。
 * P1: 增加 alive 检查——若析构已在另一线程开始（理论上 execMutex 会阻塞，
 * 但防御性地检查可避免极端竞态下访问已释放的 context）。 */
JSValue QuickJSWrapper::jsFuncCall(int callback_id, JSValueConst this_val, int argc, JSValueConst *argv){
    if (!alive.load(std::memory_order_acquire)) {
        JS_ThrowTypeError(context, "QuickJSContext has been destroyed during callback");
        return JS_EXCEPTION;
    }
    auto env = getEnv();
    if (!env) {
        JS_ThrowTypeError(context, "Failed to obtain JNIEnv for Java callback");
        return JS_EXCEPTION;
    }
    /* P2: JNI 局部引用帧——参数装箱与 Java 返回值转换产生大量局部引用，
     * 作用域结束统一释放（返回的 JSValue 指向 QuickJS 堆，不受帧影响）。 */
    LocalFrameGuard frameGuard(env, 32);
    if (!frameGuard.active) {
        JS_ThrowInternalError(context, "Failed to push JNI local frame for callback (out of memory)");
        return JS_EXCEPTION;
    }
    jobjectArray javaArgs = env->NewObjectArray((jsize)argc, objectClass, nullptr);
    if (!javaArgs) {
        /* FIX: NewObjectArray 失败（OOM 或已抛异常），无法构造参数数组 */
        JS_ThrowTypeError(context, "Failed to allocate Java argument array for callback");
        return JS_EXCEPTION;
    }
    for (int i = 0; i < argc; i++) {
        JSValue v = JS_DupValue(context, argv[i]);
        auto java_arg = toJavaObject(env, jniThiz, this_val, v);
        if (env->ExceptionCheck()) {
            /* 参数转换内部抛了 Java 异常（如 detached typed array）：
             * 清 JNI 异常后转为 QuickJS 异常返回，不能带 pending 异常继续 JNI。 */
            env->ExceptionClear();
            if (java_arg) env->DeleteLocalRef(java_arg);
            env->DeleteLocalRef(javaArgs);
            JS_ThrowInternalError(context, "Failed to convert JS callback argument to Java");
            return JS_EXCEPTION;
        }
        env->SetObjectArrayElement(javaArgs, (jsize)i, java_arg);
        if (env->ExceptionCheck()) {
            /* FIX: SetObjectArrayElement 失败，释放资源并抛回 QuickJS */
            env->ExceptionClear();
            env->DeleteLocalRef(java_arg);
            env->DeleteLocalRef(javaArgs);
            JS_ThrowTypeError(context, "Failed to set Java argument array element");
            return JS_EXCEPTION;
        }
        env->DeleteLocalRef(java_arg);
    }
    auto result = env->CallObjectMethod(jniThiz, callFunctionBackM, callback_id, javaArgs);

    if (env->ExceptionCheck()) {     // Java 层抛了异常
        jthrowable jEx = env->ExceptionOccurred();
        env->ExceptionClear();       // 清掉 JVM 异常，否则 JNI 会崩

        std::string cMsg = "Java exception";
        jstring jMsg = nullptr;
        jclass cls = nullptr;
        jmethodID getMsg = nullptr;

        if (jEx) {
            cls = env->GetObjectClass(jEx);
            if (cls && !env->ExceptionCheck()) {
                getMsg = env->GetMethodID(cls, "getMessage", "()Ljava/lang/String;");
            }
            if (env->ExceptionCheck()) env->ExceptionClear();
            if (getMsg) {
                jMsg = (jstring)env->CallObjectMethod(jEx, getMsg);
                if (env->ExceptionCheck()) env->ExceptionClear();
            }
            if (jMsg) {
                std::string msg_utf8;
                if (javaStringToUtf8(env, jMsg, msg_utf8)) {
                    cMsg = msg_utf8;
                }
            }
        }

        // 把异常抛回 QuickJS
        JS_ThrowTypeError(context, "Java: %s", cMsg.c_str());

        // 释放资源
        if (jMsg) env->DeleteLocalRef(jMsg);
        if (cls) env->DeleteLocalRef(cls);
        if (jEx) env->DeleteLocalRef(jEx);
        env->DeleteLocalRef(javaArgs);
        if (result) env->DeleteLocalRef(result);
        return JS_EXCEPTION;
    }

    env->DeleteLocalRef(javaArgs);

    if (result == nullptr) {
        /* FIX: Java 回调返回 null，直接转换为 JS null，不走 toJSValue() */
        return JS_NULL;
    }

    bool result_is_js_object = env->IsInstanceOf(result, jsObjectClass);
    JSValue jsValue = toJSValue(env, jniThiz, result);

    if (result_is_js_object && !JS_IsException(jsValue)) {
        /* Java callFunctionBack 对返回的 JSObject 只做 decrementRefCount（不 freeValue），
         * 而 toJSValue 又 JS_DupValue 了一份给 JS 引擎；释放 wrapper 原来持有的
         * 那一份引用，否则每次回调返回 JSObject 都泄漏一个引用计数。 */
        jlong ptr = env->CallLongMethod(result, jsObjectGetValue);
        if (!env->ExceptionCheck()) {
            JS_FreeValue(context, JS_MKPTR(JS_TAG_OBJECT,
                                           reinterpret_cast<void *>(ptr)));
        } else {
            env->ExceptionClear();
        }
    }

    if (env->ExceptionCheck()) {
        /* toJSValue 对不支持的 Java 返回类型抛了 Java 异常：清除并转 JS 异常 */
        env->ExceptionClear();
        JS_FreeValue(context, jsValue);
        env->DeleteLocalRef(result);
        JS_ThrowTypeError(context, "Unsupported Java callback return value");
        return JS_EXCEPTION;
    }

    env->DeleteLocalRef(result);
    return jsValue;
}

/* P2: 使用 getEnv() 获取当前线程 JNIEnv。
 * 此函数可能在 finalizer 中被调用（jsFuncCallbackFinalizer），需使用当前线程环境。
 * P2: 非 finalizer 调用场景线程即 Java 发起线程（本已 attached，getEnv
 * 直接命中 JNI_OK 不触发 attach），无需 JniEnvGuard；finalizer 场景由
 * getEnv 内部 attach，短生命周期不 detach 为既有约定（见 getEnv 实现）。
 * P1: 增加 alive 检查——finalizer 在 JS_FreeRuntime 期间执行，
 * 此时 context 可能已被释放，但 jniThiz 全局引用仍存在（析构函数末尾才释放）。
 * 若 alive 为 false，说明析构已在进行，跳过 Java 层清理以避免 JNI 竞态。 */
void QuickJSWrapper::removeCallFunction(int callback_id) const {
    if (!alive.load(std::memory_order_acquire)) return;
    auto env = getEnv();
    if (!env || env->ExceptionCheck()) {
        return;
    }

    env->CallVoidMethod(jniThiz, removeCallFunctionM, callback_id);
    if (env->ExceptionCheck()) {
        env->ExceptionClear();
    }
}

JSValue QuickJSWrapper::toJSValue(JNIEnv *env, jobject thiz, jobject value) const {
    if (value == nullptr) {
        /* Java null → JS null（非 undefined）
         * 在 JS 中 null === undefined 为 false，
         * Java 的 null 语义上更接近 JS 的 null（有值为空），
         * 而非 undefined（未定义/未传参）。 */
        return JS_NULL;
    }

    JSValue result;
    if (env->IsInstanceOf(value, stringClass)) {
        /* P0: 原实现 GetStringUTFChars 返回 modified UTF-8（CESU-8），
         * 增补平面字符（emoji 等）以未合成代理对形式存在，JS_NewString
         * 无法正确解码产生 U+FFFD 乱码。改用 GetStringChars（UTF-16）
         * 显式合成合法 UTF-8 后经 JS_NewStringLen 传入（全库唯一正确路径）。 */
        jstring jstr = (jstring)(value);
        const jchar *u16 = env->GetStringChars(jstr, nullptr);
        if (!u16) {
            /* FIX: GetStringChars 失败（OOM 或已抛异常），返回异常值 */
            if (env->ExceptionCheck()) env->ExceptionClear();
            JS_ThrowInternalError(context, "Failed to convert Java string to JS string (out of memory)");
            return JS_EXCEPTION;
        }
        const jsize u16Len = env->GetStringLength(jstr);
        std::string utf8;
        utf16ToUtf8(u16, static_cast<size_t>(u16Len), utf8);
        env->ReleaseStringChars(jstr, u16);
        result = JS_NewStringLen(context, utf8.data(), utf8.size());
    } else if (env->IsInstanceOf(value, doubleClass)) {
        result = JS_NewFloat64(context, env->CallDoubleMethod(value, doubleGetValue));
    } else if (env->IsInstanceOf(value, integerClass)) {
        result = JS_NewInt32(context, env->CallIntMethod(value, integerGetValue));
    } else if(env->IsInstanceOf(value, longClass)) {
        jlong l_val = env->CallLongMethod(value, longGetValue);
        if (l_val > MAX_SAFE_INTEGER || l_val < -MAX_SAFE_INTEGER) {
            result = JS_NewBigInt64(context, l_val);
        } else {
            result = JS_NewInt64(context, l_val);
        }
    } else if (env->IsInstanceOf(value, booleanClass)) {
        result = JS_NewBool(context, env->CallBooleanMethod(value, booleanGetValue));
    } else if (env->IsInstanceOf(value, byteArrayClass)) {
        jbyteArray bytes = static_cast<jbyteArray>(value);
        jsize length = env->GetArrayLength(bytes);
        jbyte* byteData = env->GetByteArrayElements(bytes, nullptr);
        if (byteData == nullptr) {
            /* GetByteArrayElements 失败（OOM 或其他 JNI 错误） */
            result = JS_ThrowInternalError(context, "Failed to get byte array elements");
        } else {
            result = JS_NewArrayBufferCopy(context, reinterpret_cast<uint8_t*>(byteData), length);
            env->ReleaseByteArrayElements(bytes, byteData, JNI_ABORT);
        }
    } else if (env->IsInstanceOf(value, jsObjectClass)) {
        /* JS_MKPTR 创建的是借用引用（不增加引用计数）。
         * 为保持 toJSValue 对所有类型统一返回"新引用"的语义，
         * 这里必须 JS_DupValue，使调用方可以统一地 free 或 steal。
         * 之前的代码未 DupValue，导致 set/arrayAdd 中 JS_FreeValue
         * 对借用引用减计数，引发引用计数下溢 → use-after-free → 崩溃。 */
        jlong ptr = env->CallLongMethod(value, jsObjectGetValue);
        if (env->ExceptionCheck()) {
            env->ExceptionClear();
            JS_ThrowInternalError(context, "Failed to read JSObject pointer");
            return JS_EXCEPTION;
        }
        JSValue tmp = JS_MKPTR(JS_TAG_OBJECT, reinterpret_cast<void *>(ptr));
        result = JS_DupValue(context, tmp);
    } else if (env->IsInstanceOf(value, jsCallFunctionClass)) {
        /* P2: 使用传入的 env 而非缓存的 jniEnv */
        jint callbackId = env->CallIntMethod(value, callFunctionHashCodeM);
        if (env->ExceptionCheck()) {
            env->ExceptionClear();
            JS_ThrowInternalError(context, "Failed to compute JSCallFunction id");
            return JS_EXCEPTION;
        }
        auto *data = new (std::nothrow) JsFnCallbackOpaque{this, (int) callbackId};
        if (!data) {
            result = JS_ThrowOutOfMemory(context);
        } else {
            result = JS_NewCClosure(context, jsFnClosure, nullptr,
                                    jsFnCallbackFinalizer, 1, 0, data);
            if (JS_IsException(result)) {
                delete data;
            }
        }
    } else if (env->IsInstanceOf(value, collectionClass)) {
        /* List/Set → JS Array：递归转换每个元素 */
        std::vector<jobject> visiting;
        result = toJSValueRecursive(env, thiz, value, visiting);
        if (JS_IsException(result)) {
            return result;
        }
    } else if (env->IsInstanceOf(value, mapClass)) {
        /* Map → JS Object：递归转换每个 entry，键转为字符串 */
        std::vector<jobject> visiting;
        result = toJSValueRecursive(env, thiz, value, visiting);
        if (JS_IsException(result)) {
            return result;
        }
    } else if (env->IsInstanceOf(value, intArrayClass) ||
               env->IsInstanceOf(value, longArrayClass) ||
               env->IsInstanceOf(value, doubleArrayClass) ||
               env->IsInstanceOf(value, booleanArrayClass) ||
               env->IsInstanceOf(value, floatArrayClass) ||
               env->IsInstanceOf(value, shortArrayClass) ||
               env->IsInstanceOf(value, charArrayClass) ||
               env->IsInstanceOf(value, objectArrayClass)) {
        /* Java 原始类型数组和对象数组 → JS Array */
        std::vector<jobject> visiting;
        result = toJSValueRecursive(env, thiz, value, visiting);
        if (JS_IsException(result)) {
            return result;
        }
    } else if (env->IsInstanceOf(value, numberClass)) {
        /* Number 子类（Short/Byte/Float/BigDecimal 等）→ JS Float64 */
        result = JS_NewFloat64(context, env->CallDoubleMethod(value, numberDoubleValueM));
    } else if (env->IsInstanceOf(value, characterClass)) {
        /* Character → JS String（单字符） */
        jchar c = env->CallCharMethod(value, charCharValueM);
        char buf[5];
        int len = 0;
        if (c < 0x80) {
            buf[len++] = (char)c;
        } else if (c < 0x800) {
            buf[len++] = (char)(0xC0 | (c >> 6));
            buf[len++] = (char)(0x80 | (c & 0x3F));
        } else {
            buf[len++] = (char)(0xE0 | (c >> 12));
            buf[len++] = (char)(0x80 | ((c >> 6) & 0x3F));
            buf[len++] = (char)(0x80 | (c & 0x3F));
        }
        result = JS_NewStringLen(context, buf, static_cast<size_t>(len));
    } else {
        const auto typeName = getJavaName(env, value);
        // Throw an exception for unsupported argument type.
        throwJavaException(env, "java/lang/IllegalArgumentException", "Unsupported Java type %s",
                           typeName.c_str());
        result = JS_EXCEPTION;
    }

    return result;
}

/* 递归转换 Java 集合/数组为 JS Array/Object。
 * visiting 用于检测循环引用（基于 JNI IsSameObject 的对象身份比较）。
 * 发现循环引用时，该节点映射为 JS null（与 JS→Java 的循环跳过策略一致）。
 *
 * 引用所有权规则：
 * - toJSValue 统一返回新引用，由调用方管理。
 * - JS_SetPropertyUint32/JS_SetPropertyStr 会 steal 传入的新引用。
 * - 成功设置后不再 free；失败/异常路径需 free 所有已创建的子 JSValue。
 * - 循环引用返回 JS_NULL，不需要 free（JS_NULL 是值类型，非引用）。
 */
JSValue QuickJSWrapper::toJSValueRecursive(JNIEnv *env, jobject thiz, jobject value,
                                           std::vector<jobject>& visiting) const {
    if (value == nullptr) {
        return JS_NULL;
    }

    /* P2: JNI 局部引用帧——递归链上每层持有 iterator/entry/key/val 等局部引用，
     * 深嵌套结构（如深链表/深 Map）会线性累积直至局部引用表溢出；
     * 入口开帧、任一 return 析构统一弹帧，每层稳态仅占本帧容量。
     * 返回的 JSValue 指向 QuickJS 堆，不受 JNI 帧影响，语义安全。 */
    LocalFrameGuard frameGuard(env, 16);
    if (!frameGuard.active) {
        JS_ThrowInternalError(context, "Failed to push JNI local frame (out of memory)");
        return JS_EXCEPTION;
    }

    /* 循环引用检测：基于对象身份（IsSameObject） */
    for (const auto& seen : visiting) {
        if (env->IsSameObject(seen, value)) {
            /* 发现循环引用，返回 null（与 JS→Java 的循环跳过策略一致） */
            return JS_NULL;
        }
    }

    /* 将当前对象加入 visiting 栈 */
    visiting.push_back(value);

    JSValue result = JS_NULL;

    if (env->IsInstanceOf(value, mapClass)) {
        /* Map → JS Object */
        result = JS_NewObject(context);
        if (JS_IsException(result)) {
            visiting.pop_back();
            return result;
        }

        /* 获取 entrySet 的 iterator */
        jobject entrySet = env->CallObjectMethod(value, mapEntrySetM);
        if (entrySet == nullptr || env->ExceptionCheck()) {
            if (entrySet) env->DeleteLocalRef(entrySet);
            JS_FreeValue(context, result);
            visiting.pop_back();
            if (env->ExceptionCheck()) env->ExceptionClear();
            throwJavaException(env, "java/lang/RuntimeException",
                               "Failed to get entrySet from Map");
            return JS_EXCEPTION;
        }

        jobject iterator = env->CallObjectMethod(entrySet, collectionIteratorM);
        env->DeleteLocalRef(entrySet);
        if (iterator == nullptr || env->ExceptionCheck()) {
            if (iterator) env->DeleteLocalRef(iterator);
            JS_FreeValue(context, result);
            visiting.pop_back();
            if (env->ExceptionCheck()) env->ExceptionClear();
            throwJavaException(env, "java/lang/RuntimeException",
                               "Failed to get iterator from entrySet");
            return JS_EXCEPTION;
        }

        for (;;) {
            jboolean has_next = env->CallBooleanMethod(iterator, iteratorHasNextM);
            if (env->ExceptionCheck()) {
                /* hasNext() 异常：不能静默 break 返回部分结果 */
                env->ExceptionClear();
                env->DeleteLocalRef(iterator);
                JS_FreeValue(context, result);
                visiting.pop_back();
                throwJavaException(env, "java/lang/RuntimeException",
                                   "Map.iterator().hasNext() threw exception");
                return JS_EXCEPTION;
            }
            if (has_next != JNI_TRUE) {
                break;
            }

            jobject entry = env->CallObjectMethod(iterator, iteratorNextM);
            if (entry == nullptr || env->ExceptionCheck()) {
                /* next() 异常：不能静默 break 返回部分结果 */
                if (entry) env->DeleteLocalRef(entry);
                if (env->ExceptionCheck()) env->ExceptionClear();
                env->DeleteLocalRef(iterator);
                JS_FreeValue(context, result);
                visiting.pop_back();
                throwJavaException(env, "java/lang/RuntimeException",
                                   "Map.iterator().next() threw exception");
                return JS_EXCEPTION;
            }

            jobject key = env->CallObjectMethod(entry, mapEntryGetKeyM);
            if (env->ExceptionCheck()) {
                /* getKey() 异常：不能静默 break 返回部分结果 */
                if (key) env->DeleteLocalRef(key);
                if (env->ExceptionCheck()) env->ExceptionClear();
                env->DeleteLocalRef(entry);
                env->DeleteLocalRef(iterator);
                JS_FreeValue(context, result);
                visiting.pop_back();
                throwJavaException(env, "java/lang/RuntimeException",
                                   "Map.Entry.getKey() threw exception");
                return JS_EXCEPTION;
            }

            jobject val = env->CallObjectMethod(entry, mapEntryGetValueM);
            if (env->ExceptionCheck()) {
                /* getValue() 异常：不能静默 break 返回部分结果 */
                if (val) env->DeleteLocalRef(val);
                if (env->ExceptionCheck()) env->ExceptionClear();
                env->DeleteLocalRef(key);
                env->DeleteLocalRef(entry);
                env->DeleteLocalRef(iterator);
                JS_FreeValue(context, result);
                visiting.pop_back();
                throwJavaException(env, "java/lang/RuntimeException",
                                   "Map.Entry.getValue() threw exception");
                return JS_EXCEPTION;
            }

            /* 键转为字符串（JS Object 键只能是 string/symbol）。
             * null 键映射为字符串 "null"（与 JSON.stringify 行为一致）。 */
            std::string key_utf8;
            jstring keyStr = nullptr;
            bool keyStrIsLocal = false;  /* keyStr 是否是新建的 local ref（需单独释放） */

            if (key == nullptr) {
                key_utf8 = "null";
            } else {
                if (env->IsInstanceOf(key, stringClass)) {
                    keyStr = (jstring)key;
                } else {
                    /* 非字符串键：调用 toString() */
                    jclass objCls = env->GetObjectClass(key);
                    jmethodID toStringM = nullptr;
                    if (objCls && !env->ExceptionCheck()) {
                        toStringM = env->GetMethodID(objCls, "toString", "()Ljava/lang/String;");
                    }
                    if (objCls) env->DeleteLocalRef(objCls);
                    if (env->ExceptionCheck()) env->ExceptionClear();
                    if (toStringM) {
                        keyStr = (jstring)env->CallObjectMethod(key, toStringM);
                    }
                    if (env->ExceptionCheck() || keyStr == nullptr) {
                        /* toString() 异常：不能静默 break 返回部分结果 */
                        if (keyStr) env->DeleteLocalRef(keyStr);
                        if (env->ExceptionCheck()) env->ExceptionClear();
                        if (val) env->DeleteLocalRef(val);
                        env->DeleteLocalRef(key);
                        env->DeleteLocalRef(entry);
                        env->DeleteLocalRef(iterator);
                        JS_FreeValue(context, result);
                        visiting.pop_back();
                        throwJavaException(env, "java/lang/RuntimeException",
                                           "Map key toString() threw exception or returned null");
                        return JS_EXCEPTION;
                    }
                    keyStrIsLocal = true;
                }
                if (!javaStringToUtf8(env, keyStr, key_utf8)) {
                    if (env->ExceptionCheck()) env->ExceptionClear();
                    if (keyStrIsLocal) env->DeleteLocalRef(keyStr);
                    if (val) env->DeleteLocalRef(val);
                    env->DeleteLocalRef(key);
                    env->DeleteLocalRef(entry);
                    env->DeleteLocalRef(iterator);
                    JS_FreeValue(context, result);
                    visiting.pop_back();
                    throwJavaException(env, "java/lang/RuntimeException",
                                       "Failed to get Map key UTF chars (out of memory)");
                    return JS_EXCEPTION;
                }
            }
            const char *keyCStr = key_utf8.c_str();

            /* 递归转换 value */
            JSValue jsVal = (val == nullptr) ? JS_NULL :
                            toJSValueRecursive(env, thiz, val, visiting);
            if (JS_IsException(jsVal)) {
                if (keyStrIsLocal) env->DeleteLocalRef(keyStr);
                if (val) env->DeleteLocalRef(val);
                env->DeleteLocalRef(key);
                env->DeleteLocalRef(entry);
                env->DeleteLocalRef(iterator);
                JS_FreeValue(context, result);
                visiting.pop_back();
                return JS_EXCEPTION;
            }
            /* JS_SetPropertyStr steals jsVal; returns -1 on failure.
             * 失败时 QuickJS 内部已释放 jsVal，不能再次 FreeValue → double-free。 */
            if (JS_SetPropertyStr(context, result, keyCStr, jsVal) < 0) {
                if (keyStrIsLocal) env->DeleteLocalRef(keyStr);
                if (val) env->DeleteLocalRef(val);
                env->DeleteLocalRef(key);
                env->DeleteLocalRef(entry);
                env->DeleteLocalRef(iterator);
                JS_FreeValue(context, result);
                visiting.pop_back();
                return JS_EXCEPTION;
            }

            if (keyStrIsLocal) env->DeleteLocalRef(keyStr);
            if (val) env->DeleteLocalRef(val);
            env->DeleteLocalRef(key);
            env->DeleteLocalRef(entry);
        }

        env->DeleteLocalRef(iterator);

    } else if (env->IsInstanceOf(value, collectionClass)) {
        /* List/Set → JS Array */
        result = JS_NewArray(context);
        if (JS_IsException(result)) {
            visiting.pop_back();
            return result;
        }

        jobject iterator = env->CallObjectMethod(value, collectionIteratorM);
        if (iterator == nullptr || env->ExceptionCheck()) {
            if (iterator) env->DeleteLocalRef(iterator);
            JS_FreeValue(context, result);
            visiting.pop_back();
            if (env->ExceptionCheck()) env->ExceptionClear();
            throwJavaException(env, "java/lang/RuntimeException",
                               "Failed to get iterator from Collection");
            return JS_EXCEPTION;
        }

        uint32_t index = 0;
        for (;;) {
            jboolean has_next = env->CallBooleanMethod(iterator, iteratorHasNextM);
            if (env->ExceptionCheck()) {
                /* hasNext() 异常：不能静默 break 返回部分结果 */
                env->ExceptionClear();
                env->DeleteLocalRef(iterator);
                JS_FreeValue(context, result);
                visiting.pop_back();
                throwJavaException(env, "java/lang/RuntimeException",
                                   "Collection.iterator().hasNext() threw exception");
                return JS_EXCEPTION;
            }
            if (has_next != JNI_TRUE) {
                break;
            }

            jobject element = env->CallObjectMethod(iterator, iteratorNextM);
            if (env->ExceptionCheck()) {
                /* next() 异常：不能静默 break 返回部分结果 */
                if (element) env->DeleteLocalRef(element);
                if (env->ExceptionCheck()) env->ExceptionClear();
                env->DeleteLocalRef(iterator);
                JS_FreeValue(context, result);
                visiting.pop_back();
                throwJavaException(env, "java/lang/RuntimeException",
                                   "Collection.iterator().next() threw exception");
                return JS_EXCEPTION;
            }

            /* null 元素直接设置 JS_NULL（不截断数组） */
            if (element == nullptr) {
                if (JS_SetPropertyUint32(context, result, index++, JS_NULL) < 0) {
                    env->DeleteLocalRef(iterator);
                    JS_FreeValue(context, result);
                    visiting.pop_back();
                    return JS_EXCEPTION;
                }
                continue;
            }

            /* 递归转换元素 */
            JSValue jsElement = toJSValueRecursive(env, thiz, element, visiting);
            if (JS_IsException(jsElement)) {
                env->DeleteLocalRef(element);
                env->DeleteLocalRef(iterator);
                JS_FreeValue(context, result);
                visiting.pop_back();
                return JS_EXCEPTION;
            }

            /* JS_SetPropertyUint32 steals jsElement; returns -1 on failure.
             * 失败时 QuickJS 内部已释放 jsElement，不能再次 FreeValue → double-free。 */
            if (JS_SetPropertyUint32(context, result, index++, jsElement) < 0) {
                env->DeleteLocalRef(element);
                env->DeleteLocalRef(iterator);
                JS_FreeValue(context, result);
                visiting.pop_back();
                return JS_EXCEPTION;
            }
            env->DeleteLocalRef(element);
        }

        env->DeleteLocalRef(iterator);

    } else if (env->IsInstanceOf(value, intArrayClass)) {
        jintArray arr = static_cast<jintArray>(value);
        jsize len = env->GetArrayLength(arr);
        result = JS_NewArray(context);
        if (JS_IsException(result)) {
            visiting.pop_back();
            return result;
        }
        jint* elements = env->GetIntArrayElements(arr, nullptr);
        if (!elements) {
            JS_FreeValue(context, result);
            visiting.pop_back();
            JS_ThrowInternalError(context, "Failed to get int array elements");
            return JS_EXCEPTION;
        }
        for (jsize i = 0; i < len; i++) {
            JSValue jsVal = JS_NewInt32(context, elements[i]);
            /* JS_SetPropertyUint32 steals jsVal; returns -1 on failure.
             * 失败时 QuickJS 内部已释放 jsVal，不能再次 FreeValue → double-free。 */
            if (JS_SetPropertyUint32(context, result, i, jsVal) < 0) {
                env->ReleaseIntArrayElements(arr, elements, JNI_ABORT);
                JS_FreeValue(context, result);
                visiting.pop_back();
                return JS_EXCEPTION;
            }
        }
        env->ReleaseIntArrayElements(arr, elements, JNI_ABORT);

    } else if (env->IsInstanceOf(value, longArrayClass)) {
        jlongArray arr = static_cast<jlongArray>(value);
        jsize len = env->GetArrayLength(arr);
        result = JS_NewArray(context);
        if (JS_IsException(result)) {
            visiting.pop_back();
            return result;
        }
        jlong* elements = env->GetLongArrayElements(arr, nullptr);
        if (!elements) {
            JS_FreeValue(context, result);
            visiting.pop_back();
            JS_ThrowInternalError(context, "Failed to get long array elements");
            return JS_EXCEPTION;
        }
        for (jsize i = 0; i < len; i++) {
            jlong l_val = elements[i];
            JSValue jsVal;
            if (l_val > MAX_SAFE_INTEGER || l_val < -MAX_SAFE_INTEGER) {
                jsVal = JS_NewBigInt64(context, l_val);
                if (JS_IsException(jsVal)) {
                    env->ReleaseLongArrayElements(arr, elements, JNI_ABORT);
                    JS_FreeValue(context, result);
                    visiting.pop_back();
                    return JS_EXCEPTION;
                }
            } else {
                jsVal = JS_NewInt64(context, l_val);
            }
            /* JS_SetPropertyUint32 steals jsVal; returns -1 on failure.
             * 失败时 QuickJS 内部已释放 jsVal，不能再次 FreeValue → double-free。 */
            if (JS_SetPropertyUint32(context, result, i, jsVal) < 0) {
                env->ReleaseLongArrayElements(arr, elements, JNI_ABORT);
                JS_FreeValue(context, result);
                visiting.pop_back();
                return JS_EXCEPTION;
            }
        }
        env->ReleaseLongArrayElements(arr, elements, JNI_ABORT);

    } else if (env->IsInstanceOf(value, doubleArrayClass)) {
        jdoubleArray arr = static_cast<jdoubleArray>(value);
        jsize len = env->GetArrayLength(arr);
        result = JS_NewArray(context);
        if (JS_IsException(result)) {
            visiting.pop_back();
            return result;
        }
        jdouble* elements = env->GetDoubleArrayElements(arr, nullptr);
        if (!elements) {
            JS_FreeValue(context, result);
            visiting.pop_back();
            JS_ThrowInternalError(context, "Failed to get double array elements");
            return JS_EXCEPTION;
        }
        for (jsize i = 0; i < len; i++) {
            JSValue jsVal = JS_NewFloat64(context, elements[i]);
            /* JS_SetPropertyUint32 steals jsVal; returns -1 on failure.
             * 失败时 QuickJS 内部已释放 jsVal，不能再次 FreeValue → double-free。 */
            if (JS_SetPropertyUint32(context, result, i, jsVal) < 0) {
                env->ReleaseDoubleArrayElements(arr, elements, JNI_ABORT);
                JS_FreeValue(context, result);
                visiting.pop_back();
                return JS_EXCEPTION;
            }
        }
        env->ReleaseDoubleArrayElements(arr, elements, JNI_ABORT);

    } else if (env->IsInstanceOf(value, booleanArrayClass)) {
        jbooleanArray arr = static_cast<jbooleanArray>(value);
        jsize len = env->GetArrayLength(arr);
        result = JS_NewArray(context);
        if (JS_IsException(result)) {
            visiting.pop_back();
            return result;
        }
        jboolean* elements = env->GetBooleanArrayElements(arr, nullptr);
        if (!elements) {
            JS_FreeValue(context, result);
            visiting.pop_back();
            JS_ThrowInternalError(context, "Failed to get boolean array elements");
            return JS_EXCEPTION;
        }
        for (jsize i = 0; i < len; i++) {
            JSValue jsVal = JS_NewBool(context, elements[i]);
            /* JS_SetPropertyUint32 steals jsVal; returns -1 on failure.
             * 失败时 QuickJS 内部已释放 jsVal，不能再次 FreeValue → double-free。 */
            if (JS_SetPropertyUint32(context, result, i, jsVal) < 0) {
                env->ReleaseBooleanArrayElements(arr, elements, JNI_ABORT);
                JS_FreeValue(context, result);
                visiting.pop_back();
                return JS_EXCEPTION;
            }
        }
        env->ReleaseBooleanArrayElements(arr, elements, JNI_ABORT);

    } else if (env->IsInstanceOf(value, floatArrayClass)) {
        jfloatArray arr = static_cast<jfloatArray>(value);
        jsize len = env->GetArrayLength(arr);
        result = JS_NewArray(context);
        if (JS_IsException(result)) {
            visiting.pop_back();
            return result;
        }
        jfloat* elements = env->GetFloatArrayElements(arr, nullptr);
        if (!elements) {
            JS_FreeValue(context, result);
            visiting.pop_back();
            JS_ThrowInternalError(context, "Failed to get float array elements");
            return JS_EXCEPTION;
        }
        for (jsize i = 0; i < len; i++) {
            JSValue jsVal = JS_NewFloat64(context, elements[i]);
            /* JS_SetPropertyUint32 steals jsVal; returns -1 on failure.
             * 失败时 QuickJS 内部已释放 jsVal，不能再次 FreeValue → double-free。 */
            if (JS_SetPropertyUint32(context, result, i, jsVal) < 0) {
                env->ReleaseFloatArrayElements(arr, elements, JNI_ABORT);
                JS_FreeValue(context, result);
                visiting.pop_back();
                return JS_EXCEPTION;
            }
        }
        env->ReleaseFloatArrayElements(arr, elements, JNI_ABORT);

    } else if (env->IsInstanceOf(value, shortArrayClass)) {
        jshortArray arr = static_cast<jshortArray>(value);
        jsize len = env->GetArrayLength(arr);
        result = JS_NewArray(context);
        if (JS_IsException(result)) {
            visiting.pop_back();
            return result;
        }
        jshort* elements = env->GetShortArrayElements(arr, nullptr);
        if (!elements) {
            JS_FreeValue(context, result);
            visiting.pop_back();
            JS_ThrowInternalError(context, "Failed to get short array elements");
            return JS_EXCEPTION;
        }
        for (jsize i = 0; i < len; i++) {
            JSValue jsVal = JS_NewInt32(context, elements[i]);
            /* JS_SetPropertyUint32 steals jsVal; returns -1 on failure.
             * 失败时 QuickJS 内部已释放 jsVal，不能再次 FreeValue → double-free。 */
            if (JS_SetPropertyUint32(context, result, i, jsVal) < 0) {
                env->ReleaseShortArrayElements(arr, elements, JNI_ABORT);
                JS_FreeValue(context, result);
                visiting.pop_back();
                return JS_EXCEPTION;
            }
        }
        env->ReleaseShortArrayElements(arr, elements, JNI_ABORT);

    } else if (env->IsInstanceOf(value, charArrayClass)) {
        jcharArray arr = static_cast<jcharArray>(value);
        jsize len = env->GetArrayLength(arr);
        result = JS_NewArray(context);
        if (JS_IsException(result)) {
            visiting.pop_back();
            return result;
        }
        jchar* elements = env->GetCharArrayElements(arr, nullptr);
        if (!elements) {
            JS_FreeValue(context, result);
            visiting.pop_back();
            JS_ThrowInternalError(context, "Failed to get char array elements");
            return JS_EXCEPTION;
        }
        for (jsize i = 0; i < len; i++) {
            /* char → JS String（单字符） */
            jchar c = elements[i];
            char buf[5];
            int blen = 0;
            if (c < 0x80) {
                buf[blen++] = (char)c;
            } else if (c < 0x800) {
                buf[blen++] = (char)(0xC0 | (c >> 6));
                buf[blen++] = (char)(0x80 | (c & 0x3F));
            } else {
                buf[blen++] = (char)(0xE0 | (c >> 12));
                buf[blen++] = (char)(0x80 | ((c >> 6) & 0x3F));
                buf[blen++] = (char)(0x80 | (c & 0x3F));
            }
            buf[blen] = '\0';
            JSValue jsVal = JS_NewString(context, buf);
            if (JS_IsException(jsVal)) {
                env->ReleaseCharArrayElements(arr, elements, JNI_ABORT);
                JS_FreeValue(context, result);
                visiting.pop_back();
                return JS_EXCEPTION;
            }
            /* JS_SetPropertyUint32 steals jsVal; returns -1 on failure.
             * 失败时 QuickJS 内部已释放 jsVal，不能再次 FreeValue → double-free。 */
            if (JS_SetPropertyUint32(context, result, i, jsVal) < 0) {
                env->ReleaseCharArrayElements(arr, elements, JNI_ABORT);
                JS_FreeValue(context, result);
                visiting.pop_back();
                return JS_EXCEPTION;
            }
        }
        env->ReleaseCharArrayElements(arr, elements, JNI_ABORT);

    } else if (env->IsInstanceOf(value, objectArrayClass)) {
        jobjectArray arr = static_cast<jobjectArray>(value);
        jsize len = env->GetArrayLength(arr);
        result = JS_NewArray(context);
        if (JS_IsException(result)) {
            visiting.pop_back();
            return result;
        }
        for (jsize i = 0; i < len; i++) {
            jobject element = env->GetObjectArrayElement(arr, i);
            if (env->ExceptionCheck()) {
                if (element) env->DeleteLocalRef(element);
                env->ExceptionClear();
                JS_FreeValue(context, result);
                visiting.pop_back();
                throwJavaException(env, "java/lang/RuntimeException",
                                   "Failed to get object array element at index %d", i);
                return JS_EXCEPTION;
            }
            if (element == nullptr) {
                if (JS_SetPropertyUint32(context, result, i, JS_NULL) < 0) {
                    JS_FreeValue(context, result);
                    visiting.pop_back();
                    return JS_EXCEPTION;
                }
                continue;
            }
            /* 递归转换元素——使用 toJSValueRecursive 共享 visiting 栈，
             * 以正确检测对象数组与嵌套集合之间的跨层循环引用。
             * 非集合/Map/数组的基础类型会在 toJSValueRecursive 的兜底分支
             * 走 toJSValue 完整类型分发。 */
            JSValue jsElement = toJSValueRecursive(env, thiz, element, visiting);
            env->DeleteLocalRef(element);
            if (JS_IsException(jsElement)) {
                JS_FreeValue(context, result);
                visiting.pop_back();
                return JS_EXCEPTION;
            }
            /* JS_SetPropertyUint32 steals jsElement; returns -1 on failure.
             * 失败时 QuickJS 内部已释放 jsElement，不能再次 FreeValue → double-free。 */
            if (JS_SetPropertyUint32(context, result, i, jsElement) < 0) {
                JS_FreeValue(context, result);
                visiting.pop_back();
                return JS_EXCEPTION;
            }
        }

    } else {
        /* 兜底：走 toJSValue 的完整类型分发（基础类型、JSObject、JSCallFunction 等） */
        result = toJSValue(env, thiz, value);
    }

    visiting.pop_back();
    return result;
}

void QuickJSWrapper::freeValue(jlong value) const {
    /* P1: CallGuard 保护——即使 freeValue 仅做引用计数操作，
     * 仍需防止析构释放 context 后访问。 */
    CallGuard guard(this);
    if (!guard.engaged()) return;
    JSValue jsObj = JS_MKPTR(JS_TAG_OBJECT, reinterpret_cast<void *>(value));
    JS_FreeValue(context, jsObj);
}

void QuickJSWrapper::dupValue(jlong value) const {
    /* P1: CallGuard 保护 */
    CallGuard guard(this);
    if (!guard.engaged()) return;
    JSValue jsObj = JS_MKPTR(JS_TAG_OBJECT, reinterpret_cast<void *>(value));
    JS_DupValue(context, jsObj);
}

/**
 * @deprecated
 * See {@link freeValue(String)}
 * @param value
 */
void QuickJSWrapper::freeDupValue(jlong value) const {
    /* P1: CallGuard 保护 */
    CallGuard guard(this);
    if (!guard.engaged()) return;
    JSValue jsObj = JS_MKPTR(JS_TAG_OBJECT, reinterpret_cast<void *>(value));
    JS_FreeValue(context, jsObj);
}

jobject QuickJSWrapper::parseJSON(JNIEnv *env, jobject thiz, jstring json) {
    /* P1: CallGuard 保护——防止析构期间并发访问 QuickJS 状态 */
    CallGuard guard(this);
    if (!guard.engaged()) {
        throwJSException(env, "QuickJSContext has been destroyed");
        return nullptr;
    }

    /* parseJSON 调用 JS_ParseJSON2，是 JSON 解析而非 JS 执行，
     * QuickJS 中断 handler 仅在 JS_Eval/JS_Call/JS_ExecutePendingJob 期间触发，
     * 因此不需要 prepareExecution()。外层调用方（如 evaluate）已通过
     * prepareExecution() 覆盖了后续的 pending job 执行。 */
    std::string json_utf8;
    if (!javaStringToUtf8(env, json, json_utf8)) {
        /* FIX: 字符串转换失败（OOM 或已抛异常），清除 pending exception
         * 并抛出 QuickJSException，与 evaluate()/compile() 路径保持一致 */
        if (env->ExceptionCheck()) env->ExceptionClear();
        throwJSException(env, "Failed to get JSON UTF chars (out of memory)");
        return nullptr;
    }
    auto jsonObj = JS_ParseJSON2(context, json_utf8.c_str(), json_utf8.size(),
                                 "parseJSON.js", JS_PARSE_JSON_EXT);
    if (JS_IsException(jsonObj)) {
        /* FIX: 先释放异常哨兵值，再消费 QuickJS 异常 */
        JS_FreeValue(context, jsonObj);
        throwJSException(env, context);
        return nullptr;
    }

    JSValue jsObj = JS_UNDEFINED;
    jobject result = toJavaObject(env, thiz, jsObj, jsonObj);
    return result;
}

jobject QuickJSWrapper::evaluate(JNIEnv *env, jobject thiz, jstring script, jstring file_name) {
    /* P1: CallGuard 保护——防止析构期间并发执行 QuickJS 操作 */
    CallGuard guard(this);
    if (!guard.engaged()) {
        throwJSException(env, "QuickJSContext has been destroyed");
        return nullptr;
    }

    std::string script_utf8;
    if (!javaStringToUtf8(env, script, script_utf8)) {
        /* FIX: 字符串转换失败（OOM 或已抛异常） */
        if (env->ExceptionCheck()) env->ExceptionClear();
        throwJSException(env, "Failed to get script UTF chars (out of memory)");
        return nullptr;
    }
    std::string file_name_utf8;
    if (!javaStringToUtf8(env, file_name, file_name_utf8)) {
        /* FIX: 文件名转换失败 */
        if (env->ExceptionCheck()) env->ExceptionClear();
        throwJSException(env, "Failed to get file name UTF chars (out of memory)");
        return nullptr;
    }

    prepareExecution();
    JSValue result = JS_Eval(context, script_utf8.c_str(), script_utf8.size(),
                             file_name_utf8.c_str(), JS_EVAL_TYPE_GLOBAL);
    if (JS_IsException(result)) {
        /* FIX: 与 call() 保持一致——异常路径显式释放 result（JS_EXCEPTION 为哨兵值，
         * JS_FreeValue 对其是 no-op，但保持一致性并防止未来语义变化） */
        JS_FreeValue(context, result);
        throwJSException(env, context);
        return nullptr;
    }

    if (!executePendingJobLoop(env, runtime, context)) {
        JS_FreeValue(context, result);
        return nullptr;
    }

    return toJavaObject(env, thiz, JS_UNDEFINED, result);
}

jbyteArray QuickJSWrapper::compile(JNIEnv *env, jstring source, jstring file_name, jboolean isModule) const {
    /* P1: CallGuard 保护——防止析构期间并发访问 QuickJS 状态。
     * compile 仅编译不执行，但仍访问 context/runtime，
     * 且后续 execute(bytecode) 会在此 guard 释放后重新获取。
     * compile 为 const 方法，CallGuard 接受 const 指针。 */
    CallGuard guard(this);
    if (!guard.engaged()) {
        throwJSException(env, "QuickJSContext has been destroyed");
        return nullptr;
    }

    /* compile 使用 JS_EVAL_FLAG_COMPILE_ONLY（仅编译，不执行），
     * QuickJS 中断 handler 不会在编译期间触发，因此不需要 prepareExecution()。
     * 后续 execute(bytecode) 会调用 prepareExecution() 再执行编译产物。
     * 注意：本方法是 const，prepareExecution() 修改 interruptState 无法调用。 */
    std::string source_utf8;
    if (!javaStringToUtf8(env, source, source_utf8)) {
        /* FIX: 字符串转换失败（OOM 或已抛异常） */
        if (env->ExceptionCheck()) env->ExceptionClear();
        throwJSException(env, "Failed to get source code UTF chars (out of memory)");
        return nullptr;
    }
    std::string file_name_utf8;
    if (!javaStringToUtf8(env, file_name, file_name_utf8)) {
        /* FIX: 文件名转换失败 */
        if (env->ExceptionCheck()) env->ExceptionClear();
        throwJSException(env, "Failed to get file name UTF chars (out of memory)");
        return nullptr;
    }
    const char *sourceCode = source_utf8.c_str();
    const char *fileName = file_name_utf8.c_str();
    const bool isJson = has_suffix(fileName, ".json") || has_suffix(fileName, ".json5");
    const bool isJson5 = has_suffix(fileName, ".json5");
    auto eval_flags =  JS_EVAL_FLAG_COMPILE_ONLY;
    if (isModule)
        eval_flags |= JS_EVAL_TYPE_MODULE;
    else
        eval_flags |= JS_EVAL_TYPE_GLOBAL;
    JSValue compiled;
    if (isJson) {
        int flags = isJson5 ? JS_PARSE_JSON_EXT : 0;
        compiled = JS_ParseJSON2(context, sourceCode, source_utf8.size(), fileName, flags);
    } else {
        compiled = JS_Eval(context, sourceCode, source_utf8.size(), fileName, eval_flags);
    }

    if (JS_IsException(compiled)) {
        /* FIX: 先释放异常哨兵值，再消费 QuickJS 异常 */
        JS_FreeValue(context, compiled);
        throwJSException(env, context);
        return nullptr;
    }

    size_t bufferLength = 0;
    uint8_t *buffer = nullptr;
    if (isJson) {
        buffer = JS_WriteObject(context, &bufferLength, compiled, 0);
    } else {
        /* turbo QBC v2 lazy bytecode：函数按需物化，冷启动/常驻堆更优；
         * 读取侧 JS_ReadObject(..., JS_READ_OBJ_BYTECODE) 透明兼容 legacy 与 QBC v2。 */
        buffer = qjs_turbo_write_bytecode(context, &bufferLength, compiled, 0);
    }
    /* FIX: JS_WriteObject/QJS_WriteLazyBytecode 可能因 OOM 或序列化失败返回 nullptr 但不设置 JS 异常。
     * 在此统一处理 buffer 为空或长度为 0 的情况。 */
    if (!buffer || bufferLength == 0) {
        if (env->ExceptionCheck()) env->ExceptionClear();
        JS_FreeValue(context, compiled);
        if (buffer) js_free(context, buffer);
        throwJavaException(env, "java/lang/RuntimeException",
                           "Failed to serialize compiled bytecode (JS_WriteObject returned null)");
        return nullptr;
    }

    auto result = env->NewByteArray(bufferLength);
    /* FIX: NewByteArray 可能因 OOM 返回 nullptr 并抛 OutOfMemoryError。 */
    if (!result) {
        if (env->ExceptionCheck()) env->ExceptionClear();
        js_free(context, buffer);
        JS_FreeValue(context, compiled);
        throwJavaException(env, "java/lang/OutOfMemoryError",
                           "Failed to allocate Java byte array for compiled bytecode");
        return nullptr;
    }
    env->SetByteArrayRegion(result, 0, bufferLength, reinterpret_cast<const jbyte*>(buffer));
    /* FIX: SetByteArrayRegion 可能因 OOM 或越界抛出 ArrayIndexOutOfBoundsException。
     * 清除异常并释放已创建的 result 数组，避免返回部分填充的损坏数据。 */
    if (env->ExceptionCheck()) {
        env->ExceptionClear();
        env->DeleteLocalRef(result);
        js_free(context, buffer);
        JS_FreeValue(context, compiled);
        throwJavaException(env, "java/lang/RuntimeException",
                           "Failed to copy bytecode into Java byte array (SetByteArrayRegion)");
        return nullptr;
    }

    JS_FreeValue(context, compiled);
    js_free(context, buffer);

    return result;
}

jobject QuickJSWrapper::execute(JNIEnv *env, jobject thiz, jbyteArray bytecode) {
    /* P1: CallGuard 保护——防止析构期间并发执行 QuickJS 操作 */
    CallGuard guard(this);
    if (!guard.engaged()) {
        throwJSException(env, "QuickJSContext has been destroyed");
        return nullptr;
    }

    if(bytecode == nullptr) {
        throwJSException(env, "bytecode can not be null");
        return nullptr;
    }

    prepareExecution();
    const auto buffer = env->GetByteArrayElements(bytecode, nullptr);
    if (!buffer) {
        /* FIX: GetByteArrayElements 失败（OOM 或已抛异常），直接返回 */
        return nullptr;
    }
    const auto bufferLength = env->GetArrayLength(bytecode);
    /* FIX: GetArrayLength 在极端 JNI 状态下可能失败，此时需释放已获取的 buffer */
    if (env->ExceptionCheck()) {
        env->ExceptionClear();
        env->ReleaseByteArrayElements(bytecode, buffer, JNI_ABORT);
        throwJavaException(env, "java/lang/RuntimeException", "Failed to get bytecode array length");
        return nullptr;
    }
    auto obj = JS_ReadObject(context, reinterpret_cast<const uint8_t*>(buffer), bufferLength, JS_READ_OBJ_BYTECODE);
    env->ReleaseByteArrayElements(bytecode, buffer, JNI_ABORT);

    if (JS_IsException(obj)) {
        /* FIX: 先释放异常哨兵值，再消费 QuickJS 异常 */
        JS_FreeValue(context, obj);
        throwJSException(env, context);
        return nullptr;
    }

    if (JS_ResolveModule(context, obj)) {
        JS_FreeValue(context, obj);
        /* FIX: JS_ResolveModule 失败时设置 QuickJS 异常，消费并传播 */
        throwJSException(env, context);
        return nullptr;
    }

    if (JS_VALUE_GET_TAG(obj) == JS_TAG_MODULE) {
        js_module_set_import_meta(context, obj, FALSE, FALSE, nullptr);
    }

    auto val = JS_EvalFunction(context, obj);

    if (!executePendingJobLoop(env, runtime, context)) {
        JS_FreeValue(context, val);
        return nullptr;
    }

    jobject result;
    if (!JS_IsException(val)) {
        result = toJavaObject(env, thiz, JS_UNDEFINED, val);
    } else {
        /* FIX: JS_EvalFunction 异常路径必须释放 val，否则引用泄漏 */
        JS_FreeValue(context, val);
        result = nullptr;
        throwJSException(env, context);
    }

    return result;
}

jobject
QuickJSWrapper::evaluateModule(JNIEnv *env, jobject thiz, jstring script, jstring file_name) {
    /* P1: CallGuard 保护——防止析构期间并发执行 QuickJS 操作 */
    CallGuard guard(this);
    if (!guard.engaged()) {
        throwJSException(env, "QuickJSContext has been destroyed");
        return nullptr;
    }

    std::string script_utf8;
    if (!javaStringToUtf8(env, script, script_utf8)) {
        /* FIX: 字符串转换失败（OOM 或已抛异常），清除异常并返回 */
        if (env->ExceptionCheck()) env->ExceptionClear();
        throwJSException(env, "Failed to get script UTF chars (out of memory)");
        return nullptr;
    }
    std::string file_name_utf8;
    if (!javaStringToUtf8(env, file_name, file_name_utf8)) {
        /* FIX: file_name 转换失败 */
        if (env->ExceptionCheck()) env->ExceptionClear();
        throwJSException(env, "Failed to get file name UTF chars (out of memory)");
        return nullptr;
    }

    prepareExecution();
    /* turbo 的 JS_GetImportMeta 不再自动补 url/main：模块求值改走
     * compile-only → resolve → js_module_set_import_meta → eval。 */
    JSValue func = JS_Eval(context, script_utf8.c_str(), script_utf8.size(),
                           file_name_utf8.c_str(),
                           JS_EVAL_TYPE_MODULE | JS_EVAL_FLAG_COMPILE_ONLY);
    if (!JS_IsException(func)) {
        if (JS_ResolveModule(context, func)) {
            JS_FreeValue(context, func);
            func = JS_EXCEPTION;
        } else if (js_module_set_import_meta(context, func, FALSE, FALSE,
                                             file_name_utf8.c_str()) < 0) {
            JS_FreeValue(context, func);
            func = JS_EXCEPTION;
        }
    }
    if (JS_IsException(func)) {
        JS_FreeValue(context, func);
        throwJSException(env, context);
        return nullptr;
    }
    JSValue result = JS_EvalFunction(context, func);
    if (JS_IsException(result)) {
        /* FIX: 异常路径显式释放 result（与 call()/evaluate() 保持一致） */
        JS_FreeValue(context, result);
        throwJSException(env, context);
        return nullptr;
    }

    if (!executePendingJobLoop(env, runtime, context)) {
        JS_FreeValue(context, result);
        return nullptr;
    }

    JSValue global = JS_GetGlobalObject(context);
    jobject jsObj = toJavaObject(env, thiz, global, result);
    JS_FreeValue(context, global);
    return jsObj;
}

jobject QuickJSWrapper::getOwnPropertyNames(JNIEnv *env, jobject thiz, jlong obj) {
    /* P1: CallGuard 保护——防止析构期间并发访问 QuickJS 状态 */
    CallGuard guard(this);
    if (!guard.engaged()) {
        throwJSException(env, "QuickJSContext has been destroyed");
        return nullptr;
    }

    if (JS_IsException(ownPropertyNames)) {
        throwJSException(env, context);
        return nullptr;
    }

    JSValue jsObject = JS_MKPTR(JS_TAG_OBJECT, reinterpret_cast<void *>(obj));
    JSValue ret = JS_Call(context, ownPropertyNames, JS_NULL, 1, &jsObject);
    if (JS_IsException(ret)) {
        /* FIX: 先释放 ret（JS_EXCEPTION 哨兵值，free 为 no-op），再消费 QuickJS 异常，
         * 与 call() 的异常处理顺序保持一致 */
        JS_FreeValue(context, ret);
        throwJSException(env, context);
        return nullptr;
    }

    return toJavaObject(env, thiz, JS_UNDEFINED, ret);
}

jboolean QuickJSWrapper::contains(JNIEnv *env, jlong object_handle, jstring key) const {
    /* P1: CallGuard 保护——防止析构期间并发访问 QuickJS 状态 */
    CallGuard guard(this);
    if (!guard.engaged()) {
        throwJSException(env, "QuickJSContext has been destroyed");
        return JNI_FALSE;
    }

    JSValue this_obj = JS_MKPTR(JS_TAG_OBJECT, reinterpret_cast<void *>(object_handle));
    std::string key_utf8;
    if (!javaStringToUtf8(env, key, key_utf8)) {
        /* FIX: 字符串转换失败（OOM 或已抛异常），清除异常并返回 */
        if (env->ExceptionCheck()) env->ExceptionClear();
        throwJSException(env, "Failed to get key UTF chars (out of memory)");
        return JNI_FALSE;
    }
    JSAtom atom = JS_NewAtom(context, key_utf8.c_str());
    int result = JS_HasProperty(context, this_obj, atom);
    JS_FreeAtom(context, atom);
    /* FIX: JS_HasProperty 返回 -1 表示 QuickJS 异常，需传播给 Java 侧 */
    if (result < 0) {
        throwJSException(env, context);
        return JNI_FALSE;
    }
    return result;
}

jobjectArray QuickJSWrapper::getKeys(JNIEnv *env, jlong value) const {
    /* P1: CallGuard 保护——防止析构期间并发访问 QuickJS 状态 */
    CallGuard guard(this);
    if (!guard.engaged()) {
        throwJSException(env, "QuickJSContext has been destroyed");
        return nullptr;
    }

    JSValue val = JS_MKPTR(JS_TAG_OBJECT, reinterpret_cast<void *>(value));
    JSPropertyEnum *props = nullptr;
    uint32_t prop_count = 0;
    int ret = JS_GetOwnPropertyNames(context, &props, &prop_count, val, JS_GPN_STRING_MASK | JS_GPN_SYMBOL_MASK | JS_GPN_ENUM_ONLY);
    if (ret < 0) {
        /* FIX: JS_GetOwnPropertyNames 失败，消费 QuickJS 异常并传播给 Java 侧 */
        throwJSException(env, context);
        return nullptr;
    }
    jobjectArray result_array = env->NewObjectArray(prop_count, stringClass, nullptr);
    if (result_array == nullptr) {
        /* FIX: NewObjectArray 失败（OOM），清除 pending JNI 异常并抛出统一错误 */
        if (env->ExceptionCheck()) env->ExceptionClear();
        JS_FreePropertyEnum(context, props, prop_count);
        throwJSException(env, "Failed to allocate String[] for property keys (out of memory)");
        return nullptr;
    }
    for (uint32_t i = 0; i < prop_count; ++i) {
        JSValue key = JS_AtomToValue(context, props[i].atom);
        if (JS_IsException(key)) {
            /* FIX: JS_AtomToValue 异常时消费 QuickJS 异常并传播给 Java 侧 */
            JS_FreeValue(context, key);
            JS_FreePropertyEnum(context, props, prop_count);
            throwJSException(env, context);
            return nullptr;
        }
        if (JS_IsString(key)) {
            size_t str_len = 0;
            const char *str = JS_ToCStringLen(context, &str_len, key);
            if (str == nullptr) {
                /* FIX: JS_ToCStringLen 失败，释放资源并整体失败 */
                JS_FreeValue(context, key);
                JS_FreePropertyEnum(context, props, prop_count);
                throwJavaException(env, "java/lang/RuntimeException",
                                   "Failed to convert property key to C string at index %u", i);
                return nullptr;
            }
            jstring java_str = utf8ToJavaString(env, str, str_len);
            if (!java_str || env->ExceptionCheck()) {
                /* FIX: NewStringUTF 失败（OOM），释放所有资源并整体失败 */
                if (env->ExceptionCheck()) env->ExceptionClear();
                if (java_str) env->DeleteLocalRef(java_str);
                JS_FreeCString(context, str);
                JS_FreeValue(context, key);
                JS_FreePropertyEnum(context, props, prop_count);
                throwJavaException(env, "java/lang/OutOfMemoryError",
                                   "Failed to create Java string for property key at index %u", i);
                return nullptr;
            }
            env->SetObjectArrayElement(result_array, i, java_str);
            if (env->ExceptionCheck()) {
                /* FIX: SetObjectArrayElement 失败，释放所有资源并整体失败 */
                env->ExceptionClear();
                env->DeleteLocalRef(java_str);
                JS_FreeCString(context, str);
                JS_FreeValue(context, key);
                JS_FreePropertyEnum(context, props, prop_count);
                throwJavaException(env, "java/lang/RuntimeException",
                                   "Failed to set property key array element at index %u", i);
                return nullptr;
            }
            env->DeleteLocalRef(java_str);
            JS_FreeCString(context, str);
        }
        JS_FreeValue(context, key);
    }
    JS_FreePropertyEnum(context, props, prop_count);
    return result_array;
}

void QuickJSWrapper::arrayAdd(JNIEnv *env, jobject thiz, jlong object_handle, jobject value) {
    /* P1: CallGuard 保护——防止析构期间并发访问 QuickJS 状态 */
    CallGuard guard(this);
    if (!guard.engaged()) {
        throwJSException(env, "QuickJSContext has been destroyed");
        return;
    }

    JSValue this_obj = JS_MKPTR(JS_TAG_OBJECT, reinterpret_cast<void *>(object_handle));
    /* turbo JS_GetLength：数组追加走内置长度槽，避免 atom/属性查询 */
    int64_t len = 0;
    if (JS_GetLength(context, this_obj, &len) < 0) {
        throwJSException(env, context);
        return;
    }
    if (len < 0 || len > (int64_t) UINT32_MAX) {
        throwJavaException(env, "java/lang/RuntimeException",
                           "array length out of range");
        return;
    }
    /* toJSValue 现在对所有类型统一返回新引用，
     * JS_SetPropertyUint32 会 steal 这个新引用，无需 DupValue/FreeValue。 */
    JSValue child = toJSValue(env, thiz, value);
    /* toJSValue 返回 JS_EXCEPTION 时已有 pending Java 异常，
     * 不能继续调用 QuickJS 函数，直接返回让异常传播。 */
    if (JS_IsException(child)) {
        return;
    }
    if (JS_SetPropertyUint32(context, this_obj, (uint32_t) len, child) < 0) {
        /* JS_SetPropertyUint32 消费 child（成功转移所有权，失败也会释放），
         * 不能再次 FreeValue → double-free。 */
        /* FIX: 返回 -1 表示 QuickJS 异常，消费并传播 */
        throwJSException(env, context);
        return;
    }
}