/*
 * quickjs_ext.cpp - QuickJS-Turbo 引擎级扩展模块注册
 *
 * 将原先在 JNI 层（quickjs_wrapper.cpp）注册的所有扩展模块下沉到引擎层。
 * 宿主创建 context 后调用 qjs_ext_install_all() 一次性完成：
 *   - wasm3 环境创建（按 runtime 存储，随 runtime 生命周期管理）
 *   - C 层全局模块注册：Buffer/zlib/fs/crypto/webcrypto/sqlite/wasm/path
 *   - qjs 扩展模块：HTML/URL/TextCodec
 *   - JS 层封装库注入：Date polyfill / console / sqlite3.js
 *     （wasm.js 由 modules/wasm.c 自带 IIFE 注入，不再暴露 globalThis.wasm）
 *
 * wasm3 环境的销毁通过 turbo 的 JS_AddRuntimeFinalizer 在 JS_FreeRuntime
 * 末尾执行（此时所有 JS 对象/finalizer 均已释放），无需修改引擎核心源码。
 *
 * 纯 C/C++ 实现，无 JNI 依赖，可编译为各平台静态库。
 */

#include <string.h>
#include <mutex>
#include <unordered_map>
#include "qjs_native.h"
#include "quickjs_extend_libraries.h"

/*
 * C 链接导出：供 bridge / JNI wrapper / 测试宿主调用。
 * extern "C" 必须位于定义之前才能生效。
 */
extern "C" {

int qjs_ext_install_all(JSContext *ctx);
void qjs_ext_free(JSRuntime *rt);
/* ext_data 访问器（JSRuntime 结构对扩展层不透明，按 runtime 指针映射） */
void *qjs_ext_get_data(JSRuntime *rt);
void qjs_ext_set_data(JSRuntime *rt, void *p);

} /* extern "C" */

/* runtime -> wasm3 环境映射（多引擎/多 isolate 场景按 runtime 隔离） */
static std::mutex g_ext_data_mutex;
static std::unordered_map<JSRuntime *, void *> g_ext_data;

static void qjs_ext_runtime_finalizer(JSRuntime *rt, void *arg)
{
    (void) arg;
    qjs_ext_free(rt);
}

void *qjs_ext_get_data(JSRuntime *rt)
{
    if (!rt)
        return NULL;
    std::lock_guard<std::mutex> lk(g_ext_data_mutex);
    auto it = g_ext_data.find(rt);
    return it == g_ext_data.end() ? NULL : it->second;
}

void qjs_ext_set_data(JSRuntime *rt, void *p)
{
    if (!rt)
        return;
    if (!p) {
        std::lock_guard<std::mutex> lk(g_ext_data_mutex);
        g_ext_data.erase(rt);
        return;
    }

    bool need_finalizer = false;
    {
        std::lock_guard<std::mutex> lk(g_ext_data_mutex);
        auto it = g_ext_data.find(rt);
        if (it != g_ext_data.end()) {
            it->second = p;
            return;
        }
        need_finalizer = true;
    }
    /* 懒创建路径：先挂 runtime finalizer，再登记映射 */
    if (need_finalizer)
        JS_AddRuntimeFinalizer(rt, qjs_ext_runtime_finalizer, NULL);
    std::lock_guard<std::mutex> lk(g_ext_data_mutex);
    g_ext_data[rt] = p;
}

/* JS 层封装库注入（与原 loadExtendLibraries 一致） */
/* 全局补充垫片：queueMicrotask 是浏览器/Node 的标准 API，QuickJS 内核不提供。
 * Promise.then 的回调即微任务；回调抛错进未处理 rejection 管道（宿主可诊断）。 */
static const char *QJS_GLOBALS_SHIM =
    "if (typeof globalThis.queueMicrotask === 'undefined') {"
    "  globalThis.queueMicrotask = function (fn) {"
    "    if (typeof fn !== 'function')"
    "      throw new TypeError('queueMicrotask expects a function');"
    "    Promise.resolve().then(function () { fn(); });"
    "  };"
    "}";

