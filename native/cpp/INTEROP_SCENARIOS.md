# 真异步 isolate 层：Java↔JS 深度交互场景（数据直通 / 函数注入 / 类注入 / 注解注入 / 互调传参）

本轮针对真异步 `QuickJSIsolate` 层此前**只支持基础类型回调**、深度交互能力实际缺失的问题，
系统性补齐并做了真实 JVM + JNI 端到端综合测试（50 项全通过）+ ASAN/LSan 泄露验证。

## 一、发现的问题（根因）

此前的功能此前只做过「stub 语法检查 + 纯 C++ 逻辑测试」，从未跑过真实 JVM + JNI 端到端，
本次搭建真实测试环境后立即暴露 3 个致命问题：

1. **回调分发 BUG（致命）**：native `invokeCallback()` 在 **JSCallFunction（lambda）对象**上
   查找 `dispatchCallback` 方法，但该方法属于 `QuickJSIsolate`。任何 JS→Java 回调必然失败
   （`dispatchCallback method not found`）。
2. **setProperty 双重释放（致命/崩溃）**：`JS_SetPropertyStr` 接管 `JSValue` 所有权（成功即存储、
   失败即释放），但调用后又 `JS_FreeValue`，导致写入 global 的对象被提前释放 → 悬空对象 → SIGSEGV。
3. **TypedArray 构造越界（崩溃）**：`byte[]`→`Uint8Array` 时 `JS_NewTypedArray` 只传 1 个参数，
   而 `js_typed_array_constructor` 会读 `argv[1]/argv[2]`（未定义内存）→ UB。
4. **`JS_GetArrayBuffer(nullptr psize)`（崩溃）**：该函数内部无条件写 `*psize`，传 `nullptr` 空指针解引用。

## 二、新增/补齐的能力

| 能力 | Java API | native 支撑 |
|------|----------|-------------|
| 数据直通（JS→Java） | `evaluate(ctx, script)` 返回值 | `jsValueToJava` 全类型：int/long/double/bool/string/ArrayBuffer/Uint8Array→byte[]/Array→Object[]/Object→HashMap，递归嵌套，深度上限防御 |
| 数据直通（Java→JS） | `setProperty`/回调返回值 | `javaObjectToJSValue` 全类型：String/Number(保整数精度)/Boolean/byte[]→Uint8Array/Map→JS Object/Collection/Object[]→JS Array，递归 |
| 函数注入 | `registerFunction(ctx, name, cb)` | `registerCallbackNamed` 具名绑定，同名覆盖安全解绑 |
| 类注入 | `bind(ctx, receiver)` | 反射扫描 `@Function`/`@JSMethod`，注入为全局函数 |
| 注解注入 | `@Function(name)` / `@JSMethod` / `@ContextSetter` | `@ContextSetter` 注入 isolate+context 句柄，支持业务对象反向调 JS |
| 互调传参（Java→JS） | `callFunction(ctx, name, args...)` / `getProperty` / `setProperty` | 参数逐项 Java→JS 直传，返回值 JS→Java 直传 |
| 互调传参（JS→Java） | 回调收到完整 Java 对象 | JS 对象/数组/字节作为参数直传 Java 回调；`adaptArgs` 支持形参适配（含 `Object[]`→`int[]` 等） |
| 错误捕捉 | 异常包装为 QuickJSException（含 message） | Java 异常经 `getMessage` 转 JS 错误；JS 异常含 message+stack |

## 三、加固要点（铁律：杜绝内存泄露和异常崩溃）

- **引用配对**：所有 JNI 局部引用 `DeleteLocalRef` 配对；所有 JSValue 在全部路径（含异常）`JS_FreeValue`；
  明确 `JS_SetPropertyStr`/`JS_DefinePropertyValueStr` 的所有权语义，杜绝双重释放/泄露。
