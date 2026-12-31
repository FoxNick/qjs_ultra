#include "qjs_native.h"
#include <string.h>
#include <stdlib.h>
#include <wasm3.h>
#include <m3_api_libc.h>
#include <m3_env.h>
#include <m3_compile.h>

/* --- Reference value pool (externref / funcref) ---
 *
 * wasm3 把 funcref/externref 表示为不透明的 64 位 m3ref_t。为了在 JS ↔ Wasm
 * 之间双向直通且不让 JS 值被 GC 回收成悬空引用，按 JSContext 维护一个 GC
 * 根池：externref 句柄映射到 Dup 持有的 JSValue（JS 值存放在 wasm 侧表/
 * 全局中，必须由池保活）。funcref 条目则只做 fn→owner 的**弱记录**：
 * fn_owners 存裸 JSValue 不持引用——原实现 Dup owner 会把每个 Instance
 * 永久钉死在全局池上（实例永不回收，业务侧表现为内存单调增长）；改为
 * 实例 finalizer 主动清条目 + 新实例注册时刷新（地址复用自愈），见
 * qjs_wasm_ref_pool_prune_module。池对象作为全局对象的隐藏不可枚举属性
 * 挂载，由 QuickJS GC mark/finalizer 统一管理。 */
typedef struct {
    m3ref_t next_handle;       /* 从 1 递增；0 保留为 nullref */
    m3ref_t *ext_handles;
    JSValue *ext_values;
    uint32_t ext_len, ext_cap;
    IM3Function *fn_funcs;
    IM3Module *fn_modules;     /* fn 所属模块（function->module 编译前为 NULL，不能依赖） */
    JSValue *fn_owners;        /* 裸 JSValue，弱记录，不持引用 */
    uint32_t fn_len, fn_cap;
} qjs_wasm_ref_pool_t;

/* fn 池按 runtime 定位（finalizer 无 ctx）：每 runtime 一个池，固定槽位 */
#define QJS_WASM_REF_POOL_SLOTS 4
static struct {
    JSRuntime *rt;
    qjs_wasm_ref_pool_t *pool;
} qjs_wasm_ref_pool_registry[QJS_WASM_REF_POOL_SLOTS];

static void qjs_wasm_ref_pool_registry_set(JSRuntime *rt, qjs_wasm_ref_pool_t *p)
{
    for (int i = 0; i < QJS_WASM_REF_POOL_SLOTS; i++) {
        if (!qjs_wasm_ref_pool_registry[i].pool) {
            qjs_wasm_ref_pool_registry[i].rt = rt;
            qjs_wasm_ref_pool_registry[i].pool = p;
            return;
        }
    }
}

static void qjs_wasm_ref_pool_registry_clear(JSRuntime *rt, qjs_wasm_ref_pool_t *p)
{
    for (int i = 0; i < QJS_WASM_REF_POOL_SLOTS; i++) {
        if (qjs_wasm_ref_pool_registry[i].pool == p &&
            qjs_wasm_ref_pool_registry[i].rt == rt) {
            qjs_wasm_ref_pool_registry[i].rt = NULL;
            qjs_wasm_ref_pool_registry[i].pool = NULL;
        }
    }
}

static qjs_wasm_ref_pool_t *qjs_wasm_ref_pool_registry_get(JSRuntime *rt)
{
    for (int i = 0; i < QJS_WASM_REF_POOL_SLOTS; i++) {
        if (qjs_wasm_ref_pool_registry[i].pool &&
            qjs_wasm_ref_pool_registry[i].rt == rt)
            return qjs_wasm_ref_pool_registry[i].pool;
    }
    return NULL;
}

/* 引擎级 wasm3 环境（按 runtime 映射持有，qjs_ext_install_all 创建、
 * runtime finalizer 销毁）。含懒创建兜底：正常路径下安装时即已创建。 */
static IM3Environment qjs_wasm_env(JSContext *ctx)
{
    JSRuntime *rt = JS_GetRuntime(ctx);
    IM3Environment env = (IM3Environment) qjs_ext_get_data(rt);
    if (!env) {
        env = m3_NewEnvironment();
        qjs_ext_set_data(rt, env);
    }
    return env;
}

static qjs_wasm_ref_pool_t *qjs_wasm_ref_pool_get(JSContext *ctx);
static int qjs_wasm_funcref_register(JSContext *ctx, IM3Function fn,
                                     IM3Module module, JSValueConst owner);

#define JSRT_Debug(...) ((void) 0)

/* qjs_native.h 已定义同名宏（语义相同）；此处使用参考实现的 getter 命名 */
#undef qjs_def_func
#undef qjs_def_get

/* --- Constants --- */
#define QJS_WASM_MAX_ARGS 1024
#define QJS_WASM_MAX_RETS 1024
#define QJS_WASM_DEFAULT_STACK_SIZE (512 * 1024)

/* --- Shared runtime ownership ---
 *
 * An instance that imports a Memory reuses the runtime that owns that memory
 * (wasm3 records the executing stack bound in the memory header), so several
 * instances can share one M3Runtime. Ownership is therefore reference counted:
 * the Memory object holds one reference and every importing instance holds
 * another, and the runtime is torn down when the last one goes away. Freeing it
 * per instance is what made two instances sharing a memory crash. */
typedef struct {
    IM3Runtime runtime;
    int refs;
} qjs_wasm3_runtime_ref_t;

static qjs_wasm3_runtime_ref_t *qjs_wasm3_runtime_ref_new(IM3Environment env)
{
    qjs_wasm3_runtime_ref_t *ref = (qjs_wasm3_runtime_ref_t *)calloc(1, sizeof(*ref));
    if (!ref) {
        return NULL;
    }
    ref->runtime = m3_NewRuntime(env, QJS_WASM_DEFAULT_STACK_SIZE, NULL);
    if (!ref->runtime) {
        free(ref);
        return NULL;
    }
    ref->runtime->memoryLimit = 0;
    ref->refs = 1;
    return ref;
}

static qjs_wasm3_runtime_ref_t *qjs_wasm3_runtime_ref_retain(qjs_wasm3_runtime_ref_t *ref)
{
    if (ref) {
        ref->refs++;
    }
    return ref;
}

static void qjs_wasm3_runtime_ref_release(qjs_wasm3_runtime_ref_t *ref)
{
    if (!ref) {
        return;
    }
    if (--ref->refs > 0) {
        return;
    }
    m3_FreeRuntime(ref->runtime);
    free(ref);
}

static const char *qjs_wasm_type_name(M3ValueType type)
{
    switch (type) {
        case c_m3Type_i64: return "i64";
        case c_m3Type_f32: return "f32";
        case c_m3Type_f64: return "f64";
        case c_m3Type_funcref: return "funcref";
        case c_m3Type_externref: return "externref";
        case c_m3Type_v128: return "v128";
        default: return "i32";
    }
}

/* --- Helper macros --- */
#ifndef countof
#define countof(arr) (sizeof(arr) / sizeof((arr)[0]))
#endif

#define qjs_def_func(proto, name, fn, argc) \
  JS_SetPropertyStr(ctx, proto, name, JS_NewCFunction(ctx, fn, name, argc))

#define qjs_def_get(proto, name, fn) \
  do { \
    JSAtom atom = JS_NewAtom(ctx, name); \
    JS_DefinePropertyGetSet(ctx, proto, atom, \
      JS_NewCFunction(ctx, fn, "get " name, 0), JS_UNDEFINED, \
      JS_PROP_WRITABLE | JS_PROP_CONFIGURABLE); \
    JS_FreeAtom(ctx, atom); \
  } while(0)

static M3Result qjs_wasm_js_error = "JS error was thrown";

/* --- Class IDs（qjs_ultra 固定静态 ID，避开 turbo 内置类） --- */
static const JSClassID js_wasm_memory_class_id = QJS_CORE_CLASS_ID_WASM_MEMORY;
static const JSClassID js_wasm_table_class_id = QJS_CORE_CLASS_ID_WASM_TABLE;
static const JSClassID js_wasm_func_class_id = QJS_CORE_CLASS_ID_WASM_FUNC;
static const JSClassID js_wasm_module_class_id = QJS_CORE_CLASS_ID_WASM_MODULE;
static const JSClassID js_wasm_global_class_id = QJS_CORE_CLASS_ID_WASM_GLOBAL;
static const JSClassID js_wasm_instance_class_id = QJS_CORE_CLASS_ID_WASM_INSTANCE;

/* --- Type conversion helpers --- */

static int qjs_wasm_externref_intern(JSContext *ctx, JSValueConst val, m3ref_t *out);
static JSValue qjs_wasm_externref_lookup(JSContext *ctx, m3ref_t ref);
static int qjs_wasm_funcref_intern(JSContext *ctx, JSValueConst val, m3ref_t *out);
static JSValue qjs_wasm_funcref_lookup(JSContext *ctx, m3ref_t ref);
/* 实例结构定义在后面：前向声明，从导出函数包装的 instance 引用取模块 */
static IM3Module qjs_wasm_instance_module_from(JSContext *ctx, JSValueConst inst_val);

static int nx__wasm_towebassemblyvalue(JSContext *ctx, JSValueConst val, M3ValueType type, void *stack)
{
    int r = 0;
    switch (type) {
        case c_m3Type_i32: {
            r = JS_ToInt32(ctx, (int32_t *)stack, val);
            break;
        };
        case c_m3Type_i64: {
            /* The JS API maps i64 to BigInt and nothing else: a Number must be
             * rejected rather than silently truncated. */
            if (!JS_IsBigInt(val)) {
                JS_ThrowTypeError(ctx, "i64 value must be a BigInt");
                return -1;
            }
            r = JS_ToBigInt64(ctx, (int64_t *)stack, val);
            break;
        };
        case c_m3Type_f32: {
            double d;
            r = JS_ToFloat64(ctx, &d, val);
            if (r == 0) {
                *(float *)stack = (float)d;
            }
            break;
        };
        case c_m3Type_f64: {
            r = JS_ToFloat64(ctx, (double *)stack, val);
            break;
        };
        case c_m3Type_funcref: {
            m3ref_t ref = 0;
            if (qjs_wasm_funcref_intern(ctx, val, &ref)) return -1;
            *(m3ref_t *)stack = ref;
            break;
        };
        case c_m3Type_externref: {
            m3ref_t ref = 0;
            if (qjs_wasm_externref_intern(ctx, val, &ref)) return -1;
            *(m3ref_t *)stack = ref;
            break;
        };
        case c_m3Type_v128: {
            qjs_str_t view;
            if (JS_IsException(qjs_typed_array_data(ctx, val, &view))) return -1;
            if (view.length < 16) {
                JS_ThrowTypeError(ctx, "v128 value requires 16 bytes");
                return -1;
            }
            memcpy(stack, view.start, 16);
            break;
        };
        case c_m3Type_none:
        case c_m3Type_unknown: {
            break;
        }
    }
    return r;
}

static JSValue nx__wasm_tojsvalue(JSContext *ctx, M3ValueType type, const void *stack)
{
    switch (type) {
        case c_m3Type_i32: {
            int32_t val = *(int32_t *)stack;
            return JS_NewInt32(ctx, val);
        }
        case c_m3Type_i64:
            /* Always a BigInt, including values that happen to fit in an i32:
             * narrowing them to Number loses the type the module declared. */
            return JS_NewBigInt64(ctx, *(int64_t *)stack);
        case c_m3Type_f32: {
            float val = *(float *)stack;
            return JS_NewFloat64(ctx, (double)val);
        }
        case c_m3Type_f64: {
            double val = *(double *)stack;
            return JS_NewFloat64(ctx, val);
        }
        case c_m3Type_funcref:
            return qjs_wasm_funcref_lookup(ctx, *(const m3ref_t *)stack);
        case c_m3Type_externref:
            return qjs_wasm_externref_lookup(ctx, *(const m3ref_t *)stack);
        case c_m3Type_v128: {
            /* 项目扩展：v128 用 16 字节 Uint8Array 无损表示，与 JS API
             * 数值类型不冲突，且保留完整 128 位数据直通。 */
            return JS_NewUint8ArrayCopy(ctx, (const uint8_t *)stack, 16);
        }
        default:
            return JS_UNDEFINED;
    }
}

JSValue nx_throw_wasm_error(JSContext *ctx, const char *name, M3Result r)
{
    JSValue obj = JS_NewError(ctx);
    JS_DefinePropertyValueStr(ctx, obj, "message", JS_NewString(ctx, r), JS_PROP_WRITABLE | JS_PROP_CONFIGURABLE);
    JS_DefinePropertyValueStr(ctx, obj, "wasmError", JS_NewString(ctx, name), JS_PROP_WRITABLE | JS_PROP_CONFIGURABLE);
    if (JS_IsException(obj))
        obj = JS_NULL;
    return JS_Throw(ctx, obj);
}

static char qjs_wasm_type_to_char(M3ValueType type)
{
    switch (type) {
        case c_m3Type_none: return 'v';
        case c_m3Type_i32: return 'i';
        case c_m3Type_i64: return 'I';
        case c_m3Type_f32: return 'f';
        case c_m3Type_f64: return 'F';
        case c_m3Type_funcref: return 'r';
        case c_m3Type_externref: return 'e';
        case c_m3Type_v128: return 'V';
        default: return 0;
    }
}

static void qjs_wasm_create_signature(IM3Function func, char *sig, size_t sig_size)
{
    u32 argc = m3_GetArgCount(func);
    u32 retc = m3_GetRetCount(func);
    size_t pos = 0;
    for (u32 i = 0; i < retc && pos < sig_size - 1; ++i) {
        sig[pos++] = qjs_wasm_type_to_char(m3_GetRetType(func, i));
    }
    if (pos < sig_size - 1) {
        sig[pos++] = '(';
    }
    for (u32 i = 0; i < argc && pos < sig_size - 1; ++i) {
        sig[pos++] = qjs_wasm_type_to_char(m3_GetArgType(func, i));
    }
    if (pos < sig_size - 1) {
        sig[pos++] = ')';
    }
    sig[pos] = '\0';
}

/* --- Memory class --- */

typedef struct {
    IM3Memory mem;
    qjs_wasm3_runtime_ref_t *rt_ref;
    bool needs_free;
    int is_shared;
    JSValue cached_buffer;
    size_t cached_buffer_len;
    void *cached_buffer_data;
} qjs_wasm_memory_t;

/* Detach the cached memory.buffer. wasm3 reallocates linear memory on growth,
 * so the ArrayBuffer handed out earlier may alias freed storage; detaching
 * makes stale views inert instead of dangling. */
static void qjs_wasm_memory_detach_cached(JSContext *ctx, qjs_wasm_memory_t *data)
{
    if (!JS_IsUndefined(data->cached_buffer)) {
        JS_DetachArrayBuffer(ctx, data->cached_buffer);
        JS_FreeValue(ctx, data->cached_buffer);
        data->cached_buffer = JS_UNDEFINED;
        data->cached_buffer_len = 0;
        data->cached_buffer_data = NULL;
    }
}

static void qjs_wasm_memory_sync_buffer(JSContext *ctx, qjs_wasm_memory_t *data)
{
    if (!data || !data->mem || !data->mem->mallocated || JS_IsUndefined(data->cached_buffer)) {
        return;
    }
    uint32_t size = 0;
    uint8_t *base = m3_GetMemory(data->mem, &size, 0);
    if ((void *)base != data->cached_buffer_data || (size_t)size != data->cached_buffer_len) {
        qjs_wasm_memory_detach_cached(ctx, data);
    }
}

static qjs_wasm_memory_t *qjs_wasm_memory_get(JSContext *ctx, JSValueConst obj)
{
    return JS_GetOpaque2(ctx, obj, js_wasm_memory_class_id);
}

static void finalizer_wasm_memory(JSRuntime *rt, JSValue val)
{
    qjs_wasm_memory_t *data = JS_GetOpaque(val, js_wasm_memory_class_id);
    if (data) {
        if (!JS_IsUndefined(data->cached_buffer)) {
            JS_FreeValueRT(rt, data->cached_buffer);
        }
        if (data->needs_free) {
            if (data->mem) {
                m3_FreeMemory(data->mem);
            }
        }
        qjs_wasm3_runtime_ref_release(data->rt_ref);
        js_free_rt(rt, data);
    }
}

static void gc_mark_wasm_memory(JSRuntime *rt, JSValueConst val, JS_MarkFunc *mark_func)
{
    qjs_wasm_memory_t *data = JS_GetOpaque(val, js_wasm_memory_class_id);
    if (data && !JS_IsUndefined(data->cached_buffer)) {
        JS_MarkValue(rt, data->cached_buffer, mark_func);
    }
}

static JSValue qjs_wasm_memory_new_(JSContext *ctx)
{
    qjs_wasm_memory_t *data = js_mallocz(ctx, sizeof(qjs_wasm_memory_t));
    if (!data) {
        JS_ThrowOutOfMemory(ctx);
        return JS_EXCEPTION;
    }
    data->cached_buffer = JS_UNDEFINED;
    data->cached_buffer_len = 0;
    data->cached_buffer_data = NULL;
    data->rt_ref = NULL;
    JSValue obj = JS_NewObjectClass(ctx, js_wasm_memory_class_id);
    if (JS_IsException(obj)) {
        js_free(ctx, data);
        return JS_EXCEPTION;
    }
    JS_SetOpaque(obj, data);
    return obj;
}

/* --- Table class --- */

typedef struct {
    IM3Table table;
    u32 *table_size;
    /* Snapshot of the size, used once the owning module (which table_size
     * points into) has been released. */
    u32 owned_size;
    bool needs_free;
    /* externref slots cannot live in wasm3's IM3Function array, so they are
     * kept in a parallel JSValue array sized like the wasm3 table. */
    bool is_externref;
    JSValue *values;
    uint32_t values_len;
    /* 实例对象引用：表可能比创建它的实例活得更久，而表里的函数指针
     * 指向实例的模块内存。持有实例引用防止模块被提前释放。 */
    JSValue *owners;
    uint32_t owners_len;
} qjs_wasm_table_t;

