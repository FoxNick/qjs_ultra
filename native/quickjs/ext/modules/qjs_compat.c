/*
 * qjs_compat.c — QuickJS-Turbo 兼容层实现
 *
 * 补齐 qjs_ultra 业务层（bridge / JNI wrapper）与 ext 模块依赖、
 * 但 turbo（quickjs-ng 0.18 基线）未提供的少量公开 API：
 *   - JS_ParseJSON2 / JS_PARSE_JSON_EXT（JSON5 扩展解析，走 libpdjson5）
 *   - js_module_set_import_meta（5 参数签名）
 *   - JS_DumpObjects（退化为内存用量输出）
 */
#include <qjs_turbo_compat.h>

#include <stdatomic.h>
#include <string.h>

/* ========================================================================
 * SharedArrayBuffer class id 探测（进程内内置类 ID 常量，懒初始化）
 * ======================================================================== */
static atomic_int g_shared_ab_class_id = 0;

int qjs_is_shared_array_buffer(JSContext *ctx, JSValueConst v)
{
    if (JS_VALUE_GET_TAG(v) != JS_TAG_OBJECT)
        return 0;
    int cid = atomic_load_explicit(&g_shared_ab_class_id, memory_order_relaxed);
    if (cid == 0) {
        JSValue tmp = JS_NewArrayBuffer(ctx, NULL, 0, 0, NULL, NULL, true);
        if (JS_IsException(tmp)) {
            JSValue exc = JS_GetException(ctx);
            JS_FreeValue(ctx, exc);
            return 0;
        }
        cid = (int) JS_GetClassID(tmp);
        JS_FreeValue(ctx, tmp);
        atomic_store_explicit(&g_shared_ab_class_id, cid, memory_order_relaxed);
    }
    return (int) JS_GetClassID(v) == cid;
}

/* ========================================================================
 * JS_ParseJSON2：普通 JSON 走 turbo 原生实现，扩展模式走 JSON5 解析器
 * ======================================================================== */
JSValue JS_ParseJSON2(JSContext *ctx, const char *buf, size_t buf_len,
                      const char *filename, int flags)
{
    if (flags & JS_PARSE_JSON_EXT)
        return qjs_json5_parse_text(ctx, buf, buf_len);
    return JS_ParseJSON(ctx, buf, buf_len, filename);
}

/* ========================================================================
 * js_module_set_import_meta：5 参数兼容版
 *
 * turbo 的模块名在编译源码（filename）或读写字节码时已写入 JSModuleDef，
 * 因此这里的 name 参数仅作为兼容保留（与 Bellard 版签名一致）。
 * ======================================================================== */
int js_module_set_import_meta(JSContext *ctx, JSValueConst func_val,
                              JS_BOOL use_realpath, JS_BOOL is_main,
                              const char *name)
{
    JSModuleDef *m;
    JSValue meta_obj, url_val;
    JSAtom module_name_atom;
    const char *module_name;
    char *url = NULL;
    size_t name_len, url_len;
    int ret = -1;

    (void) use_realpath;
    (void) name;

    if (JS_VALUE_GET_TAG(func_val) != JS_TAG_MODULE) {
        JS_ThrowInternalError(ctx, "js_module_set_import_meta: not a module");
        return -1;
    }
    m = (JSModuleDef *) JS_VALUE_GET_PTR(func_val);

    module_name_atom = JS_GetModuleName(ctx, m);
    module_name = JS_AtomToCString(ctx, module_name_atom);
    JS_FreeAtom(ctx, module_name_atom);
    if (!module_name)
        return -1;
    /* 旧实现固定 4096 栈缓冲 snprintf：超长模块名被截断导致
     * import.meta.url 错误。改为按实际长度堆分配。 */
    name_len = strlen(module_name);
    url_len = name_len + (strchr(module_name, ':') ? 0 : 7);
    url = (char *)js_malloc(ctx, url_len + 1);
    if (!url) {
        JS_FreeCString(ctx, module_name);
        JS_ThrowOutOfMemory(ctx);
        return -1;
    }
    if (strchr(module_name, ':')) {
        memcpy(url, module_name, name_len);
    } else {
        memcpy(url, "file://", 7);
        memcpy(url + 7, module_name, name_len);
    }
    url[url_len] = '\0';
    JS_FreeCString(ctx, module_name);

    meta_obj = JS_GetImportMeta(ctx, m);
    if (JS_IsException(meta_obj)) {
        js_free(ctx, url);
        return -1;
    }
    url_val = JS_NewStringLen(ctx, url, url_len);
    js_free(ctx, url);
    if (JS_IsException(url_val)) {
        JS_FreeValue(ctx, meta_obj);
        return -1;
    }
    if (JS_DefinePropertyValueStr(ctx, meta_obj, "url", url_val,
                                  JS_PROP_C_W_E) < 0) {
        goto done;
    }
    if (JS_DefinePropertyValueStr(ctx, meta_obj, "main",
                                  JS_NewBool(ctx, is_main),
                                  JS_PROP_C_W_E) < 0) {
        goto done;
    }
    ret = 0;
done:
    JS_FreeValue(ctx, meta_obj);
    return ret;
}

/* ========================================================================
 * JS_DumpObjects：turbo 未暴露对象列表转储，退化为内存统计输出
 * ======================================================================== */
void JS_DumpObjects(JSRuntime *rt)
{
    JSMemoryUsage stats;
    if (!rt)
        return;
    JS_ComputeMemoryUsage(rt, &stats);
    JS_DumpMemoryUsage(stdout, &stats, rt);
}
