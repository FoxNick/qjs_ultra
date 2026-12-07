#!/usr/bin/env bash
# 一键编译 + 运行 Spider 源码单运行时父子上下文异步适配测试。
set -e
cd "$(dirname "$0")"
QJF="$(cd .. && pwd)"
DEPS="$(ls jars/*.jar | tr '\n' ':')"
JH="$JAVA_HOME/include"
MODE="${1:-normal}"

rm -rf build/classes && mkdir -p build/classes
echo "== [1/10] 编译 wrapper + 适配源码 + android stub =="
javac -nowarn -cp "$DEPS" -d build/classes \
  $(find "$QJF/wrapper-android/src/main/java" -name '*.java') \
  $(find tests/android-stub -name '*.java') \
  tests/L3TestBridge.java tests/TestProviders.java tests/TestBackend.java tests/SpiderAdaptSuite.java tests/SpiderAdaptLeak.java tests/SpiderConcurrentSuite.java tests/HttpConfigSuite.java tests/RealHttpPerfSuite.java tests/RealSourceSuite.java tests/RealSourceProbe.java tests/JsErrorSuite.java tests/JsErrorProbe.java tests/JsCrashProbe.java tests/HardeningSuite.java tests/HardeningStress.java tests/JSHandleSuite.java tests/JSHandleStress.java tests/JSInjectRefSuite.java tests/SpiderRestoreSuite.java tests/BindingHostSuite.java tests/AppSeamlessSuite.java tests/ProxyServletSuite.java tests/NanoProxySuite.java tests/HttpMethodSuite.java tests/JSMethodSignatureSuite.java tests/JsInterfaceProxySuite.java tests/SafeClassRegistrySuite.java tests/AsyncDeadlineSuite.java tests/AsyncLifecycleSuite.java tests/AsyncOrchestrationSuite.java tests/ApiConsistencySuite.java tests/AsyncFutureSuite.java tests/MultiSourceConcurrencySuite.java tests/DestroyRaceSuite.java tests/CloseRaceSuite.java tests/AsyncErrorPathSuite.java tests/FetchErrorPathSuite.java tests/RequestScenarioSuite.java tests/WebApiSuite.java tests/FetchConformanceSuite.java

echo "== [2/10] 功能套件（21 项）=="
LD_LIBRARY_PATH=lib java -Dspider.adapt="$PWD" -cp "$DEPS:build/classes" SpiderAdaptSuite

echo "== [3/10] 多源并发搜索 req 异步正确性（33 项 / 真延迟乱序 HTTP）=="
LD_LIBRARY_PATH=lib java -Dspider.adapt="$PWD" -cp "$DEPS:build/classes" SpiderConcurrentSuite

echo "== [4/10] http.js 用 req 配置异步请求（16 项）=="
LD_LIBRARY_PATH=lib java -Dspider.adapt="$PWD" -cp "$DEPS:build/classes" HttpConfigSuite

echo "== [4b/10] 标准 HTTP 方法自动识别（29 项）=="
LD_LIBRARY_PATH=lib java -Dspider.adapt="$PWD" -cp "$DEPS:build/classes" HttpMethodSuite

echo "== [5/10] 真实 HTTP 性能（24 项 / 原版 OkHttp 真发包）=="
LD_LIBRARY_PATH=lib java -Dspider.adapt="$PWD" -cp "$DEPS:build/classes" RealHttpPerfSuite
LD_LIBRARY_PATH=lib java -Dhttp.backend=okhttp3 -Dspider.adapt="$PWD" -cp "$DEPS:build/classes" RealHttpPerfSuite

echo "== [6/10] 真实源单源接口 + 并发搜索 + 代理数据（真实外网优先）=="
LD_LIBRARY_PATH=lib timeout 300 java -Dspider.adapt="$PWD" -cp "$DEPS:build/classes" RealSourceSuite

echo "== [6b/10] 本地代理接口端到端闭环（?do=js → HttpServer → JS proxy，6 项）=="
LD_LIBRARY_PATH=lib timeout 120 java -Dspider.adapt="$PWD" -cp "$DEPS:build/classes" ProxyServletSuite

