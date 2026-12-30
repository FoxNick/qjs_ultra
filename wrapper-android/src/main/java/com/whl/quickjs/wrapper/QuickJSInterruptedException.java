package com.whl.quickjs.wrapper;

/**
 * 当 JS 执行被 {@link QuickJSContext#interruptEvaluation()} 或
 * {@link QuickJSContext#setEvaluationTimeout(long)} 触发的中断终止时抛出。
 *
 * 继承自 {@link QuickJSException}，现有 catch(QuickJSException) 代码无需修改。
 */
public class QuickJSInterruptedException extends QuickJSException {

    public QuickJSInterruptedException(String message) {
        super(message, true);
    }
}
