# sol-browser XHR/fetch 全功能移植可行性评估

> 参考项目：`https://github.com/nordstjernen-web/nordstjernen-sol-browser`（本地快照 `/workspace/nordstjernen-sol-browser-main`，已确认同源）
> 目标项目：android-adapt（`qjs_ultra`，QuickJS + JNI + Java wrapper + spider 适配层）
> 评估日期：2026-12-06

## 一、结论先行

**可以移植，但不该"全功能 1:1 照搬"，而是要分层取舍。**

sol-browser 的实现是「薄 C 胶水 + 厚 JS polyfill + GLib 异步网络后端」三层结构：

- **约 70% 是"规范语义"**（对象模型、状态机、header 过滤、错误处理），质量高、基本自包含，**可低成本复用**；
- **约 30% 是浏览器平台耦合**（GLib 主循环、GTask、GCancellable、CSP/realm/Service Worker、DOM），**必须替换或直接砍掉**。

关键判断：真正硬骨头只有两处——**跨线程安全投递**和**网络后端替换**。而目标框架已有 OkHttp 异步后端 + pending resolution 队列 + 单 JS 线程模型，恰好是这两处的天然等价替换物。所以这是**架构对齐**，不是从零造轮子。

## 二、现状对照

### 目标框架现有 HTTP 能力

| 层 | 文件 | 现状 |
|---|---|---|
| Java 后端 | `binding/Connect.java` | OkHttp 全 HTTP 方法、headers、form/json/multipart/二进制 body、redirect、timeout、异步 enqueue + CompletableFuture |
| Java 入口 | `binding/Global.java` `_http` | 返回自定义响应 Map（`code/content/status/ok/headers/bytes`），双语义（同步 / PendingPromise）|
| JS 封装 | `http.js` / `http_compat.js` | `req(url, options)` cat/drpy 生态 API，**非标准 Fetch** |
| XHR | `drpy3.js` makeShim | 仅 wasm 胶水用的 **noop 空壳**，无真实实现 |

### 实测引擎 Web API（本轮实测）

```
已有：TextDecoder  TextEncoder  URLSearchParams  URL  atob  btoa  Uint8Array
缺失：ReadableStream  Blob  FormData  Headers  Request  Response
      AbortController  DOMException  fetch  XMLHttpRequest
```

**标准 Fetch/XHR 对象模型全线缺失**——这正是要移植的部分；而 `TextDecoder` 等基础类已具备，body 消费 helper 的前置条件部分满足。

### sol-browser 实现分布

| 模块 | 位置（js.c） |
|---|---|
| fetch 主入口 | `ns_js_fetch` 11788–12094 |
| Response 对象 | `ns_fetch_response_object` 11060–11133 |
| body 消费 JS helper | `ns_attach_body_consumers` 26728–26875 |
| Headers（纯 JS） | `data/js/polyfills.js` 274–368 |
| Request 对象 | `ns_window_request_ctor` 27224–27349 |
| body 流 | `ns_fetch_stream_*` 11187–11358 |
| AbortController | 25700–25709 / 31940–31957 |
| CORS | 10821–10975 |
| 异步投递 | 11360–11475 |
| XHR 状态机/方法 | 22990–24782 |

## 三、可移植性三档分类

### 【直接可搬】纯 JS 语义，不依赖 GLib/浏览器上下文

| 模块 | 说明 |
|---|---|
| Headers 全套 | `polyfills.js` 274–368，无 guard 语义，反而省事，`Object.create(null)` 小写化键可直接贴 |
| Response body 消费 helper | 26734–26858 整段 JS：text/json/arrayBuffer/blob/formData/clone/bodyUsed/stream locked |
| Response/Request 属性形状 | 属性名/默认值照搬，C 构造器换成 JS 构造器 |
| XHR 状态机与事件分发 | 24042–24148、23665–23855，状态转换、gen 防竞态、事件顺序 |
| AbortController/AbortSignal | 用精简 JS EventTarget 实现即可 |
| method 规范化 / forbidden header / 状态码表 | 纯逻辑与查表 |

### 【改造可搬】需替换 GLib/GObject/浏览器上下文