echo "== [6c/10] 真实 NanoHTTPD server 代理闭环（server.zip 原版 /proxy → JS proxy，6 项）=="
LD_LIBRARY_PATH=lib timeout 180 java -Dspider.adapt="$PWD" -cp "$DEPS:build/classes" NanoProxySuite

echo "== [7/10] JS 代码错误异常链路（报告位置而非崩溃，34 项）=="
LD_LIBRARY_PATH=lib timeout 120 java -Dspider.adapt="$PWD" -cp "$DEPS:build/classes" JsErrorSuite

echo "== [8/10] 综合加固验证（UTF-8 精准 / Java 异常捕获 / 深度绑定 / 异步，27 项）=="
LD_LIBRARY_PATH=lib timeout 120 java -cp "$DEPS:build/classes" HardeningSuite

echo "== [9/10] 句柄式 JS 对象 API（JSObject/JSArray/JSFunction/JSPromise，53 项）=="
LD_LIBRARY_PATH=lib timeout 120 java -cp "$DEPS:build/classes" JSHandleSuite
echo "== [9b/10] 注入函数 JSRef 形参（句柄式传参，10 项）=="
LD_LIBRARY_PATH=lib timeout 120 java -cp "$DEPS:build/classes" JSInjectRefSuite
echo "== [9c/10] 恢复原版 sp 结构（Module/Connect/补齐注入函数，10 项）=="
LD_LIBRARY_PATH=lib timeout 120 java -Dspider.adapt="$PWD" -cp "$DEPS:build/classes" SpiderRestoreSuite
echo "== [9d/10] binding 宿主层（app 可覆盖 + 二进制 POST，22 项）=="
LD_LIBRARY_PATH=lib timeout 180 java -Dspider.adapt="$PWD" -cp "$DEPS:build/classes" BindingHostSuite
echo "== [9e/10] app 无缝衔接（原版结构+真实后端发包，8 项）=="
LD_LIBRARY_PATH=lib timeout 120 java -Dspider.adapt="$PWD" -cp "$DEPS:build/classes" AppSeamlessSuite

