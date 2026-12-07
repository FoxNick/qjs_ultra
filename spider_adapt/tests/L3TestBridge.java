import com.whl.quickjs.spider.engine.QuickJsEngine;

import java.util.concurrent.CompletableFuture;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;

/**
 * L1 清理后的统一测试桥：把 L3 的 {@code submitBodyTx(...).get()} 收敛为同步语义，
 * 语义等同已删除的 {@code callAsyncInline}（body 求值 + __spider_ret 传值 + 异常原样抛出）。
 *
 * <p>唯一的桥接职责是解包 {@link ExecutionException}——把 cause 还原为原始
 * {@code QuickJSException}（含 isJSError/stack），使 {@code expectJsError} 等断言无需改动。
 * 所有真正的并发/超时/收敛仍由 L3 统一事件循环负责，桥里不含任何额外执行逻辑。
 */
public final class L3TestBridge {
    static { System.loadLibrary("qjsiso"); }
    private L3TestBridge() {}

    /** body 求值（同步等待），异常原样抛出。 */
    public static Object call(QuickJsEngine e, long ctx, String body, String tag, long timeoutMs) {
        CompletableFuture<Object> f = e.submitBodyTx(ctx, body, tag, timeoutMs);
        try {
            return f.get(timeoutMs + 5000L, TimeUnit.MILLISECONDS);
        } catch (ExecutionException ex) {
            Throwable c = ex.getCause();
            if (c instanceof RuntimeException) throw (RuntimeException) c;
            if (c instanceof Error) throw (Error) c;
            throw new RuntimeException(c);
        } catch (InterruptedException ex) {
            Thread.currentThread().interrupt();
            throw new RuntimeException("interrupted", ex);
        } catch (TimeoutException ex) {
            throw new RuntimeException("async body timeout", ex);
        }
    }
}