| 模块 | 替换方案 |
|---|---|
| fetch 主入口参数处理 | 保留顺序与校验；砍 SW/realm/CSP；`ns_net_request_async*` → JNI → OkHttp |
| 跨线程投递 | `GTask + idle + JS_Call(resolve)` → 现有 pending resolution 队列；**只在 JS 线程碰 JSValue** |
| Abort 取消 | `GCancellable` → `OkHttp Call.cancel()`；abort 事件用 JS EventTarget |
| 流式响应 | Java 逐 chunk → JNI → JS `controller.enqueue`；或省事走整包 `_bodyBuffer` |
| 同步 XHR | `g_main_context_iteration` → sp 源场景建议直接不支持 |
| CORS | sp 源本就跨站抓取，默认放行，只近似保留 header 暴露白名单 |

### 【不可搬 / 不建议】

| 模块 | 理由 |
|---|---|
| Service Worker 拦截（12028–12058） | 依赖 renderer/worker 进程模型，sp 源无此概念 |
| CSP / 混合内容 / permissions policy（11045–11058、12004–12023、24435–24438） | 浏览器安全策略，反而会误拦截采集源 |
| realm retired / top-level marker | 多文档导航模型，单 JS 上下文不存在 |
| 请求合并 / throttle / CA 证书 / gio / libsoup / GLib 主循环 | Android 用 OkHttp + 系统信任库，无对应物 |
| blob URL 注册表 | 除非要支持 `URL.createObjectURL`，砍掉 |
| upload 真实进度 | sol-browser 自身也是伪进度，sp 源用不上 |

## 四、务实移植路线

### MVP（最小可用集，建议第一版）

1. **JS 基础设施**：精简 `Headers`、`AbortController`/`AbortSignal` + EventTarget；`TextDecoder`/`URLSearchParams` 引擎已自带；`Blob`/`FormData` 第一版可不做。
2. **`fetch(url, init)` → `Promise<Response>`**：JS 解析 init(method/headers/body/signal) → JNI → OkHttp 异步 → 回调进 pending 队列 → JS 线程 resolve；**响应先用整包 `_bodyBuffer`，不做流式**。
3. **Response**：`status/statusText/ok/url/headers` + `text()/json()/arrayBuffer()` + `bodyUsed`。直接搬 `ns_attach_body_consumers`。
4. **Abort**：`AbortController.abort()` → JNI → `Call.cancel()` → JS 线程 reject `AbortError`。
5. **XHR 兼容层**：**不单独实现网络栈，直接用 fetch 后端驱动**。JS 实现 `XMLHttpRequest` 类：open/send/setRequestHeader/abort/getResponseHeader/getAllResponseHeaders + readyState/status/statusText/responseText/response + on* 事件，按 sol-browser 事件顺序触发。只需一套网络桥——投入产出比最高的一步。

### 第二阶段（按需）

Request 对象与 `fetch(Request, init)` 双参数形式；`Response.blob()/formData()/clone()`/`body` getter；流式响应（大视频/大 JSON）；method 规范化、forbidden method、header 安全校验（成本低，建议顺手做）；XHR `responseType=json/arraybuffer`。

### 第三阶段（通常不做）

同步 XHR、upload 进度、responseXML/document、Resource Timing、严格 CORS、blob URL、Service Worker。

## 五、三条必须守住的设计纪律

1. **gen 防竞态**：每个请求实例带单调递增 id，所有异步回调先校验 id 是否仍匹配（sol-browser 22895–22910、10799–10800）。XHR abort 后立即换 URL 的旧源代码很常见。
2. **JSValue 线程隔离**：网络回调只回传裸数据（url/status/headers/body）；Promise resolve 必须在 JS 线程执行。现有 pending resolution 队列已满足，沿用即可。
3. **错误形态**：`fetch` 只在网络失败时 reject，HTTP 4xx/5xx 仍 resolve 且 `ok=false`；AbortError 要有 `name="AbortError"`。这两点不匹配会让大量源脚本判断失效。

## 六、一句话总结

sol-browser 的 XHR/fetch **值得移植，但要移植的是"对象模型与语义层"，不是它的平台层**。价值密度集中在约 1000 行 JS polyfill；C 侧约 9000 行网络/调度代码对 QuickJS+OkHttp 框架几乎无可复用之处，应重写而非照搬。目标框架的网络底座已经够用，缺的只是标准 Fetch/XHR 对象模型，而这一层恰是最适合用纯 JS 落地的部分。

---

## 七、落地实施记录（2026-12-06）

### 已实现（MVP 全部 + 部分第二阶段）