static bool qjs_wasm_table_ensure_values(JSContext *ctx, qjs_wasm_table_t *data,
                                         uint32_t n, JSValueConst fill)
{
    if (data->values_len >= n) {
        return true;
    }
    JSValue *nv = js_realloc(ctx, data->values, (size_t)n * sizeof(JSValue));
    if (!nv) {
        JS_ThrowOutOfMemory(ctx);
        return false;
    }
    data->values = nv;
    for (uint32_t i = data->values_len; i < n; i++) {
        data->values[i] = JS_DupValue(ctx, fill);
    }
    data->values_len = n;
    return true;
}

static void qjs_wasm_table_add_owner(JSContext *ctx, qjs_wasm_table_t *data,
                                     JSValueConst owner)
{
    for (uint32_t i = 0; i < data->owners_len; i++) {
        if (JS_VALUE_GET_PTR(data->owners[i]) == JS_VALUE_GET_PTR(owner)) {
            return;
        }
    }
    JSValue *no = js_realloc(ctx, data->owners,
                             (size_t)(data->owners_len + 1) * sizeof(JSValue));
    if (!no) {
        return;
    }
    data->owners = no;
    data->owners[data->owners_len++] = JS_DupValue(ctx, owner);
}

/* Repoint table_size before the module that owns tableInfo is freed, so
 * length/get/set/grow keep working on a table object that outlives its
 * instance. m3_FreeModule only detaches an exported or imported table
 * (mod = NULL) and leaves its M3Table and element array alive, so the table's
 * own info.curSize stays live and is what grow() updates. */
static void qjs_wasm_table_detach_size(qjs_wasm_table_t *data)
{
    if (!data) {
        return;
    }
    if (data->table) {
        data->owned_size = data->table->info.curSize;
        data->table_size = &data->table->info.curSize;
    } else if (data->table_size && data->table_size != &data->owned_size) {
        data->owned_size = *data->table_size;
        data->table_size = &data->owned_size;
    }
}

static void qjs_wasm_table_release_values(JSRuntime *rt, qjs_wasm_table_t *data)
{
    if (data->values) {
        for (uint32_t i = 0; i < data->values_len; i++) {
            JS_FreeValueRT(rt, data->values[i]);
        }
        js_free_rt(rt, data->values);
        data->values = NULL;
        data->values_len = 0;
    }
}

static qjs_wasm_table_t *qjs_wasm_table_get(JSContext *ctx, JSValueConst obj)
{
    return JS_GetOpaque2(ctx, obj, js_wasm_table_class_id);
}

static void finalizer_wasm_table(JSRuntime *rt, JSValue val)
{
    qjs_wasm_table_t *data = JS_GetOpaque(val, js_wasm_table_class_id);
    if (data) {
        qjs_wasm_table_release_values(rt, data);
        if (data->owners) {
            for (uint32_t i = 0; i < data->owners_len; i++) {
                JS_FreeValueRT(rt, data->owners[i]);
            }
            js_free_rt(rt, data->owners);
            data->owners = NULL;
            data->owners_len = 0;
        }
        if (data->needs_free && data->table) {
            m3_FreeTable(data->table);
        }
        /* 清空 opaque：循环引用回收时 instance finalizer 可能晚于本对象
         * 运行并访问 table opaque，必须区分「已释放」。 */
        JS_SetOpaque(val, NULL);
        js_free_rt(rt, data);
    }
}

static void gc_mark_wasm_table(JSRuntime *rt, JSValueConst val, JS_MarkFunc *mark_func)
{
    qjs_wasm_table_t *data = JS_GetOpaque(val, js_wasm_table_class_id);
    if (!data) return;
    if (data->values) {
        for (uint32_t i = 0; i < data->values_len; i++) {
            JS_MarkValue(rt, data->values[i], mark_func);
        }
    }
    if (data->owners) {
        for (uint32_t i = 0; i < data->owners_len; i++) {
            JS_MarkValue(rt, data->owners[i], mark_func);
        }
    }
}

static JSValue qjs_wasm_table_new_(JSContext *ctx)
{
    qjs_wasm_table_t *data = js_mallocz(ctx, sizeof(qjs_wasm_table_t));
    if (!data) {
        JS_ThrowOutOfMemory(ctx);
        return JS_EXCEPTION;
    }
    JSValue obj = JS_NewObjectClass(ctx, js_wasm_table_class_id);
    if (JS_IsException(obj)) {
        js_free(ctx, data);
        return JS_EXCEPTION;
    }
    JS_SetOpaque(obj, data);
    return obj;
}

static JSValue qjs_wasm_table_kind(JSContext *ctx, JSValueConst this_val, int argc, JSValueConst *argv)
{
    qjs_wasm_table_t *data = qjs_wasm_table_get(ctx, argv[0]);
    if (!data) return JS_EXCEPTION;
    return JS_NewInt32(ctx, data->is_externref ? 1 : 0);
}

/* --- Exported Function class --- */

typedef struct {
    IM3Function function;
    JSValue instance;
} qjs_wasm_exported_func_t;

static qjs_wasm_exported_func_t *qjs_wasm_exported_func_get(JSContext *ctx, JSValueConst obj)
{
    return JS_GetOpaque2(ctx, obj, js_wasm_func_class_id);
}

static void finalizer_wasm_exported_func(JSRuntime *rt, JSValue val)
{
    qjs_wasm_exported_func_t *data = JS_GetOpaque(val, js_wasm_func_class_id);
    if (data) {
        if (!JS_IsUndefined(data->instance)) {
            JS_FreeValueRT(rt, data->instance);
        }
        js_free_rt(rt, data);
    }
}

static void gc_mark_wasm_exported_func(JSRuntime *rt, JSValueConst val, JS_MarkFunc *mark_func)
{
    qjs_wasm_exported_func_t *data = JS_GetOpaque(val, js_wasm_func_class_id);
    if (data && !JS_IsUndefined(data->instance)) {
        JS_MarkValue(rt, data->instance, mark_func);
    }
}

static JSValue qjs_wasm_exported_func_new(JSContext *ctx, IM3Function func)
{
    qjs_wasm_exported_func_t *data = js_mallocz(ctx, sizeof(qjs_wasm_exported_func_t));
    if (!data) {
        JS_ThrowOutOfMemory(ctx);
        return JS_EXCEPTION;
    }
    data->function = func;
    data->instance = JS_UNDEFINED;
    JSValue obj = JS_NewObjectClass(ctx, js_wasm_func_class_id);
    if (JS_IsException(obj)) {
        js_free(ctx, data);
        return JS_EXCEPTION;
    }
    JS_SetOpaque(obj, data);
    return obj;
}


/* --- Reference pool implementation --- */

static JSClassID js_wasm_ref_pool_class_id;

static void finalizer_wasm_ref_pool(JSRuntime *rt, JSValue val)
{
    qjs_wasm_ref_pool_t *p = JS_GetOpaque(val, js_wasm_ref_pool_class_id);
    if (p) {
        for (uint32_t i = 0; i < p->ext_len; i++) {
            JS_FreeValueRT(rt, p->ext_values[i]);
        }
        js_free_rt(rt, p->ext_handles);
        js_free_rt(rt, p->ext_values);
        /* fn_owners 为弱记录（不持引用），只释放数组本身 */
        js_free_rt(rt, p->fn_funcs);
        js_free_rt(rt, p->fn_modules);
        js_free_rt(rt, p->fn_owners);
        js_free_rt(rt, p);
        JS_SetOpaque(val, NULL);
        qjs_wasm_ref_pool_registry_clear(rt, p);
    }
}

static void gc_mark_wasm_ref_pool(JSRuntime *rt, JSValueConst val, JS_MarkFunc *mark_func)
{
    qjs_wasm_ref_pool_t *p = JS_GetOpaque(val, js_wasm_ref_pool_class_id);
    if (!p) return;
    for (uint32_t i = 0; i < p->ext_len; i++) {
        JS_MarkValue(rt, p->ext_values[i], mark_func);
    }
    /* fn_owners 为弱记录，不 mark——实例的存活由其真实引用方
     * （导出函数包装/表 owner/绑定全局）保证。 */
}

static qjs_wasm_ref_pool_t *qjs_wasm_ref_pool_get(JSContext *ctx)
{
    JSValue global = JS_GetGlobalObject(ctx);
    JSValue obj = JS_GetPropertyStr(ctx, global, "\x01__qjs_wasm_refs");
    JS_FreeValue(ctx, global);
    if (JS_IsException(obj)) return NULL;
    if (!JS_IsUndefined(obj)) {
        qjs_wasm_ref_pool_t *p = JS_GetOpaque(obj, js_wasm_ref_pool_class_id);
        JS_FreeValue(ctx, obj);
        return p;
    }

    JSRuntime *rt = JS_GetRuntime(ctx);
    if (!js_wasm_ref_pool_class_id) {
        JS_NewClassID(rt, &js_wasm_ref_pool_class_id);
    }
    if (!JS_IsRegisteredClass(rt, js_wasm_ref_pool_class_id)) {
        static JSClassExoticMethods no_exotics; /* 零初始化 = 无 exotic 钩子 */
        JSClassDef cls = { "WasmRefPool", finalizer_wasm_ref_pool,
                           gc_mark_wasm_ref_pool, NULL, &no_exotics };
        if (JS_NewClass(rt, js_wasm_ref_pool_class_id, &cls)) {
            JS_FreeValue(ctx, obj);
            return NULL;
        }
    }

    qjs_wasm_ref_pool_t *p = js_mallocz(ctx, sizeof(*p));
    if (!p) { JS_ThrowOutOfMemory(ctx); JS_FreeValue(ctx, obj); return NULL; }
    p->next_handle = 1;
    qjs_wasm_ref_pool_registry_set(JS_GetRuntime(ctx), p);

    obj = JS_NewObjectClass(ctx, js_wasm_ref_pool_class_id);
    if (JS_IsException(obj)) { js_free(ctx, p); return NULL; }
    JS_SetOpaque(obj, p);

    /* 挂到全局对象的隐藏不可枚举属性上：根池存活整个 context 生命周期，
     * 所有 externref/funcref 的 JSValue 由 GC mark 保护、runtime 析构统一释放。 */
    global = JS_GetGlobalObject(ctx);
    int ret = JS_DefinePropertyValueStr(ctx, global, "\x01__qjs_wasm_refs",
                                        JS_DupValue(ctx, obj), JS_PROP_CONFIGURABLE);
    JS_FreeValue(ctx, global);
    if (ret < 0) {
        JS_FreeValue(ctx, obj); /* 同时触发 pool finalizer */
        return NULL;
    }
    JS_FreeValue(ctx, obj);
    return p;
}

static int qjs_wasm_externref_intern(JSContext *ctx, JSValueConst val, m3ref_t *out)
{
    if (JS_IsNull(val) || JS_IsUndefined(val)) {
        *out = 0;
        return 0;
    }
    qjs_wasm_ref_pool_t *p = qjs_wasm_ref_pool_get(ctx);
    if (!p) return -1;

    /* 对象按身份去重，原始值按严格相等去重，避免重复调用无限膨胀根池。 */
    for (uint32_t i = 0; i < p->ext_len; i++) {
        JSValueConst cur = p->ext_values[i];
        if (JS_VALUE_GET_TAG(val) == JS_TAG_OBJECT &&
            JS_VALUE_GET_TAG(cur) == JS_TAG_OBJECT) {
            if (JS_VALUE_GET_PTR(val) == JS_VALUE_GET_PTR(cur)) {
                *out = p->ext_handles[i];
                return 0;
            }
        } else if (JS_IsStrictEqual(ctx, val, cur)) {
            *out = p->ext_handles[i];
            return 0;
        }
    }

    if (p->ext_len == p->ext_cap) {
        uint32_t ncap = p->ext_cap ? p->ext_cap * 2 : 16;
        m3ref_t *nh = js_realloc(ctx, p->ext_handles, (size_t)ncap * sizeof(m3ref_t));
        if (!nh) { JS_ThrowOutOfMemory(ctx); return -1; }
        p->ext_handles = nh;
        JSValue *nv = js_realloc(ctx, p->ext_values, (size_t)ncap * sizeof(JSValue));
        if (!nv) { JS_ThrowOutOfMemory(ctx); return -1; }
        p->ext_values = nv;
        p->ext_cap = ncap;
    }

    m3ref_t h = p->next_handle++;
    if (h == 0 || (uintptr_t)h != h) {
        p->next_handle = 1;
        h = p->next_handle++;
    }
    p->ext_handles[p->ext_len] = h;
    p->ext_values[p->ext_len] = JS_DupValue(ctx, val);
    p->ext_len++;
    *out = h;
    return 0;
}

static JSValue qjs_wasm_externref_lookup(JSContext *ctx, m3ref_t ref)
{
    if (ref == 0) return JS_NULL;
    qjs_wasm_ref_pool_t *p = qjs_wasm_ref_pool_get(ctx);
    if (!p) return JS_EXCEPTION;
    for (uint32_t i = 0; i < p->ext_len; i++) {
        if (p->ext_handles[i] == ref) {
            return JS_DupValue(ctx, p->ext_values[i]);
        }
    }
    /* 未知句柄（例如 wasm 侧伪造的引用）安全降级为 nullref。 */
    return JS_NULL;
}

static int qjs_wasm_funcref_register(JSContext *ctx, IM3Function fn,
                                     IM3Module module, JSValueConst owner)
{
    if (!fn) return 0;
    qjs_wasm_ref_pool_t *p = qjs_wasm_ref_pool_get(ctx);
    if (!p) return -1;
    /* fn 指针在实例释放后可被新实例的模块复用（同地址）：命中已有条目
     * 时必须刷新 module/owner，避免沿用已死实例的裸 JSValue 记录。 */
    for (uint32_t i = 0; i < p->fn_len; i++) {
        if (p->fn_funcs[i] == fn) {
            p->fn_modules[i] = module;
            p->fn_owners[i] = owner;
            return 0;
        }
    }
    if (p->fn_len == p->fn_cap) {
        uint32_t ncap = p->fn_cap ? p->fn_cap * 2 : 16;
        IM3Function *nf = js_realloc(ctx, p->fn_funcs, (size_t)ncap * sizeof(IM3Function));
        if (!nf) { JS_ThrowOutOfMemory(ctx); return -1; }
        p->fn_funcs = nf;
        IM3Module *nm = js_realloc(ctx, p->fn_modules, (size_t)ncap * sizeof(IM3Module));
        if (!nm) { JS_ThrowOutOfMemory(ctx); return -1; }
        p->fn_modules = nm;
        JSValue *no = js_realloc(ctx, p->fn_owners, (size_t)ncap * sizeof(JSValue));
        if (!no) { JS_ThrowOutOfMemory(ctx); return -1; }
        p->fn_owners = no;
        p->fn_cap = ncap;
    }
    p->fn_funcs[p->fn_len] = fn;
    p->fn_modules[p->fn_len] = module;
    p->fn_owners[p->fn_len] = owner;  /* 裸记录，不持引用 */
    p->fn_len++;
    return 0;
}

/* 实例 finalizer 调用：清除属于该模块的 fn 记录（裸 owner 不持引用，
 * 实例被回收时若不清除，地址复用会让后续查找拿到无效记录）。
 * 必须在 m3_FreeModule 之前调用。 */
static void qjs_wasm_ref_pool_prune_module(JSRuntime *rt, IM3Module module)
{
    if (!module) return;
    qjs_wasm_ref_pool_t *p = qjs_wasm_ref_pool_registry_get(rt);
    if (!p) return;
    uint32_t w = 0;
    for (uint32_t i = 0; i < p->fn_len; i++) {
        if (p->fn_modules[i] == module) continue;  /* 丢弃 */
        p->fn_funcs[w] = p->fn_funcs[i];
        p->fn_modules[w] = p->fn_modules[i];
        p->fn_owners[w] = p->fn_owners[i];
        w++;
    }
    p->fn_len = w;
}

static int qjs_wasm_funcref_intern(JSContext *ctx, JSValueConst val, m3ref_t *out)
{
    if (JS_IsNull(val) || JS_IsUndefined(val)) {
        *out = 0;
        return 0;
    }
    qjs_wasm_exported_func_t *ef = qjs_wasm_exported_func_get(ctx, val);
    if (!ef) return -1; /* JS_GetOpaque2 已挂 TypeError */
    if (!JS_IsUndefined(ef->instance)) {
        IM3Module module = qjs_wasm_instance_module_from(ctx, ef->instance);
        if (qjs_wasm_funcref_register(ctx, ef->function, module, ef->instance))
            return -1;
    }
    *out = (m3ref_t)(uintptr_t)ef->function;
    return 0;
}

static JSValue qjs_wasm_funcref_lookup(JSContext *ctx, m3ref_t ref)
{
    if (ref == 0) return JS_NULL;
    qjs_wasm_ref_pool_t *p = qjs_wasm_ref_pool_get(ctx);
    if (!p) return JS_EXCEPTION;
    IM3Function fn = (IM3Function)(uintptr_t)ref;
    JSValue owner = JS_UNDEFINED;
    bool found = false;
    for (uint32_t i = 0; i < p->fn_len; i++) {
        if (p->fn_funcs[i] == fn) {
            owner = p->fn_owners[i];
            found = true;
            break;
        }
    }
    if (!found || JS_IsUndefined(owner)) return JS_NULL;
    JSValue obj = qjs_wasm_exported_func_new(ctx, fn);
    if (!JS_IsException(obj)) {
        qjs_wasm_exported_func_t *ef = JS_GetOpaque(obj, js_wasm_func_class_id);
        if (ef) ef->instance = JS_DupValue(ctx, owner);
    }
    return obj;
}

/* --- Module class --- */

