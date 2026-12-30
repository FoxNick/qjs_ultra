/*
 * quickjs_handle.h - QuickJS wrapper 全局句柄表
 *
 * 通过 shared_ptr 消除 JNI 裸指针 TOCTOU 竞态：
 * - createContext: 创建 wrapper，包装为 shared_ptr 存入表，返回句柄 ID
 * - destroyContext: 先中断运行中的 JS，再擦除句柄；活动引用释放后才析构
 * - acquire(handle): 返回 shared_ptr 拷贝（安全强引用），不存在则 nullptr
 *
 * 生命周期保证：
 *   1. acquire() 原子返回 shared_ptr 拷贝，保证 wrapper 在整个 JNI 调用期间存活
 *   2. destroyContext() 擦除表项后，若其他线程持有 shared_ptr（活动 JNI 调用），
 *      wrapper 延迟到最后一个引用释放后才析构
 *   3. destroyContext() 先调用 interruptEvaluation() 中断运行中的 JS，
 *      避免析构等待无限循环
 *
 * Copyright (C) QuickJS Native 项目 contributors
 */
#ifndef QUICKJS_HANDLE_H
#define QUICKJS_HANDLE_H

#include <jni.h>
#include <memory>
#include <mutex>
#include <unordered_map>
#include <cstdint>
#include <new>
#include "quickjs_wrapper.h"

class QuickJSHandleTable {
public:
    using Handle = int64_t;
    using WrapperPtr = std::shared_ptr<QuickJSWrapper>;

    static QuickJSHandleTable& instance() {
        static QuickJSHandleTable inst;
        return inst;
    }

    /* 创建 wrapper 并注册，返回句柄 ID（>0），失败返回 0 */
    Handle create(JNIEnv *env, jobject thiz, JSRuntime *rt) {
        auto *raw = new(std::nothrow) QuickJSWrapper(env, thiz, rt);
        if (!raw) {
            /* OOM：释放 runtime 避免泄漏 */
            if (rt) {
                JS_FreeRuntime(rt);
            }
            return 0;
        }
        if (!raw->context || !raw->runtime) {
            /* 构造失败：析构函数会释放 runtime，只需 delete */
            delete raw;
            return 0;
        }
        WrapperPtr sp(raw);
        std::lock_guard<std::mutex> lock(mutex_);
        Handle ctxId = nextId_++;
        Handle rtId = nextId_++;
        /* 同时注册 context 句柄和 runtime 句柄，都指向同一 wrapper */
        table_[ctxId] = sp;
        runtimeTable_[rtId] = sp;
        /* P1: 注册 JSRuntime* → wrapper 映射，用于 runtime 级 JNI 入口安全查找 */
        runtimePtrTable_[raw->runtime] = sp;
        /* 在 wrapper 中保存 runtime 句柄 ID，用于销毁时联动擦除 */
        raw->runtimeHandle = rtId;
        return ctxId;
    }

    /* 销毁句柄：先中断运行中的 JS（若有），再擦除表项。
     * 若其他线程持有 shared_ptr（活动 JNI 调用），wrapper 延迟到其释放后析构。 */
    void destroy(Handle handle) {
        WrapperPtr sp;
        Handle rtId = 0;
        JSRuntime *rawRt = nullptr;
        {
            std::lock_guard<std::mutex> lock(mutex_);
            /* 先查 context 表 */
            auto it = table_.find(handle);
            if (it != table_.end()) {
                sp = it->second;
                rtId = sp->runtimeHandle;
                rawRt = sp->runtime;
                table_.erase(it);
            } else {
                /* 再查 runtime 表 */
                auto rit = runtimeTable_.find(handle);
                if (rit == runtimeTable_.end()) {
                    return;  /* 已销毁或不存在：幂等 */
                }
                sp = rit->second;
                rawRt = sp->runtime;
                rtId = sp->runtimeHandle;
                runtimeTable_.erase(rit);
                /* runtime 句柄销毁只擦除自身表项和 ptr 表 */
                if (rawRt) {
                    runtimePtrTable_.erase(rawRt);
                }
                return;  /* runtime 句柄销毁不触发 wrapper 析构 */
            }
            /* 联动擦除 runtime 表项 */
            if (rtId) {
                runtimeTable_.erase(rtId);
            }
            /* P1: 联动擦除 runtime 指针表项 */
            if (rawRt) {
                runtimePtrTable_.erase(rawRt);
            }
        }
        /* 在表锁外中断运行中的 JS，加速析构 */
        if (sp) {
            sp->interruptEvaluation();
            /* P1: 析构屏障——标记 alive=false 并等待所有活动调用退出 */
            sp->alive.store(false, std::memory_order_release);
            {
                std::unique_lock<std::mutex> lk(sp->callMutex);
                sp->destroyCv.wait(lk, [&sp] {
                    return sp->activeCalls.load(std::memory_order_acquire) == 0;
                });
            }
        }
        /* sp 在此作用域结束时释放；
         * 若有活动引用则仅减少引用计数，wrapper 仍存活；
         * 若是最后一个引用则触发析构。 */
    }

    /* 获取 wrapper 的安全强引用；句柄不存在返回 nullptr */
    WrapperPtr acquire(Handle handle) {
        std::lock_guard<std::mutex> lock(mutex_);
        /* 先查 context 表 */
        auto it = table_.find(handle);
        if (it != table_.end()) {
            return it->second;
        }
        /* 再查 runtime 表 */
        auto rit = runtimeTable_.find(handle);
        if (rit != runtimeTable_.end()) {
            return rit->second;
        }
        return nullptr;
    }

    /* P1: 通过裸 JSRuntime* 指针获取安全强引用。
     * 用于 runtime 级 JNI 入口（setMaxStackSize/runGC 等），
     * 避免直接 reinterpret_cast 后访问已释放的 runtime。
     * 句柄已销毁时返回 nullptr。 */
    WrapperPtr acquireByRuntime(JSRuntime *rt) {
        std::lock_guard<std::mutex> lock(mutex_);
        auto it = runtimePtrTable_.find(rt);
        if (it != runtimePtrTable_.end()) {
            return it->second;
        }
        return nullptr;
    }

private:
    QuickJSHandleTable() = default;
    QuickJSHandleTable(const QuickJSHandleTable&) = delete;
    QuickJSHandleTable& operator=(const QuickJSHandleTable&) = delete;
    std::mutex mutex_;
    /* context 句柄 → wrapper */
    std::unordered_map<Handle, WrapperPtr> table_;
    /* runtime 句柄 → wrapper（同一 wrapper 被 context 和 runtime 两个句柄引用） */
    std::unordered_map<Handle, WrapperPtr> runtimeTable_;
    /* P1: JSRuntime* → wrapper 映射，用于 runtime 级 JNI 入口安全查找 */
    std::unordered_map<JSRuntime*, WrapperPtr> runtimePtrTable_;
    Handle nextId_{1};
};

#endif // QUICKJS_HANDLE_H