echo "== [9f/10] 方案2 @JSMethod 多态签名消歧（13 项）=="
LD_LIBRARY_PATH=lib timeout 120 java -cp "$DEPS:build/classes" JSMethodSignatureSuite
echo "== [9g/10] 方案1 Java 接口←JS 实现代理（21 项）=="
LD_LIBRARY_PATH=lib timeout 120 java -cp "$DEPS:build/classes" JsInterfaceProxySuite
echo "== [9h/10] 方案3 黑名单受限 importClass（44 项）=="
LD_LIBRARY_PATH=lib timeout 120 java -cp "$DEPS:build/classes" SafeClassRegistrySuite
echo "== [9i/10] C 层 deadline 泵送加固（12 项 / 死循环可中断）=="
LD_LIBRARY_PATH=lib timeout 120 java -cp "$DEPS:build/classes" AsyncDeadlineSuite
echo "== [9j/10] 异步生命周期加固（13 项 / once 门控+优雅关闭）=="
LD_LIBRARY_PATH=lib timeout 120 java -cp "$DEPS:build/classes" AsyncLifecycleSuite
echo "== [9k/10] 异步编排正确性（37 项 / undefined 快速返回+token 隔离+eval死循环中断）=="
LD_LIBRARY_PATH=lib timeout 120 java -Dspider.adapt="$PWD" -cp "$DEPS:build/classes" AsyncOrchestrationSuite
echo "== [9l/10] 数据直通与 API 一致性（16 项 / 词法边界+类型错误上下文+共享调度池）=="
LD_LIBRARY_PATH=lib timeout 120 java -Dspider.adapt="$PWD" -cp "$DEPS:build/classes" ApiConsistencySuite
echo "== [9l2/10] L1 非阻塞 Future API（10 项 / 提交即返回+无悬挂）=="
LD_LIBRARY_PATH=lib timeout 120 java -Dspider.adapt="$PWD" -cp "$DEPS:build/classes" AsyncFutureSuite
echo "== [9l3/10] L3 多源并发搜索（30 项 / sum→max 加速比+不串数据+setTimeout 不自锁）=="
LD_LIBRARY_PATH=lib timeout 120 java -Dspider.adapt="$PWD" -cp "$DEPS:build/classes" MultiSourceConcurrencySuite
echo "== [9l4/10] L3 销毁竞态（8 项 / 在途销毁不悬挂+不串数据+20源压力无UAF）=="
LD_LIBRARY_PATH=lib timeout 120 java -Dspider.adapt="$PWD" -cp "$DEPS:build/classes" DestroyRaceSuite
echo "== [9l5/10] 关闭竞态（15 项 / 并发提交+close 无悬挂 Future+幂等）=="
LD_LIBRARY_PATH=lib timeout 120 java -Dspider.adapt="$PWD" -cp "$DEPS:build/classes" CloseRaceSuite
echo "== [9l6/10] L3 混合错误路径（15 项 / reject+timeout+abort+销毁 错误隔离不串不悬挂）=="
LD_LIBRARY_PATH=lib timeout 180 java -Dspider.adapt="$PWD" -cp "$DEPS:build/classes" AsyncErrorPathSuite
echo "== [9m/10] 标准 Web API Fetch（12 项 / sol-browser 对象模型移植）=="
LD_LIBRARY_PATH=lib timeout 120 java -Dspider.adapt="$PWD" -cp "$DEPS:build/classes" WebApiSuite
echo "== [9n/10] Fetch 标准一致性（48 项 / Node 基准逐字段对比）=="
LD_LIBRARY_PATH=lib timeout 60 java -Dspider.adapt="$PWD" -cp "$DEPS:build/classes" FetchConformanceSuite
echo "== [9n2/10] Fetch/_http 错误路径与底层支持（10 项 / 网络失败+超时+abort+redirect+二进制+并发）=="
LD_LIBRARY_PATH=lib timeout 120 java -Dspider.adapt="$PWD" -cp "$DEPS:build/classes" FetchErrorPathSuite
echo "== [9n3/10] 各请求场景模式逐项测试（38 项 / 方法·body·header·解码·状态·cookie·query·双入口·并发 9 维矩阵）=="
LD_LIBRARY_PATH=lib timeout 120 java -Dspider.adapt="$PWD" -cp "$DEPS:build/classes" RequestScenarioSuite
echo "== [10/10] 压力测试（SpiderAdapt 500 + 综合加固 300 + 句柄 API 200 轮，RSS 权威判据）=="
LD_LIBRARY_PATH=lib java -Xmx256m -Dspider.adapt="$PWD" -cp "$DEPS:build/classes" SpiderAdaptLeak 500
LD_LIBRARY_PATH=lib java -Xmx256m -cp "$DEPS:build/classes" HardeningStress 300
LD_LIBRARY_PATH=lib java -Xmx256m -cp "$DEPS:build/classes" JSHandleStress 200