typedef struct {
    IM3Module module;
    uint8_t *data;
    size_t size;
    JSValue js_buffer;
} qjs_wasm_module_t;

static qjs_wasm_module_t *qjs_wasm_module_get(JSContext *ctx, JSValueConst obj)
{
    return JS_GetOpaque2(ctx, obj, js_wasm_module_class_id);
}

static void finalizer_wasm_module(JSRuntime *rt, JSValue val)
{
    qjs_wasm_module_t *m = JS_GetOpaque(val, js_wasm_module_class_id);
    if (m) {
        if (m->module) m3_FreeModule(m->module);
        /* Free the owned WASM data copy (allocated in qjs_wasm_new_module to
         * keep wasm3's internal pointers stable). Must be freed AFTER
         * m3_FreeModule, since the module's internal pointers reference it. */
        if (m->data) {
            js_free_rt(rt, (void*)m->data);
            m->data = NULL;
        }
        if (!JS_IsUndefined(m->js_buffer)) {
            JS_FreeValueRT(rt, m->js_buffer);
        }
        js_free_rt(rt, m);
    }
}

static void gc_mark_wasm_module(JSRuntime *rt, JSValueConst val, JS_MarkFunc *mark_func)
{
    qjs_wasm_module_t *m = JS_GetOpaque(val, js_wasm_module_class_id);
    if (m && !JS_IsUndefined(m->js_buffer)) {
        JS_MarkValue(rt, m->js_buffer, mark_func);
    }
}

/* --- Global class --- */

typedef struct {
    IM3Global global;
    /* An imported global is shared between JS and every importing instance, so
     * the JS-visible value is canonical and pushed into / pulled from the
     * module's own M3Global around each wasm call. */
    bool imported;
    bool has_canonical;
    bool is_mutable;
    bool is_mutable_set;
    M3TaggedValue canonical;
    /* Every module global bound to this JS Global. One JS Global can be
     * imported by several instances, and each has its own M3Global; a single
     * pointer would let the last instantiation win and make writes invisible
     * to the earlier instances. */
    IM3Global *bindings;
    size_t num_bindings;
    size_t bindings_capacity;
} qjs_wasm_global_t;

static void qjs_wasm_global_bind(qjs_wasm_global_t *g, IM3Global module_global)
{
    if (!g || !module_global) {
        return;
    }
    for (size_t i = 0; i < g->num_bindings; i++) {
        if (g->bindings[i] == module_global) {
            return;
        }
    }
    if (g->num_bindings == g->bindings_capacity) {
        size_t cap = g->bindings_capacity ? g->bindings_capacity * 2 : 2;
        IM3Global *nb = (IM3Global *)realloc(g->bindings, cap * sizeof(IM3Global));
        if (!nb) {
            return;
        }
        g->bindings = nb;
        g->bindings_capacity = cap;
    }
    g->bindings[g->num_bindings++] = module_global;
}

static void qjs_wasm_global_unbind_all(qjs_wasm_global_t *g)
{
    if (g) {
        free(g->bindings);
        g->bindings = NULL;
        g->num_bindings = 0;
        g->bindings_capacity = 0;
    }
}

/* Drop one module global from the binding list when its module goes away. */
static void qjs_wasm_global_unbind(qjs_wasm_global_t *g, IM3Global module_global)
{
    if (!g || !g->bindings) {
        return;
    }
    for (size_t i = 0; i < g->num_bindings; i++) {
        if (g->bindings[i] == module_global) {
            g->bindings[i] = g->bindings[--g->num_bindings];
            return;
        }
    }
}

static qjs_wasm_global_t *qjs_wasm_global_get(JSContext *ctx, JSValueConst obj)
{
    return JS_GetOpaque2(ctx, obj, js_wasm_global_class_id);
}

static void finalizer_wasm_global(JSRuntime *rt, JSValue val)
{
    qjs_wasm_global_t *g = JS_GetOpaque(val, js_wasm_global_class_id);
    if (g) {
        g->global = NULL;
        qjs_wasm_global_unbind_all(g);
        /* 清空 opaque：同一 GC 周期内 instance finalizer 可能晚于本对象运行，
         * 必须让 JS_GetOpaque 返回 NULL 而不是悬空指针。 */
        JS_SetOpaque(val, NULL);
        js_free_rt(rt, g);
    }
}

static JSValue qjs_wasm_new_global(JSContext *ctx, JSValueConst this_val, int argc, JSValueConst *argv)
{
    qjs_wasm_global_t *g = js_mallocz(ctx, sizeof(qjs_wasm_global_t));
    if (!g) {
        JS_ThrowOutOfMemory(ctx);
        return JS_EXCEPTION;
    }
    JSValue obj = JS_NewObjectClass(ctx, js_wasm_global_class_id);
    if (JS_IsException(obj)) {
        js_free(ctx, g);
        return JS_EXCEPTION;
    }
    JS_SetOpaque(obj, g);
    g->global = NULL;
    g->imported = false;
    g->has_canonical = false;
    g->is_mutable = false;
    g->is_mutable_set = false;
    g->bindings = NULL;
    g->num_bindings = 0;
    g->bindings_capacity = 0;
    return obj;
}

static JSValue qjs_wasm_global_value_get(JSContext *ctx, JSValueConst this_val, int argc, JSValueConst *argv)
{
    qjs_wasm_global_t *g = qjs_wasm_global_get(ctx, argv[0]);
    if (!g) return JS_EXCEPTION;

    if (g->imported && g->has_canonical) {
        return nx__wasm_tojsvalue(ctx, g->canonical.type, &g->canonical.value);
    }

    IM3Global global = g->global;
    if (global) {
        /* 导出 global 的值可能被 wasm 代码改写：优先读模块实时值，并同步
         * 到 canonical，保证实例销毁后仍能读到最近一次值。 */
        M3TaggedValue val;
        M3Result r = m3_GetGlobal(global, &val);
        if (r) {
            return nx_throw_wasm_error(ctx, "LinkError", r);
        }
        g->canonical = val;
        g->has_canonical = true;
        return nx__wasm_tojsvalue(ctx, val.type, &val.value);
    }

    if (g->has_canonical) {
        return nx__wasm_tojsvalue(ctx, g->canonical.type, &g->canonical.value);
    }

    return JS_ThrowTypeError(ctx, "Global not defined");
}

static JSValue qjs_wasm_global_value_set(JSContext *ctx, JSValueConst this_val, int argc, JSValueConst *argv)
{
    qjs_wasm_global_t *g = qjs_wasm_global_get(ctx, argv[0]);
    if (!g) return JS_EXCEPTION;

    IM3Global global = g->global;
    if (!global && !g->has_canonical) {
        return JS_ThrowTypeError(ctx, "Global not defined");
    }

    if (g->is_mutable_set && !g->is_mutable) {
        return JS_ThrowTypeError(ctx, "Cannot set value of an immutable global");
    }
    if (global && !global->isMutable) {
        return JS_ThrowTypeError(ctx, "Cannot set value of an immutable global");
    }

    M3TaggedValue val;
    val.type = g->has_canonical ? g->canonical.type : global->type;
    if (nx__wasm_towebassemblyvalue(ctx, argv[1], val.type, &val.value))
        return JS_EXCEPTION;

    /* Canonical value plus every bound module global, so a write through the
     * JS Global survives instance GC and is seen by all live importers. */
    g->canonical = val;
    g->has_canonical = true;
    for (size_t k = 0; k < g->num_bindings; k++) {
        m3_SetGlobal(g->bindings[k], &val);
    }
    if (global && g->num_bindings == 0) {
        M3Result r = m3_SetGlobal(global, &val);
        if (r) {
            return nx_throw_wasm_error(ctx, "LinkError", r);
        }
    }
    return JS_UNDEFINED;
}

/* --- Instance class --- */

typedef struct {
    JSContext *ctx;
    JSValue func;
} qjs_wasm_imported_func_t;

typedef struct {
    qjs_wasm3_runtime_ref_t *rt_ref;
    IM3Module module;
    /* 持有 Module JS 对象引用：wasm3 解析后的 function->wasm 等指针
     * 指向 Module 的 m->data 拷贝，惰性编译在首次调用时还要读字节——
     * 若 JS 侧丢弃 Module（如内联 new Instance(new Module(...))），
     * Module finalizer 释放 m->data 会导致调用期读已释放内存。
     * 2026-12-31 修复此前靠"实例化期预热编译"掩盖的悬空指针。 */
    JSValue module_obj;
    IM3Memory memory;
    bool loaded;
    qjs_wasm_imported_func_t **imported_funcs;
    size_t num_imported_funcs;
    JSValue imported_memory;
    JSValue imported_table;
    JSValue *imported_globals;
    size_t num_imported_globals;
    /* JS objects pointing into this instance's module; they must be unbound
     * before the module is released. */
    JSValue *bound_globals;
    size_t num_bound_globals;
    JSValue exported_memory;
    JSValue exported_table;
} qjs_wasm_instance_t;

static IM3Module qjs_wasm_instance_module_from(JSContext *ctx, JSValueConst inst_val)
{
    qjs_wasm_instance_t *inst =
        JS_GetOpaque(inst_val, js_wasm_instance_class_id);
    return inst ? inst->module : NULL;
}

static qjs_wasm_instance_t *qjs_wasm_instance_get(JSContext *ctx, JSValueConst obj)
{
    return JS_GetOpaque2(ctx, obj, js_wasm_instance_class_id);
}

static bool qjs_wasm_instance_track_global(JSContext *ctx, qjs_wasm_instance_t *i, JSValueConst obj)
{
    JSValue *arr = js_realloc(ctx, i->bound_globals, (i->num_bound_globals + 1) * sizeof(JSValue));
    if (!arr) {
        return false;
    }
    i->bound_globals = arr;
    i->bound_globals[i->num_bound_globals++] = JS_DupValue(ctx, obj);
    return true;
}

/* Imported globals are shared: push the canonical JS value into the module
 * before running wasm and pull the module's value back afterwards. */
static void qjs_wasm_sync_globals_to_module(qjs_wasm_instance_t *i)
{
    if (!i->imported_globals) {
        return;
    }
    for (size_t k = 0; k < i->num_imported_globals; k++) {
        if (JS_IsUndefined(i->imported_globals[k])) continue;
        qjs_wasm_global_t *g = JS_GetOpaque(i->imported_globals[k], js_wasm_global_class_id);
        if (!g || !g->imported || !g->has_canonical) continue;
        for (size_t b = 0; b < g->num_bindings; b++) {
            m3_SetGlobal(g->bindings[b], &g->canonical);
        }
    }
}

static void qjs_wasm_sync_globals_from_module(qjs_wasm_instance_t *i)
{
    if (!i->imported_globals || !i->module) {
        return;
    }
    for (size_t k = 0; k < i->num_imported_globals && k < i->module->numGlobals; k++) {
        if (JS_IsUndefined(i->imported_globals[k])) continue;
        qjs_wasm_global_t *g = JS_GetOpaque(i->imported_globals[k], js_wasm_global_class_id);
        if (!g || !g->imported || !g->has_canonical) continue;
        /* A JS Global can be imported by several instances. Read THIS instance's
         * own module global instead of g->global (which the last instantiation
         * would have overwritten), then propagate the new canonical value to
         * all other bindings. */
        IM3Global own = &i->module->globals[k];
        M3TaggedValue val;
        if (!m3_GetGlobal(own, &val)) {
            g->canonical = val;
            for (size_t b = 0; b < g->num_bindings; b++) {
                if (g->bindings[b] != own) {
                    m3_SetGlobal(g->bindings[b], &val);
                }
            }
        }
    }
}

static void qjs_wasm_sync_instance_buffers(JSContext *ctx, qjs_wasm_instance_t *i)
{
    if (!JS_IsUndefined(i->imported_memory)) {
        qjs_wasm_memory_sync_buffer(ctx, JS_GetOpaque(i->imported_memory, js_wasm_memory_class_id));
    }
    if (!JS_IsUndefined(i->exported_memory)) {
        qjs_wasm_memory_sync_buffer(ctx, JS_GetOpaque(i->exported_memory, js_wasm_memory_class_id));
    }
}

static void finalizer_wasm_instance(JSRuntime *rt, JSValue val)
{
    qjs_wasm_instance_t *i = JS_GetOpaque(val, js_wasm_instance_class_id);
    if (i) {
        if (i->imported_funcs) {
            for (size_t j = 0; j < i->num_imported_funcs; j++) {
                qjs_wasm_imported_func_t *imported = i->imported_funcs[j];
                if (imported) {
                    JS_FreeValueRT(rt, imported->func);
                    js_free_rt(rt, imported);
                }
            }
            js_free_rt(rt, i->imported_funcs);
        }
        /* Unbind every JS object that points into this module before the
         * module (and its globals and table info) is released. */
        if (i->bound_globals) {
            for (size_t j = 0; j < i->num_bound_globals; j++) {
                qjs_wasm_global_t *g = JS_GetOpaque(i->bound_globals[j], js_wasm_global_class_id);
                if (g && i->module) {
                    /* Drop only the module globals belonging to THIS instance;
                     * the same JS Global may still be bound to other live
                     * instances. Keep g->canonical so the JS Global remains
                     * readable after all instances are gone. */
                    for (size_t k = 0; k < i->module->numGlobals; k++) {
                        IM3Global own = &i->module->globals[k];
                        for (size_t b = 0; b < g->num_bindings; b++) {
                            if (g->bindings[b] == own) {
                                qjs_wasm_global_unbind(g, own);
                                if (g->global == own) g->global = NULL;
                                b = g->num_bindings;
                                break;
                            }
                        }
                    }
                }
                JS_FreeValueRT(rt, i->bound_globals[j]);
            }
            js_free_rt(rt, i->bound_globals);
        }
        /* Table objects may outlive the instance, so keep them usable: wasm3
         * leaves an exported/imported table's element array and M3Table struct
         * alive when the module is freed, only the tableInfo they pointed into
         * goes away. Snapshot the size before that happens. */
        if (!JS_IsUndefined(i->exported_table)) {
            qjs_wasm_table_detach_size(JS_GetOpaque(i->exported_table, js_wasm_table_class_id));
        }
        if (!JS_IsUndefined(i->imported_table)) {
            qjs_wasm_table_detach_size(JS_GetOpaque(i->imported_table, js_wasm_table_class_id));
        }
        /* 必须先释放模块（m3_FreeModule 会 unlink 导入内存 / detach 导出表），
         * 再释放 JS 包装对象：否则内存/表包装对象 finalizer 释放 M3Memory/
         * M3Table 后，m3_FreeModule 仍通过 i->module->memory 解引用已释放内存。 */
        /* 先清 ref 池中属于本模块的 fn 弱记录（裸 owner），再释放模块：
         * 否则悬空记录会被地址复用的新实例误匹配。 */
        qjs_wasm_ref_pool_prune_module(rt, i->module);
        if (i->module) {
            if (i->module->runtime) {
                m3_UnloadModule(i->module);
            }
            m3_FreeModule(i->module);
            i->module = NULL;
        }
        if (!JS_IsUndefined(i->imported_memory)) {
            JS_FreeValueRT(rt, i->imported_memory);
        }
        if (!JS_IsUndefined(i->imported_table)) {
            JS_FreeValueRT(rt, i->imported_table);
        }
        if (i->imported_globals) {
            for (size_t j = 0; j < i->num_imported_globals; j++) {
                if (!JS_IsUndefined(i->imported_globals[j])) {
                    JS_FreeValueRT(rt, i->imported_globals[j]);
                }
            }
            js_free_rt(rt, i->imported_globals);
        }
        if (!JS_IsUndefined(i->exported_memory)) {
            JS_FreeValueRT(rt, i->exported_memory);
        }
        if (!JS_IsUndefined(i->exported_table)) {
            JS_FreeValueRT(rt, i->exported_table);
        }
        qjs_wasm3_runtime_ref_release(i->rt_ref);
        if (!JS_IsUndefined(i->module_obj)) {
            JS_FreeValueRT(rt, i->module_obj);
        }
        js_free_rt(rt, i);
    }
}

static void gc_mark_wasm_instance(JSRuntime *rt, JSValueConst val, JS_MarkFunc *mark_func)
{
    qjs_wasm_instance_t *i = JS_GetOpaque(val, js_wasm_instance_class_id);
    if (!i) return;

    if (!JS_IsUndefined(i->module_obj)) {
        JS_MarkValue(rt, i->module_obj, mark_func);
    }
    if (i->imported_funcs) {
        for (size_t j = 0; j < i->num_imported_funcs; j++) {
            qjs_wasm_imported_func_t *imported = i->imported_funcs[j];
            if (imported && !JS_IsUndefined(imported->func)) {
                JS_MarkValue(rt, imported->func, mark_func);
            }
        }
    }
    if (!JS_IsUndefined(i->imported_memory)) {
        JS_MarkValue(rt, i->imported_memory, mark_func);
    }
    if (!JS_IsUndefined(i->imported_table)) {
        JS_MarkValue(rt, i->imported_table, mark_func);
    }
    if (i->imported_globals) {
        for (size_t j = 0; j < i->num_imported_globals; j++) {
            if (!JS_IsUndefined(i->imported_globals[j])) {
                JS_MarkValue(rt, i->imported_globals[j], mark_func);
            }
        }
    }
    if (i->bound_globals) {
        for (size_t j = 0; j < i->num_bound_globals; j++) {
            JS_MarkValue(rt, i->bound_globals[j], mark_func);
        }
    }
    if (!JS_IsUndefined(i->exported_memory)) {
        JS_MarkValue(rt, i->exported_memory, mark_func);
    }
    if (!JS_IsUndefined(i->exported_table)) {
        JS_MarkValue(rt, i->exported_table, mark_func);
    }
}

/* --- Module constructor --- */