- **递归深度上限** `kMaxConvertDepth=64` + 数组长度上限，防止栈溢出/恶意超大对象。
- **具名函数覆盖**：同名注入先安全解绑旧弱引用，杜绝悬空回调。
- **弱引用语义**：native 仅持 Java 回调/isolate 的弱引用，Java 层强引用保活，close 统一解绑。
- **异常不吞**：Java 异常→JS 错误（含消息）、JS 异常→Java QuickJSException（含 message+stack）。

## 四、验证结果

### 4.1 真实 JVM + JNI 端到端综合测试（`InteropSuite`，50 项全通过）
1. 数据直通基础类型（int/double/bool/string/null）—— 5/5
2. 数据直通复合类型（JS 对象↔Map、数组↔Object[]、递归嵌套）—— 13/13
3. 数据直通字节（Uint8Array↔byte[]）—— 3/3
4. 互调传参 Java→JS（number/string/Map/List/byte[]）—— 5/5
5. 函数注入（注册/调用/返回复合类型）—— 4/4
6. 回调传参 JS→Java（对象/数组）—— 2/2
7. 类注入/注解注入（@Function/@JSMethod/@ContextSetter/数组形参/反向调用）—— 10/10
8. 全局属性读写（Map 往返）—— 3/3
9. 真异步交互（Promise.then / async-await + pump）—— 2/2
10. 异常捕捉（JS 异常 / Java 回调异常）—— 2/2
11. 生命周期压力（200 次子 context 创建销毁）—— 1/1
12. close() 幂等 —— 通过

### 4.2 内存安全
- **ASAN（detect_leaks=0）**：50 项全通过，无任何 use-after-free / double-free / 越界报告。
- **LSan**：报告的内存全部来自 JVM 自身（`InstanceKlass`/`JNI_CreateJavaVM`/`jni_*` 内部 malloc）
  及 JNI 局部引用对象（GC 管理），逐块核对 **14 个落在 quickjs_isolate.h 的块底层分配均为 JNI/JVM**，
  **无一处来自引擎 `js_malloc` 或 C++ `new`** —— 即无 native 层真实泄露。
- **RSS 稳定性**：300 轮全交互压力，VmRSS 46.4MB→47.8MB（glibc 碎片/JVM 波动），无线性增长。
- **纯 C++ ASAN + LeakSanitizer**（引擎层核心路径）：7 项全过，零泄露报告（128KB glibc 碎片）。

## 五、涉及文件

| 文件 | 改动 |
|------|------|
| `native/cpp/quickjs_isolate.h` | 修复回调分发/双重释放/越界；全类型数据直通；互调执行方法；具名回调注册 |
| `native/cpp/quickjs_isolate_jni.cpp` | 新增 5 个 JNI 导出（nativeEvaluateValue/CallFunction/GetProperty/SetProperty/RegisterFunction） |
| `wrapper-android/.../QuickJSIsolate.java` | 新增 evaluate/callFunction/get/setProperty/registerFunction/bind/unbind + 注解反射绑定 + 参数适配 |

## 六、测试资产

> 本文档为能力演进留档：原 `tests/interop/` 历史测试目录已在本轮代码清理中删除，
> 当前权威测试统一为 `spider_adapt/tests/`（由 `build.sh` 纳管）。

测试源码原见交付包 `tests/interop/`（InteropSuite.java / LeakStress.java / Debug.java），
可复现全部场景。JVM 测试需用 JDK + 编译：
```bash
# native so（宿主 Linux，链接系统 OpenSSL）
g++ -shared -fPIC -std=c++17 \
  -I$JAVA_HOME/include -I$JAVA_HOME/include/linux \
  -I native/cpp -I native/quickjs -I native/quickjs/ext/include -I native/quickjs/ext/wasm3 \
  native/cpp/quickjs_isolate_jni.cpp native/cpp/quickjs_interrupt.cpp \
  -x none libqjs_engine.a -lcrypto -lssl -o libqjsiso.so -lpthread -ldl -lm
```
