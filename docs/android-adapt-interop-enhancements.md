# android-adapt 互操作增强：借鉴 DuktapeJava `importClass` 三项落地

基线：`qjs_final`（qjs_ultra 引擎 + QuickJSIsolate 单运行时父子上下文纯异步框架）。
来源：分析 `gubaojian/DuktapeJava`（Duktape 引擎 + Java↔JS 反射桥）的 `importClass` 机制后，
只借鉴**设计思路**，不引入其引擎/二进制/`abort()` fatal handler/`finalize()` 回收等坑。

三项增强**全部在纯 Java 层实现，零 native/C++ 改动**——`QuickJSIsolate` 已具备
`JSRef.dup()`、句柄形参回调、`JSObject.invoke`、`registerFunction` 等完备原语。

| 方案 | 借鉴点 | 新增/改动文件 | 单测 | 结果 |
|---|---|---|---|---|
| 1 | Java 接口 ← JS 实现代理（`Proxy` + `InvocationHandler`） | `JsInterfaceProxy.java`（新增） | `JsInterfaceProxySuite` | 21/21 PASS |
| 2 | 多态签名消歧 `call(o,"putExtra(String,int)",…)` | `JSMethod.java`（+signature）、`OverloadDispatcher.java`（新增）、`QuickJSIsolate.bind()`（重载分组） | `JSMethodSignatureSuite` | 13/13 PASS |
| 3 | 黑名单受限 `importClass`（高危类/方法过滤） | `SafeClassRegistry.java`（新增） | `SafeClassRegistrySuite` | 44/44 PASS |

---

## 方案1：Java 接口 ← JS 实现代理

宿主定义 Java 接口，JS 传入 function/object 作为实现，Java 侧得到类型安全的接口实例：

- JS **function** 实现：忽略方法名直接调用该函数（对齐 DuktapeJava `JSRef` 语义，适合单方法回调接口）；
- JS **object** 实现：按 Java 方法名以对象自身为 `this` 调用同名 JS 方法；
- 返回值按接口类型适配（String/int/long/double/boolean/void/truthy；返回类型为 `JSRef` 时句柄移交调用方）；
- 生命周期：构造时 `dup()` 独立句柄，脱离注入回调后仍可用；`close()` 幂等，close 后调用快速失败不崩溃；
- `Object` 基础方法（toString/hashCode/equals）本地处理，不转调 JS；
- JS 实现抛异常转 `QuickJSException`，引擎存活。

```java
public interface Handler { Object handle(Object msg); }
iso.installSharedFunction("makeHandler", a -> {
    boxes.add(JsInterfaceProxy.create(iso, Handler.class, (JSFunction) a[0]));
    return null;
}, new boolean[]{true});
// JS: makeHandler(function(msg){ return 'JS<'+msg+'>'; });
// Java: box.get().handle("hello") -> "JS<hello>"
```

## 方案2：多态签名消歧

`@JSMethod(signature="f(String,int)")` 显式声明形参类型，消除 JS number 对 int/long/double 的歧义：

- 签名名可与 Java 方法名不同（注入名取签名名）；
- 同名重载合并为**一个** JS 函数，由 `OverloadDispatcher` 按实参运行时类型选最佳匹配（数字"就近"打分）；
- 无签名单方法走原有简单路径，**行为完全不变（向后兼容）**；无签名同名重载走宽松匹配；
- 无匹配重载抛 `QuickJSException` 而非崩溃，引擎存活。

```java
@JSMethod(signature="putExtra(String,int)")   public String putExtra(String k, int v){...}
@JSMethod(signature="putExtra(String,boolean)") public String putExtra(String k, boolean v){...}
iso.bind(ctx, host);
// JS: putExtra('k',7)     -> int 版
// JS: putExtra('k',true)  -> boolean 版
```

## 方案3：黑名单受限 importClass（高危类/方法过滤）

由白名单模型反转为"**默认允许 + 黑名单拒绝 + 四层防绕过**"。相比白名单（灵活性差，
每次新增工具类都要 register），黑名单允许源脚本直接 `importClass` 任意普通类，同时精准
封堵高危面。四层防护：

1. **类黑名单**：高危类按全限定名 / 包名前缀拒绝——`Runtime`/`ProcessBuilder`/`System`/
   `ClassLoader`/`java.lang.reflect.*`/`java.lang.invoke.*`/`javax.script.*`/`sun.*` 等；