static JSValue qjs_wasm_new_module(JSContext *ctx, JSValueConst this_val, int argc, JSValueConst *argv)
{
    IM3Environment env = qjs_wasm_env(ctx);
    if (!env) {
        JS_ThrowInternalError(ctx, "Failed to create wasm3 environment");
        return JS_EXCEPTION;
    }

    JSValue obj = JS_NewObjectClass(ctx, js_wasm_module_class_id);
    if (JS_IsException(obj)) {
        return obj;
    }

    qjs_wasm_module_t *m = js_mallocz(ctx, sizeof(qjs_wasm_module_t));
    if (!m) {
        JS_FreeValue(ctx, obj);
        return JS_EXCEPTION;
    }
    m->js_buffer = JS_UNDEFINED;
    JS_SetOpaque(obj, m);

    /* Unified binary extraction: ArrayBuffer / SharedArrayBuffer / TypedArray /
     * DataView with byteOffset folded in. qjs_typed_array_data() uses
     * side-effect-free class guards, so a wrong-type probe no longer leaves a
     * TypeError pending in ctx (the catvod-regression class of bug).
     *
     * wasm3's m3_ParseModule keeps pointers into the input buffer, so we must
     * keep the backing ArrayBuffer alive until bytes are copied into m->data
     * below. The helper returns a GC-managed pointer and does not retain a
     * reference, so take an explicit holder here with the same guarded API
     * (JS_GetTypedArrayBuffer on a TypedArray, JS_GetDataViewBuffer on a
     * DataView, JS_DupValue on a plain ArrayBuffer). */
    JSValue ab_holder = JS_UNDEFINED;
    if (JS_IsArrayBuffer(argv[0])) {
        ab_holder = JS_DupValue(ctx, argv[0]);
    } else if (JS_IsTypedArray(argv[0])) {
        ab_holder = JS_GetTypedArrayBuffer(ctx, argv[0], NULL, NULL, NULL);
    } else if (JS_IsDataView(argv[0])) {
        ab_holder = JS_GetDataViewBuffer(ctx, argv[0], NULL, NULL, NULL);
    }
    qjs_str_t input_view;
    size_t size;
    uint8_t *buf = JS_IsException(qjs_typed_array_data(ctx, argv[0], &input_view))
                       ? NULL
                       : (uint8_t *)input_view.start;
    if (buf) {
        size = input_view.length;
    }
    if (!buf || JS_IsException(ab_holder)) {
        if (!JS_IsException(ab_holder)) JS_FreeValue(ctx, ab_holder);
        if (!JS_HasException(ctx)) {
            JS_ThrowTypeError(ctx, "WebAssembly.Module requires a BufferSource");
        }
        JS_FreeValue(ctx, obj);
        return JS_EXCEPTION;
    }

    M3Result r = m3_ParseModule(env, &m->module, buf, size);
    if (r) {
        JS_FreeValue(ctx, obj);
        if (!JS_IsException(ab_holder)) JS_FreeValue(ctx, ab_holder);
        return nx_throw_wasm_error(ctx, "CompileError", r);
    }
    /* wasm3's m3_ParseModule does NOT copy the WASM binary data — it stores
     * pointers into the input buffer (e.g. moduleUtf8/fieldUtf8 in import
     * info). If the JS ArrayBuffer is GC'd or moved, those pointers become
     * dangling, causing heap-use-after-free when Instance is created later.
     * To prevent this, we copy the WASM data into a separately malloc'd
     * buffer owned by the module object, and re-parse using the copy. The
     * original ArrayBuffer reference (ab_holder) is released. */
    m->data = js_malloc(ctx, size ? size : 1);
    if (!m->data) {
        JS_FreeValue(ctx, obj);
        if (!JS_IsException(ab_holder)) JS_FreeValue(ctx, ab_holder);
        return JS_ThrowOutOfMemory(ctx);
    }
    memcpy((void*)m->data, buf, size);
    m->size = size;
    /* Re-parse using our owned copy so all internal pointers reference stable
     * memory that we control. */
    m3_FreeModule(m->module);
    r = m3_ParseModule(env, &m->module, (uint8_t*)m->data, size);
    if (r) {
        js_free(ctx, (void*)m->data);
        m->data = NULL;
        JS_FreeValue(ctx, obj);
        if (!JS_IsException(ab_holder)) JS_FreeValue(ctx, ab_holder);
        return nx_throw_wasm_error(ctx, "CompileError", r);
    }
    /* 回归修复（2026-12-31 设备实测）：这里曾加"全量编译所有函数体"的
     * 严格校验，但 wasm3 是惰性编译语义——模块里个别函数编译失败
     * （如 wasm3 未实现的扩展指令）只要不被调用就不影响整体运行。
     * 强制全量编译会把真实工具链（Emscripten 等）产出的可用模块整体
     * 拒载（CompileError），业务侧表现为导出函数 undefined。
     * 恢复 wasm3 原生行为：仅解析级校验，函数体错误延迟到调用时。 */
    /* No longer need the JS ArrayBuffer reference — we have our own copy. */
    if (!JS_IsException(ab_holder)) JS_FreeValue(ctx, ab_holder);
    m->js_buffer = JS_UNDEFINED;

    return obj;
}

/* --- Import matching --- */

m3ApiRawFunction(qjs_wasm_imported_func)
{
    IM3Function func = _ctx->function;
    IM3FuncType funcType = func ? func->funcType : NULL;
    qjs_wasm_imported_func_t *js = _ctx->userdata;

    if (!js || !js->ctx || !funcType) {
        if (js && js->ctx) {
            JS_ThrowInternalError(js->ctx, "WASM function callback not properly initialized");
        }
        return qjs_wasm_js_error;
    }

    uint64_t *retValAddr = _sp;
    for (int i = 0; i < funcType->numRets; i++) {
        _sp += (funcType->types[i] == c_m3Type_v128) ? 2 : 1;
    }
    int numArgs = funcType->numArgs;

    JSValue *args = NULL;
    if (numArgs > 0) {
        if (numArgs > QJS_WASM_MAX_ARGS) {
            return m3Err_mallocFailed;
        }
        args = js_malloc(js->ctx, numArgs * sizeof(JSValue));
        if (!args) {
            return m3Err_mallocFailed;
        }
        for (int i = 0; i < numArgs; i++) {
            u8 type = funcType->types[funcType->numRets + i];
            args[i] = nx__wasm_tojsvalue(js->ctx, type, _sp);
            _sp += (type == c_m3Type_v128) ? 2 : 1;
        }
    }

    JSValue ret_val = JS_Call(js->ctx, js->func, JS_NULL, numArgs, args);

    if (args) {
        for (int i = 0; i < numArgs; i++) {
            JS_FreeValue(js->ctx, args[i]);
        }
        js_free(js->ctx, args);
    }

    if (JS_IsException(ret_val)) {
        JS_FreeValue(js->ctx, ret_val);
        return qjs_wasm_js_error;
    }

    if (funcType->numRets > 0) {
        if (nx__wasm_towebassemblyvalue(js->ctx, ret_val, funcType->types[0], retValAddr)) {
            JS_FreeValue(js->ctx, ret_val);
            return qjs_wasm_js_error;
        }
    }

    JS_FreeValue(js->ctx, ret_val);
    m3ApiSuccess();
}

static JSValue find_matching_import(JSContext *ctx, M3ImportInfo *info, JSValue imports_array, size_t imports_array_length)
{
    for (size_t i = 0; i < imports_array_length; i++) {
        JSValue entry = JS_GetPropertyUint32(ctx, imports_array, i);
        if (JS_IsException(entry)) {
            return JS_EXCEPTION;
        }

        JSValue module_val = JS_GetPropertyStr(ctx, entry, "module");
        if (JS_IsException(module_val)) {
            JS_FreeValue(ctx, entry);
            return JS_EXCEPTION;
        }

        const char *module_name = NULL;
        if (!JS_IsUndefined(module_val)) {
            module_name = JS_ToCString(ctx, module_val);
            if (!module_name) {
                JS_FreeValue(ctx, module_val);
                JS_FreeValue(ctx, entry);
                return JS_EXCEPTION;
            }
        }
        JS_FreeValue(ctx, module_val);

        if (!module_name || strcmp(info->moduleUtf8, module_name) != 0) {
            if (module_name) JS_FreeCString(ctx, module_name);
            JS_FreeValue(ctx, entry);
            continue;
        }
        JS_FreeCString(ctx, module_name);

        JSValue name_val = JS_GetPropertyStr(ctx, entry, "name");
        if (JS_IsException(name_val)) {
            JS_FreeValue(ctx, entry);
            return JS_EXCEPTION;
        }

        const char *field_name = NULL;
        if (!JS_IsUndefined(name_val)) {
            field_name = JS_ToCString(ctx, name_val);
            if (!field_name) {
                JS_FreeValue(ctx, name_val);
                JS_FreeValue(ctx, entry);
                return JS_EXCEPTION;
            }
        }
        JS_FreeValue(ctx, name_val);

        if (!field_name || strcmp(info->fieldUtf8, field_name) != 0) {
            if (field_name) JS_FreeCString(ctx, field_name);
            JS_FreeValue(ctx, entry);
            continue;
        }
        JS_FreeCString(ctx, field_name);

        return entry;
    }
    return JS_UNDEFINED;
}

/* --- Instance constructor --- */

#define OPAQUE_EXCEPTION() do { \
    JS_FreeValue(ctx, opaque); \
    return JS_EXCEPTION; \
} while(0)

#define INSTANCE_CLEANUP() do { \
    JS_FreeValue(ctx, exports_array); \
    JS_FreeValue(ctx, opaque); \
} while(0)

#define INSTANCE_EXCEPTION() do { \
    INSTANCE_CLEANUP(); \
    return JS_EXCEPTION; \
} while(0)

#define INSTANCE_ERROR_THROW(msg) do { \
    INSTANCE_CLEANUP(); \
    JS_ThrowInternalError(ctx, msg); \
    return JS_EXCEPTION; \
} while(0)

