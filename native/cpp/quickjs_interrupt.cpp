/*
 * quickjs_interrupt.cpp - 执行中断/超时实现
 *
 * 移植自 quickjs-kt 的 quickjs_interrupt.c，适配当前 C++ 工程。
 * 使用 clock_gettime(CLOCK_MONOTONIC) 做超时判定，兼容 Android API 21+。
 *
 * 状态字段使用 std::atomic 而非 volatile，确保跨线程内存序安全。
 * handler 运行在 QuickJS 执行线程中，采用 relaxed/acquire-release 序：
 *   - requested: request 线程 store(release), handler load(acquire)
 *   - fired:     handler store(release), fired/reset 线程 load/store(acquire)
 *   - deadline:  reset 线程 store(release), handler load(relaxed)
 *
 * Copyright (C) QuickJS Native 项目 contributors
 */
#include "quickjs_interrupt.h"
#include "qjs_native.h"   /* 包含 quickjs.h，提供 JSRuntime / JS_SetInterruptHandler 完整定义 */
#include <stdlib.h>
#include <time.h>
#include <atomic>
#include <new>           /* std::nothrow */

typedef struct QjsInterruptState {
    std::atomic<int>      requested;     /* 请求中断标志 */
    std::atomic<int>      fired;         /* handler 已触发标志 */
    std::atomic<int64_t>  deadline_ms;   /* 单调毫秒，0 = 无 deadline */
} QjsInterruptState;

static int64_t qjs_now_ms(void) {
    struct timespec ts;
    clock_gettime(CLOCK_MONOTONIC, &ts);
    return (int64_t)ts.tv_sec * 1000 + ts.tv_nsec / 1000000;
}

int64_t qjs_now_monotonic_ms(void) {
    return qjs_now_ms();
}

static int qjs_interrupt_handler(JSRuntime *rt, void *opaque) {
    (void)rt;
    QjsInterruptState *state = (QjsInterruptState *)opaque;
    if (state == NULL) {
        return 0;
    }
    /* acquire: 与 request 线程的 store(release) 配对，确保看到最新请求 */
    if (state->requested.load(std::memory_order_acquire)) {
        state->fired.store(1, std::memory_order_release);
        return 1;
    }
    int64_t deadline = state->deadline_ms.load(std::memory_order_relaxed);
    if (deadline > 0 && qjs_now_ms() >= deadline) {
        state->fired.store(1, std::memory_order_release);
        return 1;
    }
    return 0;
}

void *qjs_interrupt_install(JSRuntime *rt) {
    /* calloc 返回的内存已经零初始化，但 std::atomic 构造函数需要正确调用；
     * 使用 new + placement 保证 atomic 初始化语义正确 */
    QjsInterruptState *state = new (std::nothrow) QjsInterruptState{};
    if (state == NULL) {
        return NULL;
    }
    JS_SetInterruptHandler(rt, qjs_interrupt_handler, state);
    return state;
}

void qjs_interrupt_free(JSRuntime *rt, void *state) {
    if (rt != NULL) {
        JS_SetInterruptHandler(rt, NULL, NULL);
    }
    delete static_cast<QjsInterruptState *>(state);
}

void qjs_interrupt_request(void *state) {
    if (state != NULL) {
        /* release: 与 handler 的 load(acquire) 配对 */
        static_cast<QjsInterruptState *>(state)->requested.store(1, std::memory_order_release);
    }
}

void qjs_interrupt_reset(void *state, int64_t timeout_ms) {
    QjsInterruptState *s = static_cast<QjsInterruptState *>(state);
    if (s != NULL) {
        s->requested.store(0, std::memory_order_relaxed);
        s->fired.store(0, std::memory_order_relaxed);
        s->deadline_ms.store(timeout_ms > 0 ? qjs_now_ms() + timeout_ms : 0,
                             std::memory_order_relaxed);
    }
}

int qjs_interrupt_fired(void *state) {
    return state != NULL &&
           static_cast<QjsInterruptState *>(state)->fired.load(std::memory_order_acquire);
}
