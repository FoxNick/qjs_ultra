# Android App 对接指南（spider 异步适配版）

> 本文是 App 侧接入本引擎的**唯一入口文档**。Dart/Flutter 包（`lib/`、`README.md`）是上游合并线，与本指南无关，保持不动。
>
> 所有接口都在 `com.whl.quickjs.spider` 包下；生产链路统一走 L3 单一异步内核（真并发、无悬挂、close 可靠收敛）。

## 1. 依赖与加载

- so：`libquickjs-android-wrapper.so`（JNI 层：`native/cpp/quickjs_isolate_jni.cpp` + `quickjs_interrupt.cpp` + `wrapper-android/src/main/cpp/quickjs_android.cpp`）。
- 加载入口：`QuickJSLoader.init()`（`System.loadLibrary("quickjs-android-wrapper")`）。可在 `androidx.startup` 的 Initializer 中调用一次。

```java
com.whl.quickjs.android.QuickJSLoader.init();
```

## 2. 启动引擎（单例，常驻）

```java
// 默认宿主函数（Global/Local，逻辑对齐原版同步框架）
Startup startup = new Startup();

// 或：追加/覆盖 App 自己的 @Function 宿主对象（同名覆盖、新名追加，子 context 自动继承）
Startup startup = new Startup(new Object[]{ new MyHostFunctions() });
```

`Startup` 持有唯一引擎实例；一个 App 通常只建一个，全局复用。

## 3. 创建源实例并调用

一个源 = 一个 `Spider` = 一个独立子 context（按 `key` + `api` 区分 cat / drpy 源）：

```java
Spider sp = startup.spider(key, api);   // key: 源标识；api: 源 JS 源码路径/内容
```

### 3.1 推荐：异步接口（返回 `CompletableFuture`）

多源并发搜索请**务必用异步接口**，并用 `allOf` 汇聚（耗时从各源之和降到最慢单源）：

```java
// 单源
sp.searchContentAsync(k, false).thenAccept(json -> { /* 处理结果 */ });

// 多源并发搜索
List<CompletableFuture<String>> fs = sources.stream()
    .map(s -> startup.spider(s.key, s.api).searchContentAsync(k, false))
    .collect(Collectors.toList());
CompletableFuture.allOf(fs.toArray(new CompletableFuture[0]))
    .thenApply(v -> fs.stream().map(CompletableFuture::join).collect(Collectors.toList()))
    .thenAccept(results -> { /* N 个源的搜索结果 */ });
```

全部异步方法（`*Async`）：

| 方法 | 说明 |
|---|---|
| `initAsync(extend)` | 初始化（drpy 源幂等空返回） |
| `homeContentAsync(filter)` / `homeVideoContentAsync()` | 首页 / 首页视频 |
| `categoryContentAsync(tid, pg, filter, extend)` | 分类分页 |
| `detailContentAsync(ids)` | 详情（取 ids[0]） |
| `searchContentAsync(k, quick)` / `searchContentAsync(k, quick, pg)` | 搜索 |
| `playerContentAsync(flag, id, vipFlags)` | 播放解析 |
| `actionAsync(action)` | 交互动作 |
| `proxyAsync(params)` | 代理请求（返回 JSON 数组字符串） |

### 3.2 兼容：同步接口（阻塞等待，对齐 catvod 原版签名）

`init` / `homeContent` / `homeVideoContent` / `categoryContent` / `detailContent` / `searchContent` / `playerContent` / `action` 是对应 `*Async` 的阻塞壳（内部 `future.get()`）。**仅**在必须匹配同步调用点时使用；业务主链优先异步，避免阻塞 UI 线程。

## 4. 错误处理

- 异步接口：失败走 `CompletableFuture` 的 `completeExceptionally`，在 `exceptionally`/`whenComplete` 捕获。
- 同步接口：JS 错误以带 `name/message/stack` 的 `QuickJSException` 抛出（含源码行列）。
- 结构化诊断：`engine.lastError()`（最近一次错误 `JsErrorReport`），`engine.clearLastError()` 复位。

```java
sp.searchContentAsync(k, false)
  .exceptionally(t -> { log(t); return "[]"; });
```

## 5. 释放（生命周期）

```java
sp.close();        // 释放单个源的子 context（幂等）
startup.close();   // 关闭引擎：停协调线程、收敛在途事务、释放所有句柄/isolate（幂等、无悬挂）
```

close 期间在途的 `CompletableFuture` 会以 `IllegalStateException("engine closed")` 确定收敛，不会永久悬挂。

## 6. 底层能力（通常无需直接调用）

`engine()` 暴露 `QuickJsEngine`，供高阶场景直接操作：`submitRefTx(...)` / `submitBodyTx(...)`（L3 事务入口，返回 `CompletableFuture`）、`createSourceContext()` / `destroySourceContext(ctx)`、`evaluate(ctx, script, file)` / `evaluateModule(...)`、`isolate()` / `moduleLoader()` / `lock()`。
App 常规对接**只需第 2、3、5 节**，无需触碰这一层。

## 7. 从旧版迁移

本版本已删除 L1 异步 API（`callAsync` / `callAsyncInline` / `callAsyncFuture` / `submitFuture` 等）。若旧代码引用了这些名字，改法：

- App 业务调用 → 用 `Spider` 的 `*Async` 方法（推荐）或同步壳；
- 直接求值任意 JS body → `engine.submitBodyTx(ctx, body, tag, timeoutMs)`（返回 `CompletableFuture`）；
- 句柄式方法调用 → `engine.submitRefTx(ctx, objExpr, method, argsSupplier, timeoutMs)`。

所有 L3 入口都返回 `CompletableFuture`，语义一致、共用同一事件循环。