static JSValue qjs_wasm_new_instance(JSContext *ctx, JSValueConst this_val, int argc, JSValueConst *argv)
{
    IM3Environment env = qjs_wasm_env(ctx);
    if (!env) {
        JS_ThrowInternalError(ctx, "wasm3 not initialized");
        return JS_EXCEPTION;
    }

    JSValue opaque = JS_NewObjectClass(ctx, js_wasm_instance_class_id);
    if (JS_IsException(opaque)) {
        return opaque;
    }

    qjs_wasm_instance_t *instance = js_mallocz(ctx, sizeof(qjs_wasm_instance_t));
    if (!instance) {
        JS_FreeValue(ctx, opaque);
        JS_ThrowOutOfMemory(ctx);
        return JS_EXCEPTION;
    }
    instance->imported_memory = JS_UNDEFINED;
    instance->imported_table = JS_UNDEFINED;
    instance->exported_memory = JS_UNDEFINED;
    instance->exported_table = JS_UNDEFINED;
    instance->module_obj = JS_UNDEFINED;
    JS_SetOpaque(opaque, instance);

    qjs_wasm_module_t *m = qjs_wasm_module_get(ctx, argv[0]);
    if (!m || !m->module || !m->data) {
        JS_FreeValue(ctx, opaque);
        JS_ThrowTypeError(ctx, "Invalid or uninitialized module");
        return JS_EXCEPTION;
    }
    instance->module_obj = JS_DupValue(ctx, argv[0]);

    M3Result r = m3_ParseModule(env, &instance->module, m->data, m->size);
    if (r) {
        JS_FreeValue(ctx, opaque);
        return nx_throw_wasm_error(ctx, "CompileError", r);
    }

    if (!instance->module) {
        JS_FreeValue(ctx, opaque);
        JS_ThrowTypeError(ctx, "Failed to parse module");
        return JS_EXCEPTION;
    }

    qjs_wasm3_runtime_ref_t *rt_ref = NULL;
    JSValue imports_array = argv[1];
    uint32_t imports_array_length;
    if (qjs_get_length_u32(ctx, imports_array, &imports_array_length) != 0) {
        OPAQUE_EXCEPTION();
    }

    /* Memory import handling */
    if (instance->module->memoryImportInfo) {
        M3ImportInfo *import = instance->module->memoryImportInfo;
        JSValue matching_import = find_matching_import(ctx, import, imports_array, imports_array_length);
        if (JS_IsException(matching_import)) {
            JS_FreeValue(ctx, opaque);
            return JS_EXCEPTION;
        }
        if (JS_IsUndefined(matching_import)) {
            /* Throw error BEFORE freeing opaque — the finalizer frees
             * instance->module which invalidates import->moduleUtf8/fieldUtf8. */
            JS_ThrowTypeError(ctx, "Missing import memory \"%s.%s\"", import->moduleUtf8, import->fieldUtf8);
            JS_FreeValue(ctx, opaque);
            return JS_EXCEPTION;
        }
        JSValue v = JS_GetPropertyStr(ctx, matching_import, "val");
        if (JS_IsException(v)) {
            JS_FreeValue(ctx, matching_import);
            JS_FreeValue(ctx, opaque);
            return JS_EXCEPTION;
        }
        qjs_wasm_memory_t *data = qjs_wasm_memory_get(ctx, v);
        if (!data || !data->mem || !data->mem->mallocated) {
            JS_ThrowTypeError(ctx, "Invalid memory import for \"%s.%s\"", import->moduleUtf8, import->fieldUtf8);
            JS_FreeValue(ctx, v);
            JS_FreeValue(ctx, matching_import);
            JS_FreeValue(ctx, opaque);
            return JS_EXCEPTION;
        }
        instance->memory = data->mem;
        /* Share the memory's runtime; ownership stays reference counted.
         * 立即挂到 instance->rt_ref：后续任何错误路径 JS_FreeValue(opaque)
         * 触发 finalizer 时才能归还该引用（旧实现局部变量泄漏）。 */
        rt_ref = qjs_wasm3_runtime_ref_retain(data->rt_ref);
        if (!rt_ref) {
            JS_ThrowTypeError(ctx, "Invalid memory import for \"%s.%s\"", import->moduleUtf8, import->fieldUtf8);
            JS_FreeValue(ctx, v);
            JS_FreeValue(ctx, matching_import);
            JS_FreeValue(ctx, opaque);
            return JS_EXCEPTION;
        }
        instance->rt_ref = rt_ref;
        M3Result link_r = m3_LinkMemory(instance->module, data->mem);
        if (link_r) {
            /* 先释放实例/模块，再释放 import 值，避免内存包装对象提前
             * finalizer 释放 M3Memory。 */
            JS_FreeValue(ctx, opaque);
            JS_FreeValue(ctx, v);
            JS_FreeValue(ctx, matching_import);
            return nx_throw_wasm_error(ctx, "LinkError", link_r);
        }
        instance->imported_memory = JS_DupValue(ctx, v);
        JS_FreeValue(ctx, v);
        JS_FreeValue(ctx, matching_import);
    }

    /* Table import handling */
    if (instance->module->tableImportInfo) {
        M3ImportInfo *import = instance->module->tableImportInfo;
        JSValue matching_import = find_matching_import(ctx, import, imports_array, imports_array_length);
        if (JS_IsException(matching_import)) {
            JS_FreeValue(ctx, opaque);
            return JS_EXCEPTION;
        }
        if (JS_IsUndefined(matching_import)) {
            JS_ThrowTypeError(ctx, "Missing import table \"%s.%s\"", import->moduleUtf8, import->fieldUtf8);
            JS_FreeValue(ctx, opaque);
            return JS_EXCEPTION;
        }
        JSValue v = JS_GetPropertyStr(ctx, matching_import, "val");
        if (JS_IsException(v)) {
            JS_FreeValue(ctx, matching_import);
            JS_FreeValue(ctx, opaque);
            return JS_EXCEPTION;
        }
        qjs_wasm_table_t *data = qjs_wasm_table_get(ctx, v);
        if (!data || !data->table) {
            JS_ThrowTypeError(ctx, "Invalid table import for \"%s.%s\"", import->moduleUtf8, import->fieldUtf8);
            JS_FreeValue(ctx, v);
            JS_FreeValue(ctx, matching_import);
            JS_FreeValue(ctx, opaque);
            return JS_EXCEPTION;
        }
        M3Result r = m3_LinkTable(instance->module, data->table);
        if (r) {
            JS_FreeValue(ctx, opaque);
            JS_FreeValue(ctx, v);
            JS_FreeValue(ctx, matching_import);
            return nx_throw_wasm_error(ctx, "LinkError", r);
        }
        data->table_size = &instance->module->tableInfo.curSize;
        /* 导入表仍需 needs_free=true：m3_FreeModule 对已链接表只 detach
         * (mod=NULL) 不释放 funcs，必须由 Table 包装对象 finalizer 释放。 */
        data->needs_free = true;
        data->is_externref = (data->table->info.elemTy == kExternRef);
        if (!qjs_wasm_table_ensure_values(ctx, data, *data->table_size,
                                          data->is_externref ? JS_NULL : JS_UNDEFINED)) {
            JS_FreeValue(ctx, v);
            JS_FreeValue(ctx, matching_import);
            JS_FreeValue(ctx, opaque);
            return JS_EXCEPTION;
        }
        /* 表可能比本实例活得久：表内函数指针指向本模块函数，表持有实例
         * 引用防止模块被提前释放（UAF）。 */
        qjs_wasm_table_add_owner(ctx, data, opaque);
        instance->imported_table = JS_DupValue(ctx, v);
        JS_FreeValue(ctx, v);
        JS_FreeValue(ctx, matching_import);
    }

    /* Global imports */
    if (instance->module->numGlobals > 0) {
        instance->imported_globals = js_mallocz(ctx,
            instance->module->numGlobals * sizeof(JSValue));
        if (!instance->imported_globals) {
            JS_FreeValue(ctx, opaque);
            JS_ThrowOutOfMemory(ctx);
            return JS_EXCEPTION;
        }
    }
    instance->num_imported_globals = instance->module->numGlobals;
    for (size_t i = 0; i < instance->module->numGlobals; i++) {
        instance->imported_globals[i] = JS_UNDEFINED;
    }

    for (size_t i = 0; i < instance->module->numGlobals; i++) {
        IM3Global g = &instance->module->globals[i];
        if (g->imported) {
            JSValue matching_import = find_matching_import(ctx, &g->import, imports_array, imports_array_length);
            if (JS_IsException(matching_import)) {
                JS_FreeValue(ctx, opaque);
                return JS_EXCEPTION;
            }
            if (JS_IsUndefined(matching_import)) {
                JS_ThrowTypeError(ctx, "Missing import global \"%s.%s\"", g->import.moduleUtf8, g->import.fieldUtf8);
                JS_FreeValue(ctx, opaque);
                return JS_EXCEPTION;
            }
            JSValue v = JS_GetPropertyStr(ctx, matching_import, "val");
            if (JS_IsException(v)) {
                JS_FreeValue(ctx, matching_import);
                JS_FreeValue(ctx, opaque);
                return JS_EXCEPTION;
            }
            JSValue initial_value = JS_GetPropertyStr(ctx, matching_import, "i");
            if (JS_IsException(initial_value)) {
                JS_FreeValue(ctx, v);
                JS_FreeValue(ctx, matching_import);
                JS_FreeValue(ctx, opaque);
                return JS_EXCEPTION;
            }
            JS_FreeValue(ctx, matching_import);

            M3TaggedValue val;
            val.type = g->type;
            if (nx__wasm_towebassemblyvalue(ctx, initial_value, g->type, &val.value)) {
                JS_FreeValue(ctx, initial_value);
                JS_FreeValue(ctx, v);
                JS_FreeValue(ctx, opaque);
                return JS_EXCEPTION;
            }
            JS_FreeValue(ctx, initial_value);

            M3Result gr = m3_SetGlobal(g, &val);
            if (gr) {
                JS_FreeValue(ctx, opaque);
                JS_FreeValue(ctx, v);
                return nx_throw_wasm_error(ctx, "LinkError", gr);
            }
            /* Bind the JS Global to this module's global so writes on either
             * side are visible to the other. */
            qjs_wasm_global_t *bound = JS_IsObject(v) ? JS_GetOpaque(v, js_wasm_global_class_id) : NULL;
            if (bound) {
                /* Imported globals use the canonical JS value, so do not let
                 * g->global point at whichever instance was created last. */
                qjs_wasm_global_bind(bound, g);
                bound->imported = true;
                bound->is_mutable = g->isMutable;
                bound->is_mutable_set = true;
                bound->canonical = val;
                bound->has_canonical = true;
                if (!qjs_wasm_instance_track_global(ctx, instance, v)) {
                    JS_FreeValue(ctx, v);
                    JS_FreeValue(ctx, opaque);
                    return JS_ThrowOutOfMemory(ctx);
                }
            }
            if (bound || g->name) {
                instance->imported_globals[i] = JS_DupValue(ctx, v);
            }
            JS_FreeValue(ctx, v);
        }
    }

    if (!rt_ref) {
        rt_ref = qjs_wasm3_runtime_ref_new(env);
        if (!rt_ref) {
            JS_FreeValue(ctx, opaque);
            JS_ThrowOutOfMemory(ctx);
            return JS_EXCEPTION;
        }
        instance->rt_ref = rt_ref;
    }

    r = m3_LoadModule(rt_ref->runtime, instance->module);
    if (r) {
        JS_FreeValue(ctx, opaque);
        return nx_throw_wasm_error(ctx, "LinkError", r);
    }

    r = m3_LinkLibC(instance->module);
    if (r) {
        JS_FreeValue(ctx, opaque);
        return nx_throw_wasm_error(ctx, "LinkError", r);
    }

    /* Function imports */
    for (size_t i = 0; i < instance->module->numFunctions; ++i) {
        IM3Function f = &instance->module->functions[i];
        if (f->import.moduleUtf8 && f->import.fieldUtf8) {
            JSValue matching_import = find_matching_import(ctx, &f->import, imports_array, imports_array_length);
            if (JS_IsException(matching_import)) {
                JS_FreeValue(ctx, opaque);
                return JS_EXCEPTION;
            }
            if (JS_IsUndefined(matching_import)) {
                JS_ThrowTypeError(ctx, "Missing import function \"%s.%s\"", f->import.moduleUtf8, f->import.fieldUtf8);
                JS_FreeValue(ctx, opaque);
                return JS_EXCEPTION;
            }

            JSValue kind_val = JS_GetPropertyStr(ctx, matching_import, "kind");
            if (JS_IsException(kind_val)) {
                JS_FreeValue(ctx, matching_import);
                JS_FreeValue(ctx, opaque);
                return JS_EXCEPTION;
            }
            const char *kind_str = !JS_IsUndefined(kind_val) ? JS_ToCString(ctx, kind_val) : NULL;
            JS_FreeValue(ctx, kind_val);
            if (!kind_str || strcmp(kind_str, "function") != 0) {
                JS_ThrowTypeError(ctx, "Import \"%s.%s\" has kind '%s', expected 'function'",
                         f->import.moduleUtf8, f->import.fieldUtf8, kind_str ? kind_str : "unknown");
                if (kind_str) JS_FreeCString(ctx, kind_str);
                JS_FreeValue(ctx, matching_import);
                JS_FreeValue(ctx, opaque);
                return JS_EXCEPTION;
            }
            JS_FreeCString(ctx, kind_str);

            JSValue v = JS_GetPropertyStr(ctx, matching_import, "val");
            if (JS_IsException(v)) {
                JS_FreeValue(ctx, matching_import);
                JS_FreeValue(ctx, opaque);
                return JS_EXCEPTION;
            }
            if (JS_IsFunction(ctx, v)) {
                qjs_wasm_imported_func_t *js = js_malloc(ctx, sizeof(qjs_wasm_imported_func_t));
                if (!js) {
                    JS_FreeValue(ctx, v);
                    JS_FreeValue(ctx, matching_import);
                    JS_ThrowOutOfMemory(ctx);
                    JS_FreeValue(ctx, opaque);
                    return JS_EXCEPTION;
                }
                js->ctx = ctx;
                js->func = JS_DupValue(ctx, v);

                char sig[64];
                qjs_wasm_create_signature(f, sig, sizeof(sig));
                M3Result link_r = m3_LinkRawFunctionEx(
                    instance->module, f->import.moduleUtf8, f->import.fieldUtf8, sig, qjs_wasm_imported_func, js);
                if (link_r) {
                    JS_ThrowTypeError(ctx, "Failed to link function \"%s.%s\": %s",
                        f->import.moduleUtf8, f->import.fieldUtf8, link_r);
                    JS_FreeValue(ctx, v);
                    JS_FreeValue(ctx, matching_import);
                    JS_FreeValue(ctx, js->func);
                    js_free(ctx, js);
                    JS_FreeValue(ctx, opaque);
                    return JS_EXCEPTION;
                }

                qjs_wasm_imported_func_t **new_arr = js_realloc(
                    ctx, instance->imported_funcs,
                    (instance->num_imported_funcs + 1) * sizeof(qjs_wasm_imported_func_t*));
                if (!new_arr) {
                    JS_FreeValue(ctx, v);
                    JS_FreeValue(ctx, matching_import);
                    JS_FreeValue(ctx, js->func);
                    js_free(ctx, js);
                    JS_ThrowOutOfMemory(ctx);
                    JS_FreeValue(ctx, opaque);
                    return JS_EXCEPTION;
                }
                instance->imported_funcs = new_arr;
                instance->imported_funcs[instance->num_imported_funcs++] = js;
            } else {
                JS_FreeValue(ctx, v);
                JS_FreeValue(ctx, matching_import);
                JS_FreeValue(ctx, opaque);
                JS_ThrowTypeError(ctx, "Import \"%s.%s\" is not a function", f->import.moduleUtf8, f->import.fieldUtf8);
                return JS_EXCEPTION;
            }
            JS_FreeValue(ctx, v);
            JS_FreeValue(ctx, matching_import);
        }
    }

    /* 惰性编译语义（2026-12-31 设备回归修复）：这里曾对模块全量编译
     * 并在任一函数失败时拒载整个实例。wasm3 是惰性编译设计——个别
     * 函数编译失败（如未实现的扩展指令/函数体类型错误）只要不被调用
     * 就不影响整体运行；真实工具链（Emscripten 等）模块几乎必然含
     * wasm3 无法编译的函数，全量编译把它们整体拒载，业务侧表现为
     * 导出函数 undefined（"cannot read property 'apply' of undefined"）。
     * 改为逐函数尝试编译：失败静默保留元数据，该函数首次被调用时由
     * 下方 exported-func 调用路径（!func->compiled 重试）抛出具体错误。 */
    /* 2026-12-31 性能修复：移除实例化期的逐函数预热编译。wasm3 是惰性
     * 编译设计——数百函数的 Emscripten 模块在 Instance 创建时全部立即
     * 编译拖慢启动且绝大多数函数根本不会被调用；所有调用入口
     * （op_Call/op_CallIndirect/op_CallRef/exported-func 调用路径）均已
     * 有 !compiled → CompileFunction 的惰性兜底，start 函数由
     * m3_RunStart 强制编译。 */

    qjs_wasm_sync_globals_to_module(instance);
    r = m3_RunStart(instance->module);
    qjs_wasm_sync_globals_from_module(instance);
    qjs_wasm_sync_instance_buffers(ctx, instance);
    if (r) {
        JS_FreeValue(ctx, opaque);
        return nx_throw_wasm_error(ctx, "StartError", r);
    }

    /* Build exports array */
    JSValue exports_array = JS_NewArray(ctx);
    if (JS_IsException(exports_array)) {
        INSTANCE_EXCEPTION();
    }
    size_t exports_index = 0;

    /* wasm 的 ref.func 可以引用模块内任意函数（含未导出函数与导入函数）。
     * 预先为所有函数登记 fn→instance 弱记录（不持引用），funcref 返回 JS
     * 时据此包装成可调用对象而非降级为 nullref；实例回收时由 finalizer
     * 清除记录。 */
    for (size_t i = 0; i < instance->module->numFunctions; ++i) {
        if (qjs_wasm_funcref_register(ctx, &instance->module->functions[i],
                                      instance->module, opaque))
            INSTANCE_EXCEPTION();
    }

    for (size_t i = 0; i < instance->module->numFunctions; ++i) {
        IM3Function f = &instance->module->functions[i];
        if (f->import.moduleUtf8 && f->import.fieldUtf8) continue;
        if (f->numNames == 0) continue;

        for (u16 j = 0; j < f->numNames && f->names[j]; ++j) {
            JSValue val = qjs_wasm_exported_func_new(ctx, f);
            if (JS_IsException(val)) INSTANCE_EXCEPTION();
            qjs_wasm_exported_func_t *efunc = qjs_wasm_exported_func_get(ctx, val);
            if (efunc) {
                efunc->instance = JS_DupValue(ctx, opaque);
            }
            JSValue item = JS_NewObject(ctx);
            JS_DefinePropertyValueStr(ctx, item, "kind", JS_NewString(ctx, "function"), JS_PROP_C_W_E);
            JS_DefinePropertyValueStr(ctx, item, "name", JS_NewString(ctx, f->names[j]), JS_PROP_C_W_E);
            JS_DefinePropertyValueStr(ctx, item, "val", val, JS_PROP_C_W_E);
            JS_DefinePropertyValueUint32(ctx, exports_array, exports_index++, item, JS_PROP_C_W_E);
        }
    }

    for (size_t i = 0; i < instance->module->numGlobals; i++) {
        const IM3Global g = &instance->module->globals[i];
        if (!g->name) continue;

        JSValue op;
        if (g->imported && instance->imported_globals && !JS_IsUndefined(instance->imported_globals[i])) {
            op = JS_DupValue(ctx, instance->imported_globals[i]);
        } else if (!g->imported) {
            op = qjs_wasm_new_global(ctx, JS_UNDEFINED, 0, NULL);
            if (JS_IsException(op)) INSTANCE_EXCEPTION();
            qjs_wasm_global_t *nx_g = qjs_wasm_global_get(ctx, op);
            if (!nx_g) {
                JS_FreeValue(ctx, op);
                INSTANCE_EXCEPTION();
            }
            nx_g->global = g;
            M3TaggedValue init_val;
            if (!m3_GetGlobal(g, &init_val)) {
                nx_g->canonical = init_val;
                nx_g->has_canonical = true;
            }
        } else {
            continue;
        }

        if (!g->imported) {
            qjs_wasm_global_t *nx_g = qjs_wasm_global_get(ctx, op);
            if (nx_g) {
                nx_g->is_mutable = g->isMutable;
                nx_g->is_mutable_set = true;
                qjs_wasm_global_bind(nx_g, g);
                if (!qjs_wasm_instance_track_global(ctx, instance, op)) {
                    JS_FreeValue(ctx, op);
                    INSTANCE_EXCEPTION();
                }
            }
        }
        JSValue item = JS_NewObject(ctx);
        JS_DefinePropertyValueStr(ctx, item, "kind", JS_NewString(ctx, "global"), JS_PROP_C_W_E);
        JS_DefinePropertyValueStr(ctx, item, "name", JS_NewString(ctx, g->name), JS_PROP_C_W_E);
        JS_DefinePropertyValueStr(ctx, item, "type", JS_NewString(ctx, qjs_wasm_type_name((M3ValueType)g->type)), JS_PROP_C_W_E);
        JS_DefinePropertyValueStr(ctx, item, "mutable", JS_NewBool(ctx, g->isMutable), JS_PROP_C_W_E);
        JS_DefinePropertyValueStr(ctx, item, "val", op, JS_PROP_C_W_E);
        JS_DefinePropertyValueUint32(ctx, exports_array, exports_index++, item, JS_PROP_C_W_E);
    }

    if (instance->module->memoryNameCount > 0 && instance->module->memoryNames[0]) {
        JSValue val;
        if (!JS_IsUndefined(instance->imported_memory)) {
            val = JS_DupValue(ctx, instance->imported_memory);
        } else {
            if (!instance->module->memory) INSTANCE_ERROR_THROW("WASM memory not initialized");
            val = qjs_wasm_memory_new_(ctx);
            if (JS_IsException(val)) INSTANCE_EXCEPTION();
            qjs_wasm_memory_t *data = qjs_wasm_memory_get(ctx, val);
            if (!data) {
                JS_FreeValue(ctx, val);
                INSTANCE_EXCEPTION();
            }
            data->mem = instance->module->memory;
            data->rt_ref = qjs_wasm3_runtime_ref_retain(instance->rt_ref);
            /* 导出内存所有权归 JS Memory 包装对象：实例释放后模块只做
             * unlink 不释放 M3Memory，必须由 Memory finalizer 归还。 */
            data->needs_free = true;
            instance->exported_memory = JS_DupValue(ctx, val);
        }
        JSValue item = JS_NewObject(ctx);
        JS_DefinePropertyValueStr(ctx, item, "kind", JS_NewString(ctx, "memory"), JS_PROP_C_W_E);
        JS_DefinePropertyValueStr(ctx, item, "name", JS_NewString(ctx, instance->module->memoryNames[0]), JS_PROP_C_W_E);
        JS_DefinePropertyValueStr(ctx, item, "val", val, JS_PROP_C_W_E);
        JS_DefinePropertyValueUint32(ctx, exports_array, exports_index++, item, JS_PROP_C_W_E);
    }

    if (instance->module->tableInfo.tableName) {
        JSValue val;
        if (!JS_IsUndefined(instance->imported_table)) {
            val = JS_DupValue(ctx, instance->imported_table);
        } else {
            IM3Table table = m3_GetTable(instance->module);
            if (!table) INSTANCE_ERROR_THROW("WASM table not initialized");
            val = qjs_wasm_table_new_(ctx);
            if (JS_IsException(val)) INSTANCE_EXCEPTION();
            qjs_wasm_table_t *data = qjs_wasm_table_get(ctx, val);
            if (!data) {
                JS_FreeValue(ctx, val);
                INSTANCE_EXCEPTION();
            }
            data->table = table;
            data->table_size = &instance->module->tableInfo.curSize;
            /* 导出表所有权归 JS Table 包装对象；实例释放时模块 detach 表
             * （mod=NULL），表 finalizer 再 m3_FreeTable 释放元素数组。 */
            data->needs_free = true;
            data->is_externref = (table->info.elemTy == kExternRef);
            if (!qjs_wasm_table_ensure_values(ctx, data, *data->table_size,
                                              data->is_externref ? JS_NULL : JS_UNDEFINED)) {
                JS_FreeValue(ctx, val);
                INSTANCE_EXCEPTION();
            }
            qjs_wasm_table_add_owner(ctx, data, opaque);
            instance->exported_table = JS_DupValue(ctx, val);
        }
        JSValue item = JS_NewObject(ctx);
        JS_DefinePropertyValueStr(ctx, item, "kind", JS_NewString(ctx, "table"), JS_PROP_C_W_E);
        JS_DefinePropertyValueStr(ctx, item, "name", JS_NewString(ctx, instance->module->tableInfo.tableName), JS_PROP_C_W_E);
        JS_DefinePropertyValueStr(ctx, item, "val", val, JS_PROP_C_W_E);
        JS_DefinePropertyValueUint32(ctx, exports_array, exports_index++, item, JS_PROP_C_W_E);
    }

    instance->loaded = true;
    JSValue rtn = JS_NewArray(ctx);
    JS_SetPropertyUint32(ctx, rtn, 0, opaque);
    JS_SetPropertyUint32(ctx, rtn, 1, exports_array);
    return rtn;
}

/* --- Module imports/exports --- */