2. **方法名黑名单**：全局高危方法名（`exec`/`exit`/`forName`/`getClass`/`invoke`/
   `setAccessible`/`loadLibrary`/`eval`/`newProxyInstance`…）在**最终字符串**上匹配——
   JS 侧 `'ex'+'ec'`、`'\u0065xec'` 等拼接/转义到 Java 侧已还原成完整名，一律命中；
3. **类型级封锁**：任何 `Class`/`ClassLoader`/`Method`/`Field`/`Constructor`/
   `MethodHandle`/`VarHandle`/`Process`/`Runtime`/`Unsafe` 句柄类型不得作为方法返回值或形参出现，
   从根上切断 `obj.getClass()→getClassLoader()→loadClass()→invoke()` 反射自举链；
4. **运行时结果检查**：声明返回 `Object` 但实际返回句柄对象（反射产物）也在返回前拦截。

配套机制：
- `install()` 注入 bootstrap JS，`importClass`/类对象在 **JS 侧**生成，Java 回调 `__black_spec`
  只返回"已过滤的方法名清单"（纯数据），**不在 native 回调内重入 evaluate**；
- 所有 `__black_callStatic`/`__black_new`/`__black_callInstance` 入口实时重跑四层校验，
  即便 JS 篡改类对象、绕过 `importClass` 直调底层函数也过不了校验；
- 可配置：`denyClass`/`denyPackage`/`denyMethod`/`forbidType` 追加黑名单，`permitClass` 精确放行
  （仅豁免类黑名单，方法黑名单 + 类型封锁仍生效）；
- 保留 `register(alias, Class)` 兼容旧 API（预置别名；黑名单类注册时 fail-fast）；
- 复用方案2的 `OverloadDispatcher` 消歧与 `QuickJSIsolate.adaptArgs` 参数适配；
- 实例通过受控表 + 显式 `__safeRelease`（幂等）管理，`close()` 清空，零泄露；全程数据直通。

```java
new SafeClassRegistry(iso, ctx)
    .denyMethod("customDangerous")        // 可选：追加业务侧高危方法
    .denyPackage("com.internal.secret")   // 可选：追加业务侧高危包
    .install();
// JS: importClass('java.lang.Math','Math'); Math.abs(-5)  -> 5
// JS: importClass('java.lang.Runtime','R')  -> 抛错(黑名单)，引擎存活
// JS: __safeCallStatic('Math','exec','x')   -> 抛错(方法名黑名单)
// JS: var h=__safeNew('Pojo','x'); __safeCallInstance(h,'getValue'); __safeRelease(h);
```

### 安全模型权衡（黑名单 vs 白名单）

- 白名单最安全（默认拒绝未知类），但灵活性差——本次按需求改为黑名单；
- 黑名单默认允许普通类，靠四层防护封堵已知高危面。关键在于**方法名黑名单 + 类型级封锁**
  独立于具体类生效，即使出现新的危险类，只要它的方法名或返回值落入封锁规则就进不来；
- 兜底：调用方仍可用 `denyClass`/`denyPackage`/`denyMethod`/`forbidType` 按业务收紧。

### 明确不借鉴（与硬指标冲突）

- `duk_android_fatal_function` 的 `abort()`：违反"无崩溃"；
- `JSRef.finalize()` 回收：不可靠，本项目用确定性 `close()`；
- Duktape 引擎/`.so`/JSTransformer：引擎不同，无关。

---

## 验证（2026-12-03，实机落盘）

三个单测独立运行全绿（方案1 21 项 + 方案2 13 项 + 方案3 44 项 = 78 项）。
接入 `spider_adapt/build.sh`：[9f/10] 方案2、[9g/10] 方案1、[9h/10] 方案3；ASAN/LSan 段同步接入。

| 验证模式 | 既有套件 | 方案1 | 方案2 | 方案3 | 压力 | 结论 |
|---|---|---|---|---|---|---|
| normal 完整回归 | 全部 PASS | 21/21 | 13/13 | 44/44 | LEAK/HARDENING/HANDLE STRESS 全 PASS | 零 FAIL，向后兼容 |
| ASAN | 全部 PASS | 21/21 | 13/13 | 44/44 | 全部 PASS | 0 处 AddressSanitizer 错误 |
| LSan | 全部 PASS | 21/21 | 13/13 | 44/44 | 全部 PASS | 0 处 LeakSanitizer 错误 |

x86-64 Linux 实机（JDK 20 + libqjsiso.so）落盘验证：完整 `build.sh`（normal + asan）退出码 0，
三个增强在三种模式下全绿，无内存泄露、无崩溃，既有 20+ 套件行为完全不变。
