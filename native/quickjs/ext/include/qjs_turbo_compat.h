/*
 * qjs_turbo_compat.h — QuickJS-Turbo 与 qjs_ultra 业务层/扩展模块的 API 兼容层
 *
 * qjs_ultra 的 ext 模块与 bridge/JNI 业务代码原先按 Bellard QuickJS master
 * 的扩展 API 编写，迁到 QuickJS-Turbo（quickjs-ng 0.18 基线）后存在少量
 * 公开 API 差异。本头文件集中补齐这些差异，避免业务代码散落条件编译。
 */
#ifndef QJS_TURBO_COMPAT_H
#define QJS_TURBO_COMPAT_H

#include "quickjs.h"
#include "quickjs-turbo.h"
#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>
#include <stdio.h>
#include <string.h>

#ifndef JS_BOOL
#define JS_BOOL bool
#endif

#ifndef TRUE
#define TRUE 1
#endif
#ifndef FALSE
#define FALSE 0
#endif

/* Bellard QuickJS 的 JSON 扩展解析标志（允许注释/裸键/单引号等 JSON5 语法） */
#ifndef JS_PARSE_JSON_EXT
#define JS_PARSE_JSON_EXT (1 << 0)
#endif

#ifdef __cplusplus
extern "C" {
#endif

/* 引擎级扩展模块统一安装/销毁（由宿主在 JS_NewContext 后调用） */
int qjs_ext_install_all(JSContext *ctx);
void qjs_ext_free(JSRuntime *rt);

/* JSON5 扩展解析：兼容 Bellard JS_ParseJSON2 */
JSValue JS_ParseJSON2(JSContext *ctx, const char *buf, size_t buf_len,
                      const char *filename, int flags);

/* JSON5 解析实现（qjs_json5.c，始终参与编译） */
JSValue qjs_json5_parse_text(JSContext *ctx, const char *buf, size_t len);

/* import.meta 填充：5 参数兼容签名（turbo 模块名随源码/字节码自动保留） */
int js_module_set_import_meta(JSContext *ctx, JSValueConst func_val,
                              JS_BOOL use_realpath, JS_BOOL is_main,
                              const char *name);

/* 调试对象转储兼容（turbo 无 JS_DumpObjects，退化为内存用量输出） */
void JS_DumpObjects(JSRuntime *rt);

#ifdef __cplusplus
}
#endif

/* turbo 无 JS_IsTypedArray：用公开 API JS_GetTypedArrayType 兼容 */
static inline JS_BOOL JS_IsTypedArray(JSValueConst v)
{
    return JS_GetTypedArrayType(v) >= 0;
}

/* Bellard cutils.h 的 has_suffix（turbo 改名为 js__has_suffix 且不在 C++ 侧暴露） */
static inline int has_suffix(const char *str, const char *suffix)
{
    size_t str_len = strlen(str);
    size_t suffix_len = strlen(suffix);
    return str_len >= suffix_len &&
           !memcmp(str + str_len - suffix_len, suffix, suffix_len);
}

/* ------------------------------------------------------------------------
 * QuickJS-Turbo 引擎深度绑定辅助
 * ------------------------------------------------------------------------ */

/* 直接读取数组/array-like 的 length（turbo 内置数组快路径，避免
 * JS_GetPropertyStr("length") 的 atom 查找与属性查询开销）。 */
static inline int qjs_get_length_u32(JSContext *ctx, JSValueConst v,
                                     uint32_t *out)
{
    int64_t len = 0;
    if (JS_GetLength(ctx, v, &len) < 0)
        return -1;
    if (len < 0 || len > (int64_t) UINT32_MAX) {
        JS_ThrowRangeError(ctx, "length out of range");
        return -1;
    }
    *out = (uint32_t) len;
    return 0;
}

/* 直接读取 Date 内部 [[DateValue]] 槽（turbo QJS_GetDateValue）：
 * 不触碰用户可覆写的 Date.prototype.getTime，也不做属性查找。 */
static inline int qjs_get_date_ms_fast(JSContext *ctx, JSValueConst v,
                                       double *out)
{
    if (!JS_IsDate(v))
        return -1;
    return QJS_GetDateValue(ctx, v, out);
}

/* QBC v2 lazy bytecode 写入：函数/脚本/模块按需物化，冷启动更快、常驻堆更小；
 * 非字节码对象或带 import attributes 的模块由 turbo 自动回退标准 wire 格式。 */
static inline uint8_t *qjs_turbo_write_bytecode(JSContext *ctx, size_t *psize,
                                                JSValueConst obj, int flags)
{
    return QJS_WriteLazyBytecode(ctx, psize, obj, flags);
}

/* SharedArrayBuffer class 探测（turbo 未公开 JS_IsSharedArrayBuffer；
 * 懒初始化一次 class id，避免在普通对象上调用 JS_GetArrayBuffer 抛异常）。 */
#ifdef __cplusplus
extern "C" {
#endif
int qjs_is_shared_array_buffer(JSContext *ctx, JSValueConst v);
#ifdef __cplusplus
}
#endif

/* turbo 的 JS_GetTypedArrayBuffer 不接受 DataView；用公开属性访问兼容 */
static inline JSValue JS_GetDataViewBuffer(JSContext *ctx, JSValueConst obj,
                                           size_t *pbyte_offset,
                                           size_t *pbyte_length,
                                           size_t *pbytes_per_element)
{
    JSValue buf = JS_GetPropertyStr(ctx, obj, "buffer");
    if (JS_IsException(buf))
        return buf;

    if (pbyte_offset) {
        JSValue v = JS_GetPropertyStr(ctx, obj, "byteOffset");
        int64_t n = 0;
        if (JS_IsException(v) || JS_ToInt64(ctx, &n, v) < 0) {
            JS_FreeValue(ctx, v);
            JS_FreeValue(ctx, buf);
            return JS_EXCEPTION;
        }
        JS_FreeValue(ctx, v);
        *pbyte_offset = (size_t) n;
    }
    if (pbyte_length) {
        JSValue v = JS_GetPropertyStr(ctx, obj, "byteLength");
        int64_t n = 0;
        if (JS_IsException(v) || JS_ToInt64(ctx, &n, v) < 0) {
            JS_FreeValue(ctx, v);
            JS_FreeValue(ctx, buf);
            return JS_EXCEPTION;
        }
        JS_FreeValue(ctx, v);
        *pbyte_length = (size_t) n;
    }
    if (pbytes_per_element)
        *pbytes_per_element = 1;
    return buf;
}

#endif /* QJS_TURBO_COMPAT_H */
