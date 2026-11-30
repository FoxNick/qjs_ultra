# 真异步 isolate 加固：错误捕捉 / 异常 / 销毁 / 超时 / Java 深度交互

> 本轮针对父子上下文真异步模式做生产级加固，铁律：**杜绝内存泄露与异常崩溃**。
> 复用同步框架（`quickjs_wrapper.cpp` / `quickjs_handle.h`）与 nordstjernen-web
> 业务层的成熟范式。所有改动经 ASAN + 压力测试验证。

## 一、审查发现的致命风险（加固前）

| # | 风险 | 后果 |
|---|------|------|
| 1 | `IsolateContext.javaContext` 存 JNI 全局引用，析构从未 `DeleteGlobalRef` | **每次创建永久泄露** Java 对象 |
| 2 | 析构可能在非创建线程，无有效 JNIEnv | 释放全局引用时崩溃 |
| 3 | 析构无 `alive/activeCalls` 屏障 | 与 `pumpJobs` 并发时 use-after-free |
| 4 | `hasPendingJobs` 提示位只置不清 | Java `while(hasPendingJobs())` **死循环** |
| 5 | `JS_ExecutePendingJob` 返回 -1 时异常未取出/释放 | 异常对象堆积，context 状态污染 |
| 6 | `contextHandle` 直接 `reinterpret_cast`，无归属校验 | 传野指针导致崩溃 |
| 7 | 完全没有超时/中断；无 Promise rejection 追踪 | 死循环无法停止，未拒绝异常被吞 |
| 8 | `GetStringUTFChars` 失败未检查、JNI 局部引用未释放 | OOM 崩溃 / 局部引用表溢出 |

## 二、加固实现

### 1. 生命周期与并发（对齐 `QuickJSHandleTable`）
- `shared_ptr` 句柄表 + `acquire()` 强引用消除 TOCTOU；
- `IsolateCallGuard`（RAII `beginCall/endCall`）+ `alive` 原子标志 + `destroyCv`
  析构屏障：销毁先中断、标记、等待所有活动调用退出后才释放 JS/JNI 资源；
- 销毁幂等（`nativeDestroy` 表项擦除 + Java `close()` 同步置位）。

### 2. 错误捕捉与异常转换（复用同步框架）
- 新增 `quickjs_async_jni_util.h`：`getJSException()` 提取 message/stack/name，
  触发 JS 全局 `onError/onerror`，**所有 JSValue 与 CString 配对释放**；
- `throwJSException` / `throwJSInterruptedException` 带完整的 FindClass/GetMethodID/
  NewStringUTF/NewObject 失败兜底（OOM 不崩溃）；
- 中断与超时统一抛 `QuickJSInterruptedException`，脚本错误抛 `QuickJSException`（含 stack）。

### 3. 上下文销毁
- 新增 `destroySubContext()`：单独销毁子 context，连带解绑其 Java 回调、
  释放其 pending promise / rejection 记录；主 context 不可单独销毁；
- 逆序释放子 context → 主 context → interrupt → runtime；
- Java `close()` 先 `requestInterrupt` 再解绑回调再 `nativeDestroy`。

### 4. 超时中断（复用 `quickjs_interrupt`）
- isolate `init()` 安装 runtime 级 `qjs_interrupt_install`；
- `setEvaluationTimeout(ms)` / `requestInterrupt()`（跨线程安全，仅置 atomic 标志）；
- 每次 `evaluateAsync` / `pumpJobs` 前 `prepareExecution()` 校准栈基线 + 重置 deadline；
- 死循环/长任务可被中断，中断后 context 可继续复用。

### 5. Java 深度交互
- `registerCallback(ctx, JSCallFunction)`：JS global 注入 `hostCallback_<id>`（C 函数）；
  JS→Java 参数转为基础类型，返回值支持基础类型与 `PendingPromise`（异步完成）；
- **native 只持有 Java 对象弱全局引用**（`jweak`），Java 侧 `callbacks` Map 强持有，
  `close()` 统一解绑——打破 `Java↔native` 强引用环，杜绝悬空回调；
- `PendingPromise`：Java 主动发起异步操作，跨线程 `resolve/reject` 只入队，
  实际 resolver 在 `pumpJobs` 的 JS 线程执行（线程安全）；
- Java 回调重入 native 由 `recursive_mutex execMutex_` 串行化保护。

### 6. Promise rejection 追踪
- 引擎 `JS_SetHostPromiseRejectionTracker` 回调写入有界队列（上限 64）；
- `reason`/`promise` 均 `JS_DupValue` 独立管理，按 Promise 身份匹配删除；
- `pumpJobs` 末尾检查未处理拒绝并抛 Java 异常。

## 三、关键引擎级修复（P0 泄露）

**问题**：`ext/quickjs_ext.cpp::qjs_ext_install_all()` 在**每个 `JS_NewContext`** 时调用，
每次 `m3_NewEnvironment()` 覆盖 `rt->ext_data` 而不释放旧值。父子上下文模式
（一个 runtime 多 context）会泄露 N-1 个 wasm3 环境。

**修复**：创建前先 `qjs_ext_get_data(rt)`，已有 env 则复用，确保一个 runtime 只有一个 env，
由 `JS_FreeRuntime → qjs_ext_free` 统一释放。此修复位于 `ext/quickjs_ext.cpp:66-78`。

## 四、验证结果

- **加固后压力测试**（`/tmp/test_isolate_hardened.cpp`，7 项）：
  创建/父子隔离、错误捕捉、超时中断、Promise 驱动、rejection 追踪、
  200 次创建销毁泄露检测、50 次异常路径销毁 —— **全部 PASS**；
- **ASAN + LeakSanitizer**：修复前每个 runtime 泄露 1 个 wasm env；
  修复后 **零泄露报告**；
- **回归**：regexp / Intl / Temporal / atod / 数组 watchdog 补丁全部 OK；
- **语法**：C++ JNI 层、Java 层（stub 编译）均通过；JNI 方法名与 Java native 声明匹配。

## 五、交付文件

| 文件 | 作用 |
|------|------|
| `native/cpp/quickjs_async_jni_util.h`（新增） | 异常转换 / JniEnvGuard / 错误结构 |
| `native/cpp/quickjs_isolate.h`（重写） | 加固的核心 isolate 类 |
| `native/cpp/quickjs_isolate_jni.cpp`（重写） | 加固的 JNI 桥 |
| `wrapper-android/.../QuickJSIsolate.java`（重写） | 加固的 Java API（含 PendingPromise） |
| `native/quickjs/ext/quickjs_ext.cpp`（P0 修复） | wasm env 复用，杜绝多 context 泄露 |