static int qjs_ext_load_js_libraries(JSContext *ctx)
{
    static const struct {
        const char *src;
        const char *name;
    } libs[] = {
        { DATE_POLYFILL, "date-polyfill.js" },
        { CONSOLE, "console.js" },
        { SQLITE, "sqlite3.js" },
        { QJS_GLOBALS_SHIM, "globals-shim.js" },
    };
    for (size_t i = 0; i < sizeof(libs) / sizeof(libs[0]); i++) {
        JSValue v = JS_Eval(ctx, libs[i].src, strlen(libs[i].src),
                            libs[i].name, JS_EVAL_TYPE_GLOBAL);
        if (JS_IsException(v)) {
            /* 保留 pending exception 交给宿主（bridge/JNI）报告 */
            JS_FreeValue(ctx, v);
            return 0;
        }
        JS_FreeValue(ctx, v);
    }
    return 1;
}

/*
 * 引擎级模块统一注册入口。
 * 宿主（bridge qjs_new_context / JNI wrapper 构造函数）在 JS_NewContext
 * 成功后调用；同一 runtime 多 context 复用同一 wasm3 环境。
 * 返回 0 表示注册失败（ctx 中已设置异常）。
 */
int qjs_ext_install_all(JSContext *ctx)
{
    JSRuntime *rt = JS_GetRuntime(ctx);

    /* 初始化 wasm3 环境（用于 WebAssembly 模块加载），
     * 销毁由 runtime finalizer → qjs_ext_free 统一处理 */
    if (!qjs_ext_get_data(rt)) {
        IM3Environment env = m3_NewEnvironment();
        if (!env)
            return 0;
        if (JS_AddRuntimeFinalizer(rt, qjs_ext_runtime_finalizer, NULL) < 0) {
            m3_FreeEnvironment(env);
            return 0;
        }
        std::lock_guard<std::mutex> lk(g_ext_data_mutex);
        auto it = g_ext_data.find(rt);
        if (it == g_ext_data.end()) {
            g_ext_data[rt] = env;
        } else {
            /* 并发创建兜底：复用已有环境 */
            m3_FreeEnvironment(env);
        }
    }

    JSValue global_obj = JS_GetGlobalObject(ctx);
    if (!qjs_buffer_init(ctx, "Buffer") ||
        qjs_fs_install_global(ctx, global_obj) < 0 ||
        qjs_crypto_install_global(ctx, global_obj) < 0 ||
        qjs_webcrypto_install_global(ctx, global_obj) < 0) {
        JS_FreeValue(ctx, global_obj);
        return 0;
    }
    qjs_zlib_install_global(ctx, global_obj);
    qjs__mod_sqlite3_init(ctx, global_obj);
    qjs__mod_wasm_init(ctx, global_obj);
    qjs_setup_path(ctx, global_obj);

    /* QJS 扩展模块：HTML/URL/TextCodec（qjs_jsonpath 注释提及但未注册） */
    if (qjs_html_init(ctx) != 0 || qjs_url_init(ctx) != 0 ||
        qjs_textcodec_init(ctx) != 0) {
        JS_FreeValue(ctx, global_obj);
        return 0;
    }

    /* 可选插件示例：全局 JSON5（-DQJS_ENABLE_JSON5=ON 时编译并注册） */
#ifdef QJS_ENABLE_JSON5
    if (qjs_json5_init(ctx, global_obj) != 0) {
        JS_FreeValue(ctx, global_obj);
        return 0;
    }
#endif

    JS_FreeValue(ctx, global_obj);

    /* JS 层封装库注入 */
    if (!qjs_ext_load_js_libraries(ctx)) {
        return 0;
    }

    return 1;
}

/*
 * runtime 释放阶段统一销毁扩展数据。
 * 由 JS_AddRuntimeFinalizer 注册的回调在 JS_FreeRuntime 末尾调用，
 * 此时所有 GC 对象/finalizer（含 wasm 对象）均已释放，可安全销毁 wasm3 环境。
 */
void qjs_ext_free(JSRuntime *rt)
{
    void *p = NULL;
    {
        std::lock_guard<std::mutex> lk(g_ext_data_mutex);
        auto it = g_ext_data.find(rt);
        if (it != g_ext_data.end()) {
            p = it->second;
            g_ext_data.erase(it);
        }
    }
    if (p)
        m3_FreeEnvironment((IM3Environment) p);
}