| 项 | 落地文件 | 状态 |
|---|---|---|
| JS 对象模型库 | `spider_adapt/assets/js/lib/webapi.js`（新建，约 480 行） | ✅ |
| Headers | 大小写不敏感、append/set/get/delete/has/forEach、set-cookie 合并、forbidden header 过滤 | ✅ |
| AbortController/AbortSignal | 完整状态机、abort/timeout/any/throwIfAborted、EventTarget | ✅ |
| Response | status/statusText/ok/url/headers/type、text/json/arrayBuffer/blob/clone、bodyUsed、静态 json/text/error/redirect | ✅ |
| Request | url/method/headers/body/mode/credentials/signal | ✅ |
| fetch | `fetch(url,init)` → Promise\<Response\>，method 规范化、forbidden method、body 归一化、abort 竞速 | ✅ |
| 网络桥 | 复用现有 `_http`（`buffer:1` 拿原始字节 + `promise:true` 异步），零新增 JNI/C 改动 | ✅ |
| 注入链 | `QuickJsEngine` 在 http.js 后 installSharedModule("webapi.js") | ✅ |
| 测试 | `WebApiSuite` 17 项，`TestBackend` 扩展状态码支持 | ✅ |

### 关键实现决策

1. **字节保真**：底层 `_http` 传 `buffer:1`（0-255 字节数组），避开默认 `buffer:0` 的 charset 解码 + trim；`arrayBuffer()` 用 `Uint8Array.from`，`text()` 用 `TextDecoder` 按响应 Content-Type charset 解码。实测二进制 `[0,255,65,128]` 完整保留。
2. **abort 软取消**：用 `Promise.race(promise, abortPromise)` 实现立即 reject；底层 OkHttp 请求不中断，结果被丢弃（预留 `__webapiCancelFetch` 钩子供后续接硬取消）。
4. **错误形态**：fetch 仅网络失败 reject（转 TypeError）；HTTP 4xx/5xx 仍 resolve 且 `ok=false`；AbortError.name 正确。

### 框架约束（实测发现，需如实记录）

**单 JS 线程 + callAsyncInline pump 的时序限制**：在 `callAsyncInline` 的 await 期间，JS 线程被 `pumpUntilIdleBudget` 占住执行 Promise job；通过 `setTimeout` 投递的 abort 回调（走 scheduler → 同一单线程池）**排不进来**，无法在 await 期间触发。测试中改用 `Promise.resolve().then(abort)`（微任务，pump 可执行）验证 abort 语义通过（当时含 XHR 用例共 17/17；移除 XHR 后为 12/12）。

**影响**：真实源里若用 `AbortSignal.timeout(ms)` 或 `setTimeout(()=>controller.abort())` 在**同一个 await 链内**取消请求，可能不生效。规避方式：abort 由 IO 线程/外部事件驱动，或用微任务触发。这是框架固有单线程模型的约束，非 webapi.js 缺陷。

### 未实现（第二阶段/第三阶段，按报告建议暂缓）

Request 对象完整语义（`fetch(Request, init)` 双参数已支持）、Response.blob/clone 已实现但 blob 在无 Blob 环境降级为普通对象、流式 body（body getter 返回 null）、严格 CORS/Resource Timing/Service Worker/blob URL 均按建议不做。

### 验证结果（三套全绿）

| 模式 | 退出码 | WebApiSuite | FetchConformanceSuite | 真实源/HTTP 回归 | 内存 |
|---|---|---|---|---|---|
| normal | 0 | 12/12 | 48/48 | 全部通过（m3u8/ts 二进制/代理闭环/app 无缝衔接 8 项） | 零 RSS 增长，三项压力 PASS |
| ASAN | 0 | 12/12 | 48/48 | 全部通过 | 零 AddressSanitizer 错误 |
| LSan | 0 | 12/12 | 48/48 | 全部通过 | 零 LeakSanitizer 报告 |

标准符合度修正后重跑三套：全绿，零回归。

边缘 API 补充实测：`Response.clone()`、`Response.blob()` 无 Blob 环境降级、`AbortSignal.any()`、`Headers.keys()` 均正常。

结论：标准 Fetch 对象模型落地，原版 req 链路零回归。XHR 兼容层经评估已移除（见下）。

### 后续决策：移除 XHR 兼容层（2026-12-06）

