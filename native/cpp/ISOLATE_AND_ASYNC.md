# 父子上下文（isolate）与事件循环真异步改造

> **历史文档**：本文记录早期 C/Java 层异步改造（含已删除的 `hasPendingJobs` 提示位、
> 旧 `QuickJSWrapper` 类名），部分 API 已演进。当前权威说明见
> `docs/true-async-l1l2l3-report.md`（L1/L2/L3 真异步内核）与
> `docs/app-integration-guide.md`（App 对接）。

参考 nordstjernen-web 的 realm 模型（一个 JSRuntime + 主 realm + 子 realm，
事件循环 tick 驱动 `JS_ExecutePendingJob`），对 qjs_ultra 的 C 业务层与 Java
业务层做了**增量、非破坏性**改造。原有 `evaluate`/`call` 等同步 API 完全保留。

## 改造前的「伪异步」

`QuickJSWrapper::call/evaluate` 在每次调用后同步执行 `executePendingJobLoop()`
把微任务全部泵空，并把 Promise 直接 unwrap 成结果返回。这意味着：

- Promise 里依赖宿主回调（`fetch`/定时器/网络）的部分无法真正挂起；
- JS 线程被同步阻塞，无法在等待期间处理其他事件；
- 一个 wrapper 独占 `JS_SetRuntimeOpaque(runtime, this)`，无法表达多 realm。

## 改造内容

### C 业务层（native/cpp）

| 文件 | 作用 |
|---|---|
| `quickjs_isolate.h` | `QuickJSIsolate`：一个 JSRuntime + 主 Context + 子 Context 集合；`JS_SetContextOpaque` 关联各自 `IsolateContext` 元数据（解决 runtime opaque 单绑定）；`pumpJobs()` 事件循环单步 |
| `quickjs_isolate_jni.cpp` | JNI 桥：`nativeCreate` / `nativeCreateSubContext` / `nativePumpJobs` / `nativeEvaluateAsync` / `nativeDestroy`；IsolateTable 句柄表 |
| `wrapper-android/src/main/CMakeLists.txt` | 将 `quickjs_isolate_jni.cpp` 纳入 `jni_src` |

关键点：
- 子 context 用 `JS_NewContext(rt)` 在同一 runtime 上创建，共享中断/内存/模块加载配置，
  但 global 独立（父子上下文语义，与 QuickJS realm 一致）。
- `evaluateAsync` 只做 `JS_Eval`，**不**泵 job；返回 Promise 保持 pending，
  由宿主事件循环后续 `pumpJobs` 驱动。
- `pumpJobs` 每次执行至多 maxJobs 个 `JS_ExecutePendingJob`，返回执行数；
  jobCtx 的 opaque 提示对应 context 可能有 Promise settle，可据此回调 Java。

### Java 业务层（wrapper-android）

| 文件 | 作用 |
|---|---|
| `QuickJSIsolate.java` | `new QuickJSIsolate()` 独立运行时；`createSubContext()`；`evaluateAsync()`；`pumpEventLoop(ctx[,maxJobs])`；`hasPendingJobs()`；`close()` |

native 库加载沿用既有约定（`QuickJSLoader.init()` 或 `System.loadLibrary`），
此类不重复加载，避免破坏现有初始化流程。

## 真异步使用范式

```java
QuickJSIsolate iso = new QuickJSIsolate();
long child = iso.createSubContext();
// 脚本注册宿主回调并返回 pending Promise
iso.evaluateAsync(child, "new Promise(r => globalThis.resolve = r).then(v => globalThis.result = v)", "async.js");
// 宿主在自己的事件循环（Handler / Executor）里驱动，而非同步等待
while (iso.hasPendingJobs()) {
    iso.pumpEventLoop(child);
}
```

对比旧接口：旧接口在 `evaluate()` 内同步泵空并返回结果（伪异步）；新接口把
「驱动事件循环」的职责交给宿主，Promise 可在任意后续 tick 中完成，实现真异步。

## 验证

- C++ JNI 层：`g++ -fsyntax-only` 通过（含 JDK jni.h）。
- Java 层：`javac` 通过。
- 核心逻辑单元测试（`/tmp/test_isolate.cpp`）：主/子 context 共享 runtime、global 独立、
  Promise pending → 宿主 `resolve(42)` → `pumpJobs` 驱动 then → 结果 42、队列归零。
  全部通过。