static JSValue qjs_wasm_module_imports(JSContext *ctx, JSValueConst this_val, int argc, JSValueConst *argv)
{
    qjs_wasm_module_t *m = qjs_wasm_module_get(ctx, argv[0]);
    if (!m || !m->module) return JS_EXCEPTION;

    JSValue imports = JS_NewArray(ctx);
    if (JS_IsException(imports)) return imports;

    size_t index = 0;
    for (size_t i = 0; i < m->module->numFunctions; ++i) {
        IM3Function f = &m->module->functions[i];
        if (f->import.moduleUtf8 && f->import.fieldUtf8) {
            JSValue item = JS_NewObject(ctx);
            JS_DefinePropertyValueStr(ctx, item, "kind", JS_NewString(ctx, "function"), JS_PROP_C_W_E);
            JS_DefinePropertyValueStr(ctx, item, "module", JS_NewString(ctx, f->import.moduleUtf8), JS_PROP_C_W_E);
            JS_DefinePropertyValueStr(ctx, item, "name", JS_NewString(ctx, f->import.fieldUtf8), JS_PROP_C_W_E);
            JS_DefinePropertyValueUint32(ctx, imports, index++, item, JS_PROP_C_W_E);
        }
    }

    for (size_t i = 0; i < m->module->numGlobals; i++) {
        IM3Global g = &m->module->globals[i];
        if (g->imported && g->import.moduleUtf8 && g->import.fieldUtf8) {
            JSValue item = JS_NewObject(ctx);
            JS_DefinePropertyValueStr(ctx, item, "kind", JS_NewString(ctx, "global"), JS_PROP_C_W_E);
            JS_DefinePropertyValueStr(ctx, item, "module", JS_NewString(ctx, g->import.moduleUtf8), JS_PROP_C_W_E);
            JS_DefinePropertyValueStr(ctx, item, "name", JS_NewString(ctx, g->import.fieldUtf8), JS_PROP_C_W_E);
            JS_DefinePropertyValueUint32(ctx, imports, index++, item, JS_PROP_C_W_E);
        }
    }

    if (m->module->memoryImportInfo) {
        JSValue item = JS_NewObject(ctx);
        JS_DefinePropertyValueStr(ctx, item, "kind", JS_NewString(ctx, "memory"), JS_PROP_C_W_E);
        JS_DefinePropertyValueStr(ctx, item, "module", JS_NewString(ctx, m->module->memoryImportInfo->moduleUtf8), JS_PROP_C_W_E);
        JS_DefinePropertyValueStr(ctx, item, "name", JS_NewString(ctx, m->module->memoryImportInfo->fieldUtf8), JS_PROP_C_W_E);
        JS_DefinePropertyValueUint32(ctx, imports, index++, item, JS_PROP_C_W_E);
    }

    if (m->module->tableImportInfo) {
        JSValue item = JS_NewObject(ctx);
        JS_DefinePropertyValueStr(ctx, item, "kind", JS_NewString(ctx, "table"), JS_PROP_C_W_E);
        JS_DefinePropertyValueStr(ctx, item, "module", JS_NewString(ctx, m->module->tableImportInfo->moduleUtf8), JS_PROP_C_W_E);
        JS_DefinePropertyValueStr(ctx, item, "name", JS_NewString(ctx, m->module->tableImportInfo->fieldUtf8), JS_PROP_C_W_E);
        JS_DefinePropertyValueUint32(ctx, imports, index++, item, JS_PROP_C_W_E);
    }

    return imports;
}

static JSValue qjs_wasm_module_exports(JSContext *ctx, JSValueConst this_val, int argc, JSValueConst *argv)
{
    qjs_wasm_module_t *m = qjs_wasm_module_get(ctx, argv[0]);
    if (!m || !m->module) return JS_EXCEPTION;

    JSValue exports = JS_NewArray(ctx);
    if (JS_IsException(exports)) return exports;

    size_t index = 0;
    for (size_t i = 0; i < m->module->numFunctions; ++i) {
        IM3Function f = &m->module->functions[i];
        for (u16 j = 0; j < f->numNames && f->names[j]; ++j) {
            JSValue item = JS_NewObject(ctx);
            JS_DefinePropertyValueStr(ctx, item, "kind", JS_NewString(ctx, "function"), JS_PROP_C_W_E);
            JS_DefinePropertyValueStr(ctx, item, "name", JS_NewString(ctx, f->names[j]), JS_PROP_C_W_E);
            JS_DefinePropertyValueUint32(ctx, exports, index++, item, JS_PROP_C_W_E);
        }
    }

    for (size_t i = 0; i < m->module->numGlobals; ++i) {
        IM3Global g = &m->module->globals[i];
        if (!g->imported && g->name) {
            JSValue item = JS_NewObject(ctx);
            JS_DefinePropertyValueStr(ctx, item, "kind", JS_NewString(ctx, "global"), JS_PROP_C_W_E);
            JS_DefinePropertyValueStr(ctx, item, "name", JS_NewString(ctx, g->name), JS_PROP_C_W_E);
            JS_DefinePropertyValueUint32(ctx, exports, index++, item, JS_PROP_C_W_E);
        }
    }

    if (!m->module->memoryImportInfo && m->module->memoryNameCount > 0 && m->module->memoryNames[0]) {
        JSValue item = JS_NewObject(ctx);
        JS_DefinePropertyValueStr(ctx, item, "kind", JS_NewString(ctx, "memory"), JS_PROP_C_W_E);
        JS_DefinePropertyValueStr(ctx, item, "name", JS_NewString(ctx, m->module->memoryNames[0]), JS_PROP_C_W_E);
        JS_DefinePropertyValueUint32(ctx, exports, index++, item, JS_PROP_C_W_E);
    }

    if (m->module->tableInfo.tableName) {
        JSValue item = JS_NewObject(ctx);
        JS_DefinePropertyValueStr(ctx, item, "kind", JS_NewString(ctx, "table"), JS_PROP_C_W_E);
        JS_DefinePropertyValueStr(ctx, item, "name", JS_NewString(ctx, m->module->tableInfo.tableName), JS_PROP_C_W_E);
        JS_DefinePropertyValueUint32(ctx, exports, index++, item, JS_PROP_C_W_E);
    }

    return exports;
}

/* --- Function call --- */

static JSValue qjs_wasm_call_func(JSContext *ctx, JSValueConst this_val, int argc, JSValueConst *argv)
{
    qjs_wasm_exported_func_t *data = qjs_wasm_exported_func_get(ctx, argv[0]);
    if (!data) return JS_EXCEPTION;

    IM3Function func = data->function;
    if (!func) {
        return nx_throw_wasm_error(ctx, "RuntimeError", "Missing function reference");
    }

    M3Result r = m3Err_none;
    if (!func->compiled) {
        r = CompileFunction(func);
    }
    if (r) {
        return nx_throw_wasm_error(ctx, "RuntimeError", r);
    }

    uint32_t nargs = m3_GetArgCount(func);
    /* argv[0] 是函数对象本身，用户实参数量 = argc - 1 */
    uint32_t given_args = argc > 0 ? (uint32_t) (argc - 1) : 0;
    if (given_args < nargs) {
        JS_ThrowTypeError(ctx, "WebAssembly function expects %u arguments, got %u",
                          nargs, given_args);
        return JS_EXCEPTION;
    }
    uint64_t *valbuff = NULL;
    const void **valptrs = NULL;
    bool args_on_heap = false;
    enum { QJS_WASM_STACK_ARGS = 16 };
    /* v128 参数占 16 字节（2 个 uint64 字），故栈缓冲按 2 倍槽位预留。 */
    uint64_t stack_valbuff[QJS_WASM_STACK_ARGS * 2];
    const void *stack_valptrs[QJS_WASM_STACK_ARGS];

    uint32_t arg_slots = 0;
    if (nargs > 0) {
        if (nargs > QJS_WASM_MAX_ARGS) {
            return nx_throw_wasm_error(ctx, "RuntimeError", "Too many arguments");
        }
        for (uint32_t i = 0; i < nargs; i++) {
            arg_slots += (m3_GetArgType(func, i) == c_m3Type_v128) ? 2 : 1;
        }
        if (arg_slots <= QJS_WASM_STACK_ARGS * 2) {
            valbuff = stack_valbuff;
            valptrs = stack_valptrs;
        } else {
            valbuff = js_malloc(ctx, arg_slots * sizeof(uint64_t));
            valptrs = js_malloc(ctx, nargs * sizeof(void *));
            if (!valbuff || !valptrs) {
                js_free(ctx, valbuff);
                js_free(ctx, valptrs);
                JS_ThrowOutOfMemory(ctx);
                return JS_EXCEPTION;
            }
            args_on_heap = true;
        }
        memset(valbuff, 0, arg_slots * sizeof(uint64_t));
    } else {
        static uint64_t dummy_valbuff[1];
        static const void *dummy_valptrs[1];
        valbuff = dummy_valbuff;
        valptrs = dummy_valptrs;
    }

    uint32_t slot = 0;
    for (uint32_t i = 0; i < nargs; i++) {
        M3ValueType type = m3_GetArgType(func, i);
        valptrs[i] = &valbuff[slot];
        if (nx__wasm_towebassemblyvalue(ctx, argv[i + 1], type, &valbuff[slot])) {
            if (args_on_heap) {
                js_free(ctx, valbuff);
                js_free(ctx, valptrs);
            }
            return JS_EXCEPTION;
        }
        slot += (type == c_m3Type_v128) ? 2 : 1;
    }

    /* 非 throw 版本：Table.get 产生的函数包装器可能没有 instance
     * （用 undefined 调用 JS_GetOpaque2 会抛 TypeError 留在 ctx 里）。 */
    qjs_wasm_instance_t *inst = JS_GetOpaque(data->instance, js_wasm_instance_class_id);
    if (inst) {
        qjs_wasm_sync_globals_to_module(inst);
    }
    r = m3_Call(func, nargs, valptrs);
    if (inst) {
        qjs_wasm_sync_globals_from_module(inst);
        qjs_wasm_sync_instance_buffers(ctx, inst);
    }
    if (args_on_heap) {
        js_free(ctx, valbuff);
        js_free(ctx, valptrs);
    }

    if (r) {
        if (r == qjs_wasm_js_error) {
            return JS_EXCEPTION;
        } else {
            return nx_throw_wasm_error(ctx, "RuntimeError", r);
        }
    }

    int ret_count = m3_GetRetCount(func);
    if (ret_count == 0) {
        return JS_UNDEFINED;
    }

    if (ret_count > QJS_WASM_MAX_RETS) {
        return nx_throw_wasm_error(ctx, "RuntimeError", "Too many return values");
    }

    uint64_t stack_retbuff[QJS_WASM_STACK_ARGS * 2];
    const void *stack_retptrs[QJS_WASM_STACK_ARGS];
    uint64_t *retbuff = stack_retbuff;
    const void **retptrs = stack_retptrs;
    bool ret_on_heap = false;
    uint32_t ret_slots = 0;
    for (int i = 0; i < ret_count; i++) {
        ret_slots += (m3_GetRetType(func, i) == c_m3Type_v128) ? 2 : 1;
    }
    if (ret_slots > QJS_WASM_STACK_ARGS * 2) {
        retbuff = js_malloc(ctx, ret_slots * sizeof(uint64_t));
        retptrs = js_malloc(ctx, ret_count * sizeof(void *));
        if (!retbuff || !retptrs) {
            js_free(ctx, retbuff);
            js_free(ctx, retptrs);
            JS_ThrowOutOfMemory(ctx);
            return JS_EXCEPTION;
        }
        ret_on_heap = true;
    }
    memset(retbuff, 0, ret_slots * sizeof(uint64_t));

    uint32_t ret_slot = 0;
    for (int i = 0; i < ret_count; i++) {
        retptrs[i] = &retbuff[ret_slot];
        ret_slot += (m3_GetRetType(func, i) == c_m3Type_v128) ? 2 : 1;
    }

    r = m3_GetResults(func, ret_count, retptrs);
    if (r) {
        if (ret_on_heap) {
            js_free(ctx, retbuff);
            js_free(ctx, retptrs);
        }
        return nx_throw_wasm_error(ctx, "RuntimeError", r);
    }

    if (ret_count == 1) {
        JSValue ret = nx__wasm_tojsvalue(ctx, m3_GetRetType(func, 0), retptrs[0]);
        if (ret_on_heap) {
            js_free(ctx, retbuff);
            js_free(ctx, retptrs);
        }
        return ret;
    } else {
        JSValue rets = JS_NewArray(ctx);
        for (int i = 0; i < ret_count; i++) {
            JS_SetPropertyUint32(ctx, rets, i, nx__wasm_tojsvalue(ctx, m3_GetRetType(func, i), retptrs[i]));
        }
        if (ret_on_heap) {
            js_free(ctx, retbuff);
            js_free(ctx, retptrs);
        }
        return rets;
    }
}

/* --- Memory methods --- */

static JSValue qjs_wasm_memory_new(JSContext *ctx, JSValueConst this_val, int argc, JSValueConst *argv)
{
    JSValue obj = qjs_wasm_memory_new_(ctx);
    if (JS_IsException(obj)) return JS_EXCEPTION;

    qjs_wasm_memory_t *data = qjs_wasm_memory_get(ctx, obj);
    if (!data) {
        JS_FreeValue(ctx, obj);
        return JS_EXCEPTION;
    }

    u32 initial;
    JSValue initial_val = JS_GetPropertyStr(ctx, argv[0], "initial");
    if (JS_IsException(initial_val)) {
        JS_FreeValue(ctx, initial_val);
        JS_FreeValue(ctx, obj);
        return JS_EXCEPTION;
    }
    if (JS_ToUint32(ctx, &initial, initial_val)) {
        JS_FreeValue(ctx, initial_val);
        JS_FreeValue(ctx, obj);
        return JS_EXCEPTION;
    }
    JS_FreeValue(ctx, initial_val);

    u32 maxPages;
    JSValue max_val = JS_GetPropertyStr(ctx, argv[0], "maximum");
    if (JS_IsException(max_val)) {
        JS_FreeValue(ctx, max_val);
        JS_FreeValue(ctx, obj);
        return JS_EXCEPTION;
    }
    if (JS_IsUndefined(max_val)) {
        maxPages = 0;
    } else if (JS_ToUint32(ctx, &maxPages, max_val)) {
        JS_FreeValue(ctx, max_val);
        JS_FreeValue(ctx, obj);
        return JS_EXCEPTION;
    }
    JS_FreeValue(ctx, max_val);
    if (!maxPages) {
        maxPages = 65536;
    }

    JSValue shared_val = JS_GetPropertyStr(ctx, argv[0], "shared");
    if (JS_IsException(shared_val)) {
        JS_FreeValue(ctx, shared_val);
        JS_FreeValue(ctx, obj);
        return JS_EXCEPTION;
    }
    data->is_shared = JS_ToBool(ctx, shared_val);
    JS_FreeValue(ctx, shared_val);
    if (data->is_shared == -1) {
        JS_FreeValue(ctx, obj);
        return JS_EXCEPTION;
    }

    IM3Environment env = qjs_wasm_env(ctx);
    qjs_wasm3_runtime_ref_t *rt_ref = qjs_wasm3_runtime_ref_new(env);
    if (!rt_ref) {
        JS_ThrowOutOfMemory(ctx);
        JS_FreeValue(ctx, obj);
        return JS_EXCEPTION;
    }
    data->rt_ref = rt_ref;

    IM3Memory mem = NULL;
    M3Result r = m3_NewMemory(&mem, rt_ref->runtime, initial, maxPages);
    if (r) {
        qjs_wasm3_runtime_ref_release(rt_ref);
        data->rt_ref = NULL;
        JS_FreeValue(ctx, obj);
        return nx_throw_wasm_error(ctx, "RuntimeError", r);
    }
    data->mem = mem;
    data->needs_free = true;

    return obj;
}

static JSValue qjs_wasm_memory_buffer_get(JSContext *ctx, JSValueConst this_val, int argc, JSValueConst *argv)
{
    qjs_wasm_memory_t *data = qjs_wasm_memory_get(ctx, this_val);
    if (!data) return JS_EXCEPTION;

    IM3Memory mem = data->mem;
    if (!mem || !mem->mallocated) {
        JS_ThrowTypeError(ctx, "Memory not allocated");
        return JS_EXCEPTION;
    }

    uint32_t size;
    uint8_t *memory = m3_GetMemory(mem, &size, 0);
    if (!memory) {
        JS_ThrowTypeError(ctx, "Memory buffer not available");
        return JS_EXCEPTION;
    }

    if (!JS_IsUndefined(data->cached_buffer) && data->cached_buffer_len == size &&
        data->cached_buffer_data == (void *)memory) {
        return JS_DupValue(ctx, data->cached_buffer);
    }

    if (!JS_IsUndefined(data->cached_buffer)) {
        /* 旧 buffer 可能仍被用户视图引用；先 detach 避免悬空指向 realloc 前
         * 的旧内存，再释放缓存引用。 */
        JS_DetachArrayBuffer(ctx, data->cached_buffer);
        JS_FreeValue(ctx, data->cached_buffer);
        data->cached_buffer = JS_UNDEFINED;
        data->cached_buffer_len = 0;
        data->cached_buffer_data = NULL;
    }

    JSValue buf = JS_NewArrayBuffer(ctx, memory, size, 0, NULL, NULL, data->is_shared);
    if (JS_IsException(buf)) return JS_EXCEPTION;

    data->cached_buffer = JS_DupValue(ctx, buf);
    data->cached_buffer_len = size;
    data->cached_buffer_data = (void *)memory;

    return buf;
}