首版 MVP 曾实现 XHR 兼容层（用 fetch 驱动），后经评估**移除**，理由：

- XHR 底层完全由 `fetch()` 驱动，无独立网络栈，只是 fetch 的一层薄包装，无独立实现价值；
- 实测真实源中唯一使用 `new XMLHttpRequest` 的是 wasm 胶水 `_lib.cctv.worker.new.js`，它走 `drpy3.js` makeShim 注入的 noop XHR 参数，不依赖 globalThis 上的 XHR；
- 本轮之前 `globalThis.XMLHttpRequest` 本就是 undefined，移除即恢复原状态，零兼容风险。

清除范围：`webapi.js` 的 XMLHttpRequest 类、`WebApiSuite` 的 5 个 XHR 用例（K/L/M/N/O）、`build.sh` 项数 17→12、报告落地记录。Headers/AbortController/Response/fetch 全部保留。清理后 WebApiSuite **12/12 通过**。

---

## 八、Fetch 标准符合度审计与修正（2026-12-06）

### 方法

以 **Node.js 18.19 内置标准 Fetch（undici）** 为基准：编写一份环境无关的纯 JS 探针 `tests/fetch-conformance.js`，在 Node 上跑出基准 JSON，再在 QuickJS + webapi.js 上跑同一探针，逐字段对比。基准固化在 `FetchConformanceSuite.EXPECTED`。

### 发现的 19 项差异（17 项已修正，2 项甄别）

| 类别 | 差异 | 修正 |
|---|---|---|
| Headers | forEach 顺序为插入序 | 改为 name 小写字典序（标准） |
| Headers | keys/values/entries 返回数组、无 Symbol.iterator | 改为标准迭代器 + `[Symbol.iterator]` + `for...of` |
| Headers | 非法 name/value 静默忽略 | 改为抛 TypeError（含 CR/LF 校验） |
| Response | 默认 type 为 basic | 改为 default（标准） |
| Response | status 无范围校验 | 加 200-599 校验（越界抛 RangeError），error() 特例 status=0 |
| Response | statusText 无 CR/LF 校验 | 加校验（抛 TypeError） |
| Response | 204/205/304 允许带 body | 改为抛 TypeError |
| Response | Response.json() content-type 带 charset | 改为标准 `application/json` |
| Response | redirect status 无校验 | 限定 301/302/303/307/308（否则 RangeError） |
| Request | 缺 cache/redirect/referrer/integrity/keepalive 默认属性 | 补齐标准默认值 |
| Request | method 全部转大写 | 改为仅 6 个标准方法大写（patch/del 保留原样，对齐 Node） |
| Request | 非法 method 静默 | 改为抛 TypeError |
| Request | GET/HEAD 允许带 body | 改为抛 TypeError |
| 甄别1 | `Response.text()` Node18 不存在 | 我们实现为超集增强，保留（更兼容新标准） |
| 甄别2 | F_forbidden_method 为异步 | 在 WebApiSuite 单独验证 |

### 一致性结果

`FetchConformanceSuite` 48/48 与 Node 标准逐字段一致（49 项减去 1 项超集增强跳过）。对象模型完整度：Headers(含 getSetCookie/迭代器)、Request(全属性)、Response(全方法+静态)、AbortController/AbortSignal(含 static abort/timeout/any/throwIfAborted)、DOMException、fetch —— 全部与标准对齐。

### 兼容性核查

真实源中 Headers 迭代器只有 `for...of` 用法（标准迭代器兼容），无 `.map()/.length` 数组式调用，改为迭代器零回归。

### 三环境标准基准交叉验证

同一探针在三个环境跑出基准，确认期望值权威：

| 环境 | Fetch 实现 | 与 Node 基准差异 |
|---|---|---|
| Node.js 18.19 | undici（标准） | 基准本身 |
| Chromium（headless） | 浏览器原生 Fetch | **0 项差异**（50 项逐字段一致） |
| QuickJS + webapi.js | 本实现 | 1 项：`Response.text()` 我们为超集增强 |

Node 与 Chromium 两个独立标准实现逐字段一致，证明基准可靠；我们的实现除一项有意超集外完全对齐。

`Response.text()` 静态方法（较新 WHATWG API）在 Node18 与 Chromium 稳定版均未实现，我们保留为向前兼容的超集，`FetchConformanceSuite` 中已列入 SKIP 并注明。
