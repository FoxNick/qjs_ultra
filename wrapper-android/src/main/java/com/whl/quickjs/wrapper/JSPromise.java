/*
 * JSPromise.java - JS Promise 句柄。
 *
 * 持有同一个 JS Promise 引用，可查询状态、泵事件循环等待 settle、取 settled 结果。
 * 状态码与 QuickJS 一致：0=pending 1=fulfilled 2=rejected。
 * 铁律：用完 close()；pending 时取结果抛异常（不阻塞崩溃）。
 */
package com.whl.quickjs.wrapper;

/** JS Promise 句柄：状态查询 + 等待 settle + 取结果。 */
public final class JSPromise extends JSRef {

    public static final int PENDING   = 0;
    public static final int FULFILLED = 1;
    public static final int REJECTED  = 2;

    JSPromise(QuickJSIsolate owner, long contextHandle, long refHandle) {
        super(owner, contextHandle, refHandle);
    }

    /** 当前状态：{@link #PENDING}/{@link #FULFILLED}/{@link #REJECTED}，非 Promise 返回 -1。 */
    public int state() {
        ensureOpen();
        return owner.refPromiseState(refHandle);
    }

    /** 是否仍 pending。 */
    public boolean isPending() { return state() == PENDING; }

    /** 是否已 fulfilled。 */
    public boolean isFulfilled() { return state() == FULFILLED; }

    /** 是否已 rejected。 */
    public boolean isRejected() { return state() == REJECTED; }

    /**
     * 泵事件循环直到 Promise settle 或达到 maxTicks。
     *
     * @param maxTicks 最多泵送轮数（每轮 drain 一批 job）
     * @return settle 后的状态（FULFILLED/REJECTED）；仍 pending 返回 PENDING
     */
    public int awaitSettled(int maxTicks) {
        ensureOpen();
        int st = state();
        if (st < 0) throw new QuickJSException("JS ref is not a promise");
        for (int i = 0; i < maxTicks && st == PENDING; i++) {
            owner.pumpUntilIdle(contextHandle, 128);
            st = state();
        }
        return st;
    }

    /**
     * 取 settled 结果（fulfilled 的 value / rejected 的 reason）为句柄。
     * pending 时抛 QuickJSException。
     */
    public JSRef result() {
        ensureOpen();
        long h = owner.refPromiseResult(refHandle);
        if (h == 0) throw new QuickJSException("Failed to get promise result (maybe pending)");
        return owner.wrapRef(contextHandle, h);
    }
}