static JSValue qjs_wasm_memory_grow(JSContext *ctx, JSValueConst this_val, int argc, JSValueConst *argv)
{
    qjs_wasm_memory_t *data = qjs_wasm_memory_get(ctx, this_val);
    if (!data) return JS_EXCEPTION;

    IM3Memory memory = data->mem;
    if (!memory || !memory->mallocated) {
        JS_ThrowTypeError(ctx, "Memory not allocated");
        return JS_EXCEPTION;
    }

    i32 numPagesToGrow;
    if (JS_ToInt32(ctx, &numPagesToGrow, argv[0])) return JS_EXCEPTION;

    if (numPagesToGrow < 0) {
        JS_ThrowTypeError(ctx, "WebAssembly.Memory.grow(): Argument 0 must be non-negative");
        return JS_EXCEPTION;
    }

    JSValue prevSize = JS_NewUint32(ctx, memory->numPages);
    if (numPagesToGrow > 0) {
        u64 totalPages = (u64)memory->numPages + (u64)numPagesToGrow;
        if (totalPages > memory->maxPages || totalPages > UINT32_MAX) {
            return nx_throw_wasm_error(ctx, "RuntimeError", "Memory.grow would exceed maximum");
        }

        if (!data->rt_ref || !data->rt_ref->runtime) {
            return nx_throw_wasm_error(ctx, "RuntimeError", "Memory runtime not available");
        }

        M3Result r = m3_GrowMemory(memory, data->rt_ref->runtime, numPagesToGrow);
        if (r) return nx_throw_wasm_error(ctx, "RuntimeError", r);
    }
    /* A successful grow detaches the old buffer, delta == 0 included. */
    qjs_wasm_memory_detach_cached(ctx, data);
    return prevSize;
}

/* --- Table methods --- */

static JSValue qjs_wasm_table_get_impl(JSContext *ctx, qjs_wasm_table_t *data, u32 index, bool throw_on_oob)
{
    if (!data->table_size || !data->table) {
        JS_ThrowTypeError(ctx, "Table not initialized");
        return JS_EXCEPTION;
    }
    u32 size = *data->table_size;
    if (index >= size) {
        if (throw_on_oob) {
            JS_ThrowRangeError(ctx, "WebAssembly.Table.get(): invalid index %u into table of size %u", index, size);
            return JS_EXCEPTION;
        }
        return JS_NULL;
    }
    if (data->is_externref) {
        if (!data->table->funcs) return JS_NULL;
        return qjs_wasm_externref_lookup(ctx,
            (m3ref_t)(uintptr_t)data->table->funcs[index]);
    }
    /* funcref：优先复用 JS 侧缓存的包装器（同时持有实例引用）；wasm 代码
     * 可能改写槽位，需校验底层函数指针一致，不一致则丢弃缓存走裸指针。 */
    if (data->values && index < data->values_len &&
        !JS_IsUndefined(data->values[index])) {
        qjs_wasm_exported_func_t *ef =
            JS_GetOpaque(data->values[index], js_wasm_func_class_id);
        if (ef && ef->function == data->table->funcs[index]) {
            return JS_DupValue(ctx, data->values[index]);
        }
        JS_FreeValue(ctx, data->values[index]);
        data->values[index] = JS_UNDEFINED;
    }
    IM3Function func = data->table->funcs[index];
    if (!func) return JS_NULL;
    JSValue fn = qjs_wasm_exported_func_new(ctx, func);
    if (!JS_IsException(fn) && data->owners_len > 0) {
        qjs_wasm_exported_func_t *ef = JS_GetOpaque(fn, js_wasm_func_class_id);
        if (ef) {
            ef->instance = JS_DupValue(ctx, data->owners[0]);
        }
    }
    return fn;
}

static JSValue qjs_wasm_table_get_fn(JSContext *ctx, JSValueConst this_val, int argc, JSValueConst *argv)
{
    qjs_wasm_table_t *data = qjs_wasm_table_get(ctx, this_val);
    if (!data) return JS_EXCEPTION;
    u32 index;
    if (JS_ToUint32(ctx, &index, argv[0])) return JS_EXCEPTION;
    return qjs_wasm_table_get_impl(ctx, data, index, true);
}

static JSValue qjs_wasm_table_set(JSContext *ctx, JSValueConst this_val, int argc, JSValueConst *argv);

static JSValue qjs_wasm_table_get_wrapper(JSContext *ctx, JSValueConst this_val, int argc, JSValueConst *argv)
{
    qjs_wasm_table_t *data = qjs_wasm_table_get(ctx, argv[0]);
    if (!data) return JS_EXCEPTION;
    u32 index;
    if (JS_ToUint32(ctx, &index, argv[1])) return JS_EXCEPTION;
    return qjs_wasm_table_get_impl(ctx, data, index, true);
}

static JSValue qjs_wasm_table_set_wrapper(JSContext *ctx, JSValueConst this_val, int argc, JSValueConst *argv)
{
    if (argc < 3) {
        JS_ThrowTypeError(ctx, "wasmTableSet expects (table, index, value)");
        return JS_EXCEPTION;
    }
    return qjs_wasm_table_set(ctx, argv[0], argc - 1, argv + 1);
}

static JSValue qjs_wasm_table_length_get(JSContext *ctx, JSValueConst this_val, int argc, JSValueConst *argv)
{
    qjs_wasm_table_t *data = qjs_wasm_table_get(ctx, this_val);
    if (!data) return JS_EXCEPTION;
    if (!data->table_size) {
        JS_ThrowTypeError(ctx, "Table size not set");
        return JS_EXCEPTION;
    }
    return JS_NewUint32(ctx, *data->table_size);
}

static JSValue qjs_wasm_table_new(JSContext *ctx, JSValueConst this_val, int argc, JSValueConst *argv)
{
    JSValue obj = qjs_wasm_table_new_(ctx);
    if (JS_IsException(obj)) return JS_EXCEPTION;

    qjs_wasm_table_t *data = qjs_wasm_table_get(ctx, obj);
    if (!data) {
        JS_FreeValue(ctx, obj);
        return JS_EXCEPTION;
    }

    JSValue descriptor = argv[0];
    JSValue element_type_val = JS_GetPropertyStr(ctx, descriptor, "element");
    if (JS_IsException(element_type_val)) {
        JS_FreeValue(ctx, element_type_val);
        JS_FreeValue(ctx, obj);
        return JS_EXCEPTION;
    }
    const char *element_type = !JS_IsUndefined(element_type_val) ? JS_ToCString(ctx, element_type_val) : NULL;
    JS_FreeValue(ctx, element_type_val);

    bool is_externref = element_type && strcmp(element_type, "externref") == 0;
    if (!element_type || (!is_externref && strcmp(element_type, "anyfunc") != 0 &&
                          strcmp(element_type, "funcref") != 0)) {
        const char *type_str = element_type ? element_type : "unknown";
        JS_ThrowTypeError(ctx, "Unsupported table element type: %s", type_str);
        if (element_type) JS_FreeCString(ctx, element_type);
        JS_FreeValue(ctx, obj);
        return JS_EXCEPTION;
    }
    JS_FreeCString(ctx, element_type);

    u32 initial;
    JSValue initial_val = JS_GetPropertyStr(ctx, descriptor, "initial");
    if (JS_IsException(initial_val)) {
        JS_FreeValue(ctx, initial_val);
        JS_FreeValue(ctx, obj);
        return JS_EXCEPTION;
    }
    if (JS_ToUint32(ctx, &initial, initial_val)) {
        JS_FreeValue(ctx, initial_val);
        JS_FreeValue(ctx, obj);
        return JS_EXCEPTION;
    }
    JS_FreeValue(ctx, initial_val);

    u32 maximum;
    JSValue max_val = JS_GetPropertyStr(ctx, descriptor, "maximum");
    if (JS_IsException(max_val)) {
        JS_FreeValue(ctx, max_val);
        JS_FreeValue(ctx, obj);
        return JS_EXCEPTION;
    }
    if (JS_IsUndefined(max_val)) {
        maximum = 100000;
    } else {
        if (JS_ToUint32(ctx, &maximum, max_val)) {
            JS_FreeValue(ctx, max_val);
            JS_FreeValue(ctx, obj);
            return JS_EXCEPTION;
        }
    }
    JS_FreeValue(ctx, max_val);

    M3TableElemType elem_type = is_externref ? kExternRef : kFuncRef;
    M3Result r = m3_NewTable(&data->table, elem_type, initial, maximum);
    if (r) {
        JS_FreeValue(ctx, obj);
        return nx_throw_wasm_error(ctx, "RuntimeError", r);
    }
    data->table_size = &data->table->info.curSize;
    data->needs_free = true;
    data->is_externref = is_externref;
    JSValue fill = is_externref
                       ? ((argc > 1 && !JS_IsUndefined(argv[1])) ? argv[1] : JS_NULL)
                       : JS_UNDEFINED;
    if (!qjs_wasm_table_ensure_values(ctx, data, initial, fill)) {
        JS_FreeValue(ctx, obj);
        return JS_EXCEPTION;
    }
    if (is_externref && initial > 0) {
        m3ref_t fill_ref;
        if (qjs_wasm_externref_intern(ctx, fill, &fill_ref)) {
            JS_FreeValue(ctx, obj);
            return JS_EXCEPTION;
        }
        for (u32 i = 0; i < initial; i++) {
            data->table->funcs[i] = (IM3Function)(uintptr_t)fill_ref;
        }
    }

    return obj;
}

static JSValue qjs_wasm_table_grow(JSContext *ctx, JSValueConst this_val, int argc, JSValueConst *argv)
{
    qjs_wasm_table_t *data = qjs_wasm_table_get(ctx, this_val);
    if (!data) return JS_EXCEPTION;
    if (!data->table) {
        JS_ThrowTypeError(ctx, "Table not initialized");
        return JS_EXCEPTION;
    }

    i32 delta;
    if (JS_ToInt32(ctx, &delta, argv[0])) return JS_EXCEPTION;
    if (delta < 0) {
        JS_ThrowTypeError(ctx, "WebAssembly.Table.grow(): delta must be non-negative");
        return JS_EXCEPTION;
    }

    u32 old_size = data->table->info.curSize;
    JSValue prevSize = JS_NewUint32(ctx, old_size);
    if (delta > 0) {
        u64 total = (u64)data->table->info.curSize + (u64)delta;
        if (total > data->table->info.maxSize || total > UINT32_MAX) {
            JS_FreeValue(ctx, prevSize);
            return nx_throw_wasm_error(ctx, "RuntimeError", "Table.grow would exceed maximum");
        }
        M3Result r = m3_GrowTable(data->table, delta);
        if (r) {
            JS_FreeValue(ctx, prevSize);
            return nx_throw_wasm_error(ctx, "RuntimeError", r);
        }
        JSValue fill = data->is_externref
                           ? ((argc > 1 && !JS_IsUndefined(argv[1])) ? argv[1] : JS_NULL)
                           : JS_UNDEFINED;
        if (!qjs_wasm_table_ensure_values(ctx, data, data->table->info.curSize, fill)) {
            JS_FreeValue(ctx, prevSize);
            return JS_EXCEPTION;
        }
        if (data->is_externref) {
            m3ref_t fill_ref;
            if (qjs_wasm_externref_intern(ctx, fill, &fill_ref)) {
                JS_FreeValue(ctx, prevSize);
                return JS_EXCEPTION;
            }
            for (u32 i = old_size; i < data->table->info.curSize; i++) {
                data->table->funcs[i] = (IM3Function)(uintptr_t)fill_ref;
            }
        }
    }
    return prevSize;
}

static JSValue qjs_wasm_table_set(JSContext *ctx, JSValueConst this_val, int argc, JSValueConst *argv)
{
    qjs_wasm_table_t *data = qjs_wasm_table_get(ctx, this_val);
    if (!data) return JS_EXCEPTION;
    if (!data->table) {
        JS_ThrowTypeError(ctx, "Table not initialized");
        return JS_EXCEPTION;
    }

    u32 index;
    if (JS_ToUint32(ctx, &index, argv[0])) return JS_EXCEPTION;
    u32 size = data->table_size ? *data->table_size : data->table->info.curSize;
    if (index >= size) {
        JS_ThrowRangeError(ctx, "WebAssembly.Table.set(): invalid index %u into table of size %u", index, size);
        return JS_EXCEPTION;
    }

    if (data->is_externref) {
        if (!qjs_wasm_table_ensure_values(ctx, data, size, JS_NULL)) {
            return JS_EXCEPTION;
        }
        m3ref_t ref;
        if (qjs_wasm_externref_intern(ctx, argv[1], &ref)) {
            return JS_EXCEPTION;
        }
        data->table->funcs[index] = (IM3Function)(uintptr_t)ref;
        JS_FreeValue(ctx, data->values[index]);
        data->values[index] = JS_DupValue(ctx, argv[1]);
        return JS_UNDEFINED;
    }

    if (!qjs_wasm_table_ensure_values(ctx, data, size, JS_UNDEFINED)) {
        return JS_EXCEPTION;
    }
    JS_FreeValue(ctx, data->values[index]);
    data->values[index] = JS_UNDEFINED;

    JSValue func_val = argv[1];
    if (JS_IsNull(func_val) || JS_IsUndefined(func_val)) {
        data->table->funcs[index] = NULL;
    } else {
        qjs_wasm_exported_func_t *exported_func = qjs_wasm_exported_func_get(ctx, func_val);
        if (!exported_func) {
            JS_ThrowTypeError(ctx, "Table.set() only accepts WebAssembly.Function or null");
            return JS_EXCEPTION;
        }
        data->table->funcs[index] = exported_func->function;
        /* 缓存 JS 包装器引用：防止调用方丢弃 fn 后实例被 GC、函数指针悬空 */
        data->values[index] = JS_DupValue(ctx, func_val);
    }
    return JS_UNDEFINED;
}

/* --- Init helpers --- */

static JSValue qjs_wasm_init_memory_class(JSContext *ctx, JSValueConst this_val, int argc, JSValueConst *argv)
{
    JSValue proto = JS_GetPropertyStr(ctx, argv[0], "prototype");
    qjs_def_get(proto, "buffer", qjs_wasm_memory_buffer_get);
    qjs_def_func(proto, "grow", qjs_wasm_memory_grow, 1);
    JS_FreeValue(ctx, proto);
    return JS_UNDEFINED;
}

static JSValue qjs_wasm_init_table_class(JSContext *ctx, JSValueConst this_val, int argc, JSValueConst *argv)
{
    JSValue proto = JS_GetPropertyStr(ctx, argv[0], "prototype");
    qjs_def_func(proto, "get", qjs_wasm_table_get_fn, 1);
    qjs_def_func(proto, "set", qjs_wasm_table_set, 2);
    qjs_def_func(proto, "grow", qjs_wasm_table_grow, 1);
    qjs_def_get(proto, "length", qjs_wasm_table_length_get);
    JS_FreeValue(ctx, proto);
    return JS_UNDEFINED;
}

/* validate 语义说明（回归修复）：曾在此对模块做"全量编译所有函数体"
 * 的严格校验，但 wasm3 对扩展指令（部分 SIMD/新提案）支持不完整，
 * 严格校验会把真实工具链产出的可用模块误判为 false，且与 wasm3
 * 惰性编译语义冲突。恢复解析级校验：能完整解析即视为可实例化，
 * 函数体类型错误在首次调用时由编译层抛 RuntimeError。 */

static JSValue qjs_wasm_validate(JSContext *ctx, JSValueConst this_val, int argc, JSValueConst *argv)
{
    IM3Environment env = qjs_wasm_env(ctx);
    if (!env) {
        return JS_FALSE;
    }
    qjs_str_t view;
    if (JS_IsException(qjs_typed_array_data(ctx, argv[0], &view))) {
        /* validate 语义是返回布尔值：清掉类型探测挂起的异常 */
        if (JS_HasException(ctx)) {
            JSValue exc = JS_GetException(ctx);
            JS_FreeValue(ctx, exc);
        }
        return JS_FALSE;
    }
    IM3Module module = NULL;
    M3Result r = m3_ParseModule(env, &module, (uint8_t *)view.start, view.length);
    m3_FreeModule(module);
    return r ? JS_FALSE : JS_TRUE;
}

/* Read a LEB128 unsigned integer from buf, advancing pos */
static uint32_t qjs_wasm_read_leb128(const uint8_t *buf, size_t size, size_t *pos)
{
    uint32_t result = 0;
    int shift = 0;
    /* u32 最多 5 字节；shift >= 32 时左移是 UB，必须截断。 */
    while (*pos < size && shift < 32) {
        uint8_t byte = buf[(*pos)++];
        result |= (uint32_t)(byte & 0x7f) << shift;
        if (!(byte & 0x80)) break;
        shift += 7;
    }
    return result;
}

static JSValue qjs_wasm_module_custom_sections(JSContext *ctx, JSValueConst this_val, int argc, JSValueConst *argv)
{
    qjs_wasm_module_t *m = qjs_wasm_module_get(ctx, argv[0]);
    if (!m) return JS_EXCEPTION;

    const char *section_name = JS_ToCString(ctx, argv[1]);
    if (!section_name) return JS_EXCEPTION;
    size_t section_name_len = strlen(section_name);

    /* wasm binary: 8-byte header, then sections */
    const uint8_t *data = m->data;
    size_t size = m->size;
    size_t pos = 8; /* skip magic + version */

    JSValue result = JS_NewArray(ctx);
    if (JS_IsException(result)) {
        JS_FreeCString(ctx, section_name);
        return JS_EXCEPTION;
    }
    int count = 0;

    while (pos < size) {
        uint8_t section_id = data[pos++];
        size_t section_start = pos;
        uint32_t section_size = qjs_wasm_read_leb128(data, size, &pos);
        /* section_size 来自不可信输入：必须限制在当前数据长度内，
         * 否则后续 payload 计算会越界读取 m->data。 */
        if (section_size > size - pos) {
            break;
        }
        size_t section_end = pos + section_size;

        if (section_id == 0) {
            /* Custom section: name_len (LEB128) + name (UTF-8) + payload */
            size_t name_pos = pos;
            uint32_t name_len = qjs_wasm_read_leb128(data, size, &pos);
            if (pos <= section_end && name_len <= section_end - pos &&
                name_len == section_name_len &&
                memcmp(data + pos, section_name, name_len) == 0) {
                /* Name matches; payload is the bytes after the name */
                size_t payload_offset = pos + name_len;
                size_t payload_size = section_end - payload_offset;
                JSValue ab = JS_NewArrayBufferCopy(ctx, data + payload_offset, payload_size);
                JS_SetPropertyUint32(ctx, result, count++, ab);
            }
            pos = name_pos; /* restore to re-read for next section */
        }

        /* Move to next section */
        pos = section_end;
        (void)section_start;
    }

    JS_FreeCString(ctx, section_name);
    return result;
}