if [ "$MODE" = "asan" ]; then
  echo "== ASAN 验证 =="
  ASANLIB=/usr/lib/x86_64-linux-gnu/libasan.so.8.0.0
  mkdir -p build-asan
  g++ -shared -fPIC -std=c++17 -O1 -g -fsanitize=address -fno-omit-frame-pointer \
    -I$JH -I$JH/linux -I$QJF/native/cpp -I$QJF/native/quickjs \
    -I$QJF/native/quickjs/ext/include -I$QJF/native/quickjs/ext/wasm3 \
    $QJF/native/cpp/quickjs_isolate_jni.cpp $QJF/native/cpp/quickjs_interrupt.cpp \
    -x none /tmp/qjs_work_build/libqjs_engine.a -lcrypto -lssl \
    -o build-asan/libqjsiso.so -lpthread -ldl -lm
  echo "--- ASAN 套件 ---"
  LD_PRELOAD="$ASANLIB" ASAN_OPTIONS=detect_leaks=0:verify_asan_link_order=0 \
    LD_LIBRARY_PATH=build-asan java -Dspider.adapt="$PWD" -cp "$DEPS:build/classes" SpiderAdaptSuite
  echo "--- ASAN 多源并发搜索 ---"
  LD_PRELOAD="$ASANLIB" ASAN_OPTIONS=detect_leaks=0:verify_asan_link_order=0 \
    LD_LIBRARY_PATH=build-asan java -Dspider.adapt="$PWD" -cp "$DEPS:build/classes" SpiderConcurrentSuite
  echo "--- ASAN http.js 配置 ---"
  LD_PRELOAD="$ASANLIB" ASAN_OPTIONS=detect_leaks=0:verify_asan_link_order=0 \
    LD_LIBRARY_PATH=build-asan java -Dspider.adapt="$PWD" -cp "$DEPS:build/classes" HttpConfigSuite
  echo "--- ASAN 标准 HTTP 方法识别 ---"
  LD_PRELOAD="$ASANLIB" ASAN_OPTIONS=detect_leaks=0:verify_asan_link_order=0 \
    LD_LIBRARY_PATH=build-asan java -Dspider.adapt="$PWD" -cp "$DEPS:build/classes" HttpMethodSuite
  echo "--- ASAN 真实 HTTP 性能（okhttp3 后端）---"
  LD_PRELOAD="$ASANLIB" ASAN_OPTIONS=detect_leaks=0:verify_asan_link_order=0 \
    LD_LIBRARY_PATH=build-asan java -Dhttp.backend=okhttp3 -Dspider.adapt="$PWD" -cp "$DEPS:build/classes" RealHttpPerfSuite
  echo "--- ASAN 真实源接口+并发搜索+代理数据 ---"
  LD_PRELOAD="$ASANLIB" ASAN_OPTIONS=detect_leaks=0:verify_asan_link_order=0 \
    LD_LIBRARY_PATH=build-asan timeout 300 java -Dspider.adapt="$PWD" -cp "$DEPS:build/classes" RealSourceSuite
  echo "--- ASAN 本地代理接口端到端闭环 ---"
  LD_PRELOAD="$ASANLIB" ASAN_OPTIONS=detect_leaks=0:verify_asan_link_order=0 \
    LD_LIBRARY_PATH=build-asan timeout 180 java -Dspider.adapt="$PWD" -cp "$DEPS:build/classes" ProxyServletSuite
  echo "--- ASAN 真实 NanoHTTPD server 代理闭环 ---"
  LD_PRELOAD="$ASANLIB" ASAN_OPTIONS=detect_leaks=0:verify_asan_link_order=0 \
    LD_LIBRARY_PATH=build-asan timeout 180 java -Dspider.adapt="$PWD" -cp "$DEPS:build/classes" NanoProxySuite
  echo "--- ASAN JS 错误异常链路 ---"
  LD_PRELOAD="$ASANLIB" ASAN_OPTIONS=detect_leaks=0:verify_asan_link_order=0 \
    LD_LIBRARY_PATH=build-asan java -Dspider.adapt="$PWD" -cp "$DEPS:build/classes" JsErrorSuite
  echo "--- ASAN 综合加固验证 ---"
  LD_PRELOAD="$ASANLIB" ASAN_OPTIONS=detect_leaks=0:verify_asan_link_order=0 \
    LD_LIBRARY_PATH=build-asan java -cp "$DEPS:build/classes" HardeningSuite
  echo "--- ASAN 句柄式 JS 对象 API ---"
  LD_PRELOAD="$ASANLIB" ASAN_OPTIONS=detect_leaks=0:verify_asan_link_order=0 \
    LD_LIBRARY_PATH=build-asan java -cp "$DEPS:build/classes" JSHandleSuite
  echo "--- ASAN 方案1/2/3 增强 ---"
  LD_PRELOAD="$ASANLIB" ASAN_OPTIONS=detect_leaks=0:verify_asan_link_order=0 \
    LD_LIBRARY_PATH=build-asan java -cp "$DEPS:build/classes" JSMethodSignatureSuite
  LD_PRELOAD="$ASANLIB" ASAN_OPTIONS=detect_leaks=0:verify_asan_link_order=0 \
    LD_LIBRARY_PATH=build-asan java -cp "$DEPS:build/classes" JsInterfaceProxySuite
  LD_PRELOAD="$ASANLIB" ASAN_OPTIONS=detect_leaks=0:verify_asan_link_order=0 \
    LD_LIBRARY_PATH=build-asan java -cp "$DEPS:build/classes" SafeClassRegistrySuite
  LD_PRELOAD="$ASANLIB" ASAN_OPTIONS=detect_leaks=0:verify_asan_link_order=0 \
    LD_LIBRARY_PATH=build-asan java -cp "$DEPS:build/classes" AsyncDeadlineSuite
  LD_PRELOAD="$ASANLIB" ASAN_OPTIONS=detect_leaks=0:verify_asan_link_order=0 \
    LD_LIBRARY_PATH=build-asan java -cp "$DEPS:build/classes" AsyncLifecycleSuite
  LD_PRELOAD="$ASANLIB" ASAN_OPTIONS=detect_leaks=0:verify_asan_link_order=0 \
    LD_LIBRARY_PATH=build-asan java -Dspider.adapt="$PWD" -cp "$DEPS:build/classes" AsyncOrchestrationSuite
  LD_PRELOAD="$ASANLIB" ASAN_OPTIONS=detect_leaks=0:verify_asan_link_order=0 \
    LD_LIBRARY_PATH=build-asan java -Dspider.adapt="$PWD" -cp "$DEPS:build/classes" ApiConsistencySuite
  echo "--- ASAN L1/L3 异步（Future + 多源并发 + 销毁竞态）---"
  LD_PRELOAD="$ASANLIB" ASAN_OPTIONS=detect_leaks=0:verify_asan_link_order=0 \
    LD_LIBRARY_PATH=build-asan java -Dspider.adapt="$PWD" -cp "$DEPS:build/classes" AsyncFutureSuite
  LD_PRELOAD="$ASANLIB" ASAN_OPTIONS=detect_leaks=0:verify_asan_link_order=0 \
    LD_LIBRARY_PATH=build-asan java -Dspider.adapt="$PWD" -cp "$DEPS:build/classes" MultiSourceConcurrencySuite
  LD_PRELOAD="$ASANLIB" ASAN_OPTIONS=detect_leaks=0:verify_asan_link_order=0 \
    LD_LIBRARY_PATH=build-asan java -Dspider.adapt="$PWD" -cp "$DEPS:build/classes" DestroyRaceSuite
  LD_PRELOAD="$ASANLIB" ASAN_OPTIONS=detect_leaks=0:verify_asan_link_order=0 \
    LD_LIBRARY_PATH=build-asan java -Dspider.adapt="$PWD" -cp "$DEPS:build/classes" CloseRaceSuite
  echo "--- ASAN L3 混合错误路径 ---"
  LD_PRELOAD="$ASANLIB" ASAN_OPTIONS=detect_leaks=0:verify_asan_link_order=0 \
    LD_LIBRARY_PATH=build-asan java -Dspider.adapt="$PWD" -cp "$DEPS:build/classes" AsyncErrorPathSuite
  echo "--- ASAN 标准 Web API Fetch ---"
  LD_PRELOAD="$ASANLIB" ASAN_OPTIONS=detect_leaks=0:verify_asan_link_order=0 \
    LD_LIBRARY_PATH=build-asan java -Dspider.adapt="$PWD" -cp "$DEPS:build/classes" WebApiSuite
  echo "--- ASAN Fetch 标准一致性 ---"
  LD_PRELOAD="$ASANLIB" ASAN_OPTIONS=detect_leaks=0:verify_asan_link_order=0 \
    LD_LIBRARY_PATH=build-asan java -Dspider.adapt="$PWD" -cp "$DEPS:build/classes" FetchConformanceSuite
  echo "--- ASAN Fetch/_http 错误路径 ---"
  LD_PRELOAD="$ASANLIB" ASAN_OPTIONS=detect_leaks=0:verify_asan_link_order=0 \
    LD_LIBRARY_PATH=build-asan java -Dspider.adapt="$PWD" -cp "$DEPS:build/classes" FetchErrorPathSuite
  echo "--- ASAN 各请求场景模式矩阵（含 URLSearchParams class-id UAF 守护）---"
  LD_PRELOAD="$ASANLIB" ASAN_OPTIONS=detect_leaks=0:verify_asan_link_order=0 \
    LD_LIBRARY_PATH=build-asan java -Dspider.adapt="$PWD" -cp "$DEPS:build/classes" RequestScenarioSuite
  echo "--- ASAN 句柄 API 压力（RSS 判据关闭）---"
  LD_PRELOAD="$ASANLIB" ASAN_OPTIONS=detect_leaks=0:verify_asan_link_order=0 \
    LD_LIBRARY_PATH=build-asan java -Xmx256m -Dspider.leak.asan=true -cp "$DEPS:build/classes" JSHandleStress 80
  echo "--- ASAN 综合加固压力（RSS 判据关闭）---"
  LD_PRELOAD="$ASANLIB" ASAN_OPTIONS=detect_leaks=0:verify_asan_link_order=0 \
    LD_LIBRARY_PATH=build-asan java -Xmx256m -Dspider.leak.asan=true -cp "$DEPS:build/classes" HardeningStress 120
  echo "--- ASAN 压力（RSS 判据关闭）---"
  LD_PRELOAD="$ASANLIB" ASAN_OPTIONS=detect_leaks=0:verify_asan_link_order=0 \
    LD_LIBRARY_PATH=build-asan java -Xmx256m -Dspider.leak.asan=true -Dspider.adapt="$PWD" \
    -cp "$DEPS:build/classes" SpiderAdaptLeak 150
  echo "--- LSan（JVM 自身分配已屏蔽）---"
  LD_PRELOAD="$ASANLIB" ASAN_OPTIONS=detect_leaks=1:verify_asan_link_order=0 \
    LSAN_OPTIONS=suppressions=build-asan/lsan.supp:print_suppressions=0 \
    LD_LIBRARY_PATH=build-asan java -Dspider.adapt="$PWD" -cp "$DEPS:build/classes" SpiderAdaptSuite
  LD_PRELOAD="$ASANLIB" ASAN_OPTIONS=detect_leaks=1:verify_asan_link_order=0 \
    LSAN_OPTIONS=suppressions=build-asan/lsan.supp:print_suppressions=0 \
    LD_LIBRARY_PATH=build-asan java -Dspider.adapt="$PWD" -cp "$DEPS:build/classes" SpiderConcurrentSuite
  LD_PRELOAD="$ASANLIB" ASAN_OPTIONS=detect_leaks=1:verify_asan_link_order=0 \
    LSAN_OPTIONS=suppressions=build-asan/lsan.supp:print_suppressions=0 \
    LD_LIBRARY_PATH=build-asan java -Dspider.adapt="$PWD" -cp "$DEPS:build/classes" HttpConfigSuite
  LD_PRELOAD="$ASANLIB" ASAN_OPTIONS=detect_leaks=1:verify_asan_link_order=0 \
    LSAN_OPTIONS=suppressions=build-asan/lsan.supp:print_suppressions=0 \
    LD_LIBRARY_PATH=build-asan java -Dspider.adapt="$PWD" -cp "$DEPS:build/classes" HttpMethodSuite
  echo "--- LSan JS 错误异常链路 ---"
  LD_PRELOAD="$ASANLIB" ASAN_OPTIONS=detect_leaks=1:verify_asan_link_order=0 \
    LSAN_OPTIONS=suppressions=build-asan/lsan.supp:print_suppressions=0 \
    LD_LIBRARY_PATH=build-asan java -Dspider.adapt="$PWD" -cp "$DEPS:build/classes" JsErrorSuite
  echo "--- LSan 综合加固验证 ---"
  LD_PRELOAD="$ASANLIB" ASAN_OPTIONS=detect_leaks=1:verify_asan_link_order=0 \
    LSAN_OPTIONS=suppressions=build-asan/lsan.supp:print_suppressions=0 \
    LD_LIBRARY_PATH=build-asan java -cp "$DEPS:build/classes" HardeningSuite
  echo "--- LSan 句柄式 JS 对象 API ---"
  LD_PRELOAD="$ASANLIB" ASAN_OPTIONS=detect_leaks=1:verify_asan_link_order=0 \
    LSAN_OPTIONS=suppressions=build-asan/lsan.supp:print_suppressions=0 \
    LD_LIBRARY_PATH=build-asan java -cp "$DEPS:build/classes" JSHandleSuite
  echo "--- LSan 方案1/2/3 增强 ---"
  LD_PRELOAD="$ASANLIB" ASAN_OPTIONS=detect_leaks=1:verify_asan_link_order=0 \
    LSAN_OPTIONS=suppressions=build-asan/lsan.supp:print_suppressions=0 \
    LD_LIBRARY_PATH=build-asan java -cp "$DEPS:build/classes" JSMethodSignatureSuite
  LD_PRELOAD="$ASANLIB" ASAN_OPTIONS=detect_leaks=1:verify_asan_link_order=0 \
    LSAN_OPTIONS=suppressions=build-asan/lsan.supp:print_suppressions=0 \
    LD_LIBRARY_PATH=build-asan java -cp "$DEPS:build/classes" JsInterfaceProxySuite
  LD_PRELOAD="$ASANLIB" ASAN_OPTIONS=detect_leaks=1:verify_asan_link_order=0 \
    LSAN_OPTIONS=suppressions=build-asan/lsan.supp:print_suppressions=0 \
    LD_LIBRARY_PATH=build-asan java -cp "$DEPS:build/classes" SafeClassRegistrySuite
  LD_PRELOAD="$ASANLIB" ASAN_OPTIONS=detect_leaks=1:verify_asan_link_order=0 \
    LSAN_OPTIONS=suppressions=build-asan/lsan.supp:print_suppressions=0 \
    LD_LIBRARY_PATH=build-asan java -cp "$DEPS:build/classes" AsyncDeadlineSuite
  LD_PRELOAD="$ASANLIB" ASAN_OPTIONS=detect_leaks=1:verify_asan_link_order=0 \
    LSAN_OPTIONS=suppressions=build-asan/lsan.supp:print_suppressions=0 \
    LD_LIBRARY_PATH=build-asan java -cp "$DEPS:build/classes" AsyncLifecycleSuite
  LD_PRELOAD="$ASANLIB" ASAN_OPTIONS=detect_leaks=1:verify_asan_link_order=0 \
    LSAN_OPTIONS=suppressions=build-asan/lsan.supp:print_suppressions=0 \
    LD_LIBRARY_PATH=build-asan java -Dspider.adapt="$PWD" -cp "$DEPS:build/classes" AsyncOrchestrationSuite
  LD_PRELOAD="$ASANLIB" ASAN_OPTIONS=detect_leaks=1:verify_asan_link_order=0 \
    LSAN_OPTIONS=suppressions=build-asan/lsan.supp:print_suppressions=0 \
    LD_LIBRARY_PATH=build-asan java -Dspider.adapt="$PWD" -cp "$DEPS:build/classes" ApiConsistencySuite
  echo "--- LSan L1/L3 异步（Future + 多源并发 + 销毁竞态）---"
  LD_PRELOAD="$ASANLIB" ASAN_OPTIONS=detect_leaks=1:verify_asan_link_order=0 \
    LSAN_OPTIONS=suppressions=build-asan/lsan.supp:print_suppressions=0 \
    LD_LIBRARY_PATH=build-asan java -Dspider.adapt="$PWD" -cp "$DEPS:build/classes" AsyncFutureSuite
  LD_PRELOAD="$ASANLIB" ASAN_OPTIONS=detect_leaks=1:verify_asan_link_order=0 \
    LSAN_OPTIONS=suppressions=build-asan/lsan.supp:print_suppressions=0 \
    LD_LIBRARY_PATH=build-asan java -Dspider.adapt="$PWD" -cp "$DEPS:build/classes" MultiSourceConcurrencySuite
  LD_PRELOAD="$ASANLIB" ASAN_OPTIONS=detect_leaks=1:verify_asan_link_order=0 \
    LSAN_OPTIONS=suppressions=build-asan/lsan.supp:print_suppressions=0 \
    LD_LIBRARY_PATH=build-asan java -Dspider.adapt="$PWD" -cp "$DEPS:build/classes" DestroyRaceSuite
  LD_PRELOAD="$ASANLIB" ASAN_OPTIONS=detect_leaks=1:verify_asan_link_order=0 \
    LSAN_OPTIONS=suppressions=build-asan/lsan.supp:print_suppressions=0 \
    LD_LIBRARY_PATH=build-asan java -Dspider.adapt="$PWD" -cp "$DEPS:build/classes" CloseRaceSuite
  echo "--- LSan 标准 Web API Fetch ---"
  LD_PRELOAD="$ASANLIB" ASAN_OPTIONS=detect_leaks=1:verify_asan_link_order=0 \
    LSAN_OPTIONS=suppressions=build-asan/lsan.supp:print_suppressions=0 \
    LD_LIBRARY_PATH=build-asan java -Dspider.adapt="$PWD" -cp "$DEPS:build/classes" WebApiSuite
  echo "--- LSan Fetch 标准一致性 ---"
  LD_PRELOAD="$ASANLIB" ASAN_OPTIONS=detect_leaks=1:verify_asan_link_order=0 \
    LSAN_OPTIONS=suppressions=build-asan/lsan.supp:print_suppressions=0 \
    LD_LIBRARY_PATH=build-asan java -Dspider.adapt="$PWD" -cp "$DEPS:build/classes" FetchConformanceSuite
  echo "--- LSan 真实 HTTP 性能（okhttp3 后端）---"
  LD_PRELOAD="$ASANLIB" ASAN_OPTIONS=detect_leaks=1:verify_asan_link_order=0 \
    LSAN_OPTIONS=suppressions=build-asan/lsan.supp:print_suppressions=0 \
    LD_LIBRARY_PATH=build-asan java -Dhttp.backend=okhttp3 -Dspider.adapt="$PWD" -cp "$DEPS:build/classes" RealHttpPerfSuite
  echo "--- LSan 真实源接口+并发搜索+代理数据 ---"
  LD_PRELOAD="$ASANLIB" ASAN_OPTIONS=detect_leaks=1:verify_asan_link_order=0 \
    LSAN_OPTIONS=suppressions=build-asan/lsan.supp:print_suppressions=0 \
    LD_LIBRARY_PATH=build-asan timeout 300 java -Dspider.adapt="$PWD" -cp "$DEPS:build/classes" RealSourceSuite
  echo "--- LSan 本地代理接口端到端闭环 ---"
  LD_PRELOAD="$ASANLIB" ASAN_OPTIONS=detect_leaks=1:verify_asan_link_order=0 \
    LSAN_OPTIONS=suppressions=build-asan/lsan.supp:print_suppressions=0 \
    LD_LIBRARY_PATH=build-asan timeout 180 java -Dspider.adapt="$PWD" -cp "$DEPS:build/classes" ProxyServletSuite
  echo "--- LSan 真实 NanoHTTPD server 代理闭环 ---"
  LD_PRELOAD="$ASANLIB" ASAN_OPTIONS=detect_leaks=1:verify_asan_link_order=0 \
    LSAN_OPTIONS=suppressions=build-asan/lsan.supp:print_suppressions=0 \
    LD_LIBRARY_PATH=build-asan timeout 180 java -Dspider.adapt="$PWD" -cp "$DEPS:build/classes" NanoProxySuite
fi
echo "== DONE =="