/* --- Init function list --- */

static JSValue qjs_wasm_is_func_ref(JSContext *ctx, JSValueConst this_val,
                                    int argc, JSValueConst *argv)
{
    return JS_NewBool(ctx, JS_GetOpaque(argv[0], js_wasm_func_class_id) != NULL);
}

static const JSCFunctionListEntry init_function_list[] = {
    JS_CFUNC_DEF("wasmCallFunc", 1, qjs_wasm_call_func),
    JS_CFUNC_DEF("wasmIsFuncRef", 1, qjs_wasm_is_func_ref),
    JS_CFUNC_DEF("wasmMemNew", 1, qjs_wasm_memory_new),
    JS_CFUNC_DEF("wasmInitMemory", 1, qjs_wasm_init_memory_class),
    JS_CFUNC_DEF("wasmTableNew", 2, qjs_wasm_table_new),
    JS_CFUNC_DEF("wasmTableGet", 2, qjs_wasm_table_get_wrapper),
    JS_CFUNC_DEF("wasmTableSet", 3, qjs_wasm_table_set_wrapper),
    JS_CFUNC_DEF("wasmTableKind", 1, qjs_wasm_table_kind),
    JS_CFUNC_DEF("wasmInitTable", 1, qjs_wasm_init_table_class),
    JS_CFUNC_DEF("wasmNewModule", 1, qjs_wasm_new_module),
    JS_CFUNC_DEF("wasmNewInstance", 2, qjs_wasm_new_instance),
    JS_CFUNC_DEF("wasmNewGlobal", 1, qjs_wasm_new_global),
    JS_CFUNC_DEF("wasmModuleExports", 1, qjs_wasm_module_exports),
    JS_CFUNC_DEF("wasmModuleImports", 1, qjs_wasm_module_imports),
    JS_CFUNC_DEF("wasmModuleCustomSections", 2, qjs_wasm_module_custom_sections),
    JS_CFUNC_DEF("wasmGlobalGet", 1, qjs_wasm_global_value_get),
    JS_CFUNC_DEF("wasmGlobalSet", 2, qjs_wasm_global_value_set),
    JS_CFUNC_DEF("wasmValidate", 1, qjs_wasm_validate),
};

/* --- Class definitions --- */

static JSClassDef js_wasm_memory_class = {"WebAssembly.Memory", .finalizer = finalizer_wasm_memory, .gc_mark = gc_mark_wasm_memory};
static JSClassDef js_wasm_table_class = {"WebAssembly.Table", .finalizer = finalizer_wasm_table, .gc_mark = gc_mark_wasm_table};
static JSClassDef js_wasm_func_class = {"WebAssembly.Function", .finalizer = finalizer_wasm_exported_func, .gc_mark = gc_mark_wasm_exported_func};
static JSClassDef js_wasm_module_class = {"WebAssembly.Module", .finalizer = finalizer_wasm_module, .gc_mark = gc_mark_wasm_module};
static JSClassDef js_wasm_global_class = {"WebAssembly.Global", .finalizer = finalizer_wasm_global};
static JSClassDef js_wasm_instance_class = {"WebAssembly.Instance", .finalizer = finalizer_wasm_instance, .gc_mark = gc_mark_wasm_instance};

/* --- wasm.js source (embedded) --- */

static const char* wasm_js_source =
"function bufferSourceToArrayBuffer(input){return input instanceof ArrayBuffer?input:input.buffer.slice(input.byteOffset,input.byteOffset+input.byteLength)}"
"function proto(o,c){Object.setPrototypeOf(o,c.prototype);return o}"
"function def(value,key){if(!key){key=value.name;if(!key){throw new Error('Name not specified');}}const isClass=key[0]===key[0].toUpperCase();if(isClass){Object.defineProperty(value.prototype||value,Symbol.toStringTag,{value:key,})}Object.defineProperty(globalThis,key,{value,writable:true,enumerable:!isClass,configurable:true,});return value}"
"class CompileError extends Error{constructor(message){super(message);Object.setPrototypeOf(this,CompileError.prototype)}}"
"class RuntimeError extends Error{constructor(message){super(message);Object.setPrototypeOf(this,RuntimeError.prototype)}}"
"class LinkError extends Error{constructor(message){super(message);Object.setPrototypeOf(this,LinkError.prototype)}}"
"Object.defineProperty(CompileError.prototype,'name',{value:'CompileError'});"
"Object.defineProperty(RuntimeError.prototype,'name',{value:'RuntimeError'});"
"Object.defineProperty(LinkError.prototype,'name',{value:'LinkError'});"
"function toWasmError(e){if(e&&e instanceof Error&&'wasmError'in e){switch(e.wasmError){case'CompileError':return new CompileError(e.message);case'LinkError':return new LinkError(e.message);case'RuntimeError':return new RuntimeError(e.message)}}return e}"
"const globalInternalsMap=new WeakMap();"
"class Global{constructor(descriptor,value){if(typeof descriptor!=='object'||descriptor===null)throw new TypeError('WebAssembly.Global(): Argument 0 must be a global descriptor');const type=descriptor.value;if(type!=='i32'&&type!=='i64'&&type!=='f32'&&type!=='f64'&&type!=='funcref'&&type!=='externref'&&type!=='v128')throw new TypeError('WebAssembly.Global(): Invalid value type');const mutable=Boolean(descriptor.mutable);let v=value===undefined?(type==='i64'?0n:(type==='v128'?new Uint8Array(16):(type==='funcref'||type==='externref'?null:0))):value;if(type==='i64'){if(typeof v!=='bigint')throw new TypeError('WebAssembly.Global(): i64 value must be a BigInt')}else if(type==='i32'||type==='f32'||type==='f64'){if(typeof v==='bigint')throw new TypeError('WebAssembly.Global(): value must be a Number');v=Number(v)}globalInternalsMap.set(this,{descriptor,type,mutable,value:v,opaque:null})}"
"get value(){const i=globalInternalsMap.get(this);return i.opaque?wasm.wasmGlobalGet(i.opaque):i.value}"
"set value(v){const i=globalInternalsMap.get(this);if(!i.mutable)throw new TypeError('WebAssembly.Global.set(): Cannot set value of an immutable global');if(i.type==='i64'){if(typeof v!=='bigint')throw new TypeError('WebAssembly.Global.set(): i64 value must be a BigInt')}else if(i.type==='i32'||i.type==='f32'||i.type==='f64'){if(typeof v==='bigint')throw new TypeError('WebAssembly.Global.set(): value must be a Number');v=Number(v)}if(i.opaque){wasm.wasmGlobalSet(i.opaque,v)}else{i.value=v}}"
"valueOf(){return this.value}}"
"function bindGlobal(g,opaque){const i=globalInternalsMap.get(g);if(!i)throw new Error('No internal state for Global');if(opaque!==undefined){i.opaque=opaque}else if(!i.opaque){i.opaque=wasm.wasmNewGlobal()}return i.opaque}"
"function unwrapImports(importObject={}){const result=[];for(const[moduleName,moduleImports]of Object.entries(importObject)){if(!moduleImports||typeof moduleImports!=='object')continue;for(const[name,v]of Object.entries(moduleImports)){let val;let initialValue;let kind;if(typeof v==='function'){kind='function';val=v}else if(v instanceof Global){kind='global';initialValue=v.value;val=bindGlobal(v)}else if(typeof v==='number'||typeof v==='bigint'){kind='global';initialValue=v;val=v}else if(v instanceof Memory){kind='memory';val=v}else if(v instanceof Table){kind='table';val=v}else{throw new LinkError('Unsupported import type for\"'+moduleName+'.'+name+'\"')}result.push({module:moduleName,name,kind,val,i:initialValue})}}return result}"
"function wrapExports(ex){const e=Object.create(null);for(const v of ex){if(v.kind==='function'){const fn=callFunc.bind(null,v.val);funcInternalsMap.set(fn,v.val);Object.defineProperty(fn,'name',{value:v.name});e[v.name]=fn}else if(v.kind==='global'){const g=new Global({value:v.type,mutable:v.mutable});bindGlobal(g,v.val);e[v.name]=g}else if(v.kind==='memory'){e[v.name]=proto(v.val,Memory)}else if(v.kind==='table'){e[v.name]=proto(v.val,Table)}else{throw new LinkError('Unsupported export type');}}return Object.freeze(e)}"
"const instanceInternalsMap=new WeakMap();"
"class Instance{constructor(moduleObject,importObject){const modInternal=moduleInternalsMap.get(moduleObject);if(!modInternal)throw new TypeError('Argument 0 must be a WebAssembly.Module');let opaque,exp;try{[opaque,exp]=wasm.wasmNewInstance(modInternal.opaque,unwrapImports(importObject),)}catch(err){throw toWasmError(err)}instanceInternalsMap.set(this,{module:moduleObject,opaque});this.exports=wrapExports(exp)}}"
/* funcref 双向适配：JS API 层对外暴露 callFunc.bind 的函数，
 * C 层只识别 WebAssembly.Function opaque；传参时解包、返回时重新包装。 */
"function wrapFuncRef(v){if(v&&wasm.wasmIsFuncRef(v)){const fn=callFunc.bind(null,v);funcInternalsMap.set(fn,v);return fn}return v}"
"function callFunc(func,...args){try{const mapped=args.map(a=>{const v=funcInternalsMap.get(a);return v===undefined?a:v});const r=wasm.wasmCallFunc(func,...mapped);if(Array.isArray(r))return r.map(wrapFuncRef);return wrapFuncRef(r)}catch(err){throw toWasmError(err);}}"
"class Memory{constructor(descriptor){return proto(wasm.wasmMemNew(descriptor),Memory)}}"
"wasm.wasmInitMemory(Memory);"
"const moduleInternalsMap=new WeakMap();"
"class Module{constructor(bytes){const buffer=bufferSourceToArrayBuffer(bytes);let opaque;try{opaque=wasm.wasmNewModule(buffer)}catch(err){throw toWasmError(err)}moduleInternalsMap.set(this,{buffer,opaque,})}"
"static customSections(moduleObject,sectionName){const i=moduleInternalsMap.get(moduleObject);if(!i)throw new TypeError('Argument 0 must be a WebAssembly.Module');if(typeof sectionName!=='string')throw new TypeError('Argument 1 must be a string');return wasm.wasmModuleCustomSections(i.opaque,sectionName)}"
"static exports(moduleObject){const i=moduleInternalsMap.get(moduleObject);if(!i)throw new TypeError('Argument 0 must be a WebAssembly.Module');return wasm.wasmModuleExports(i.opaque)}"
"static imports(moduleObject){const i=moduleInternalsMap.get(moduleObject);if(!i)throw new TypeError('Argument 0 must be a WebAssembly.Module');return wasm.wasmModuleImports(i.opaque)}}"
"Object.defineProperty(Module.prototype,Symbol.toStringTag,{value:'WebAssembly.Module'});"
"Object.defineProperty(Instance.prototype,Symbol.toStringTag,{value:'WebAssembly.Instance'});"
"Object.defineProperty(Memory.prototype,Symbol.toStringTag,{value:'WebAssembly.Memory'});"
"Object.defineProperty(Global.prototype,Symbol.toStringTag,{value:'WebAssembly.Global'});"
"class Table{constructor(descriptor,value){return proto(wasm.wasmTableNew(descriptor,value),Table)}}"
"Object.defineProperty(Table.prototype,Symbol.toStringTag,{value:'WebAssembly.Table'});"
"wasm.wasmInitTable(Table);"
/* funcInternalsMap 需在 callFunc 之前声明，供参数解包与返回值包装共享 */
"const funcInternalsMap=new WeakMap();"
"Object.defineProperty(Table.prototype,'get',{value:function(index){const v=wasm.wasmTableGet(this,index);if(wasm.wasmTableKind(this)===1)return v;if(!v)return null;return wrapFuncRef(v)},writable:true,configurable:true,enumerable:true,});"
"Object.defineProperty(Table.prototype,'set',{value:function(index,value){const v=value===null||value===undefined?value:funcInternalsMap.get(value);return wasm.wasmTableSet(this,index,v===undefined?value:v)},writable:true,configurable:true,enumerable:true,});"
"async function compile(bytes){return new Module(bytes)}"
"async function compileStreaming(source){const res=await source;if(!(res instanceof Response))throw new TypeError('WebAssembly.compileStreaming requires a Response object or a promise resolving to one');if(!res.ok)throw new TypeError('WebAssembly.compileStreaming failed: HTTP status code '+res.status);const ct=res.headers&&typeof res.headers.get==='function'?res.headers.get('content-type'):null;if(!ct||String(ct).trim().toLowerCase()!=='application/wasm')throw new TypeError('WebAssembly.compileStreaming requires content type application/wasm, got '+ct);const buf=await res.arrayBuffer();return compile(buf)}"
"function instantiate(bytes,importObject){if(bytes instanceof Module){return new Instance(bytes,importObject)}return instantiateAsync(bytes,importObject)}"
"async function instantiateAsync(bytes,importObject){const m=await compile(bytes);const instance=new Instance(m,importObject);return{module:m,instance}}"
"async function instantiateStreaming(source,importObject){const m=await compileStreaming(source);const instance=await instantiate(m,importObject);return{module:m,instance}}"
"function validate(bytes){const buffer=bufferSourceToArrayBuffer(bytes);return wasm.wasmValidate(buffer)}"
"const WebAssembly={Module,Instance,Memory,Table,Global,CompileError,RuntimeError,LinkError,compile,compileStreaming,instantiate,instantiateStreaming,validate,};def(WebAssembly,'WebAssembly');"
;

/* --- Public API: Setup WebAssembly（由 qjs_ext_install_all 调用） --- */

void qjs__mod_wasm_init(JSContext *ctx, JSValueConst ns) {
  (void) ns;
  JSRuntime* jsrt = JS_GetRuntime(ctx);

  if (!qjs_wasm_env(ctx)) {
    return;
  }

  // Register all WebAssembly classes (qjs_ultra static class IDs)
  JS_NewClass(jsrt, js_wasm_memory_class_id, &js_wasm_memory_class);
  JS_NewClass(jsrt, js_wasm_table_class_id, &js_wasm_table_class);
  JS_NewClass(jsrt, js_wasm_func_class_id, &js_wasm_func_class);
  JS_NewClass(jsrt, js_wasm_module_class_id, &js_wasm_module_class);
  JS_NewClass(jsrt, js_wasm_global_class_id, &js_wasm_global_class);
  JS_NewClass(jsrt, js_wasm_instance_class_id, &js_wasm_instance_class);

  // Create the native `wasm` object with C functions.
  //
  // This object is NOT exposed on globalThis (the non-standard `globalThis.wasm`
  // alias has been removed for spec compliance). Instead, the embedded wasm.js
  // source is wrapped in an IIFE `(function(wasm){ ... })` and invoked with
  // `wasm_obj` as the argument, so the native bindings are available to the
  // JS layer as a closure parameter without polluting the global scope.
  // Only the standard `globalThis.WebAssembly` is exported (by the `def()`
  // helper inside wasm.js).
  JSValue wasm_obj = JS_NewObjectProto(ctx, JS_NULL);
  JS_SetPropertyFunctionList(ctx, wasm_obj, init_function_list, countof(init_function_list));

  static const char iife_prefix[] = "(function(wasm){";
  static const char iife_suffix[] = "})";
  size_t source_len = strlen(wasm_js_source);
  size_t wrapped_len = sizeof(iife_prefix) - 1 + source_len + sizeof(iife_suffix) - 1 + 1;
  char* wrapped_source = (char*)malloc(wrapped_len);
  if (!wrapped_source) {
    JS_FreeValue(ctx, wasm_obj);
    return;
  }
  char* p = wrapped_source;
  memcpy(p, iife_prefix, sizeof(iife_prefix) - 1);
  p += sizeof(iife_prefix) - 1;
  memcpy(p, wasm_js_source, source_len);
  p += source_len;
  memcpy(p, iife_suffix, sizeof(iife_suffix) - 1);
  p += sizeof(iife_suffix) - 1;
  *p = '\0';

  JSValue iife_fn = JS_Eval(ctx, wrapped_source, wrapped_len - 1, "<wasm.js>", JS_EVAL_TYPE_GLOBAL);
  free(wrapped_source);

  if (JS_IsException(iife_fn)) {
    JSValue err = JS_GetException(ctx);
    if (!JS_IsNull(err) && !JS_IsUndefined(err)) {
      const char* str = JS_ToCString(ctx, err);
      if (str) JS_FreeCString(ctx, str);
    }
    JS_FreeValue(ctx, err);
    JS_FreeValue(ctx, wasm_obj);
    return;
  }

  JSValue call_args[1] = {wasm_obj};
  JSValue result = JS_Call(ctx, iife_fn, JS_UNDEFINED, 1, call_args);
  JS_FreeValue(ctx, iife_fn);
  JS_FreeValue(ctx, wasm_obj);

  if (JS_IsException(result)) {
    JSValue err = JS_GetException(ctx);
    if (!JS_IsNull(err) && !JS_IsUndefined(err)) {
      const char* str = JS_ToCString(ctx, err);
      if (str) JS_FreeCString(ctx, str);
    }
    JS_FreeValue(ctx, err);
  }
  JS_FreeValue(ctx, result);
}
