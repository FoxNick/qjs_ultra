package com.whl.quickjs.binding;
import com.whl.quickjs.wrapper.Function;
import com.whl.quickjs.wrapper.JSMethod;
import com.whl.quickjs.wrapper.JSRef;
import com.whl.quickjs.wrapper.QuickJSIsolate;

import java.lang.reflect.InvocationTargetException;
import java.lang.reflect.Method;
import java.util.Map;

/**
 * 把业务对象上的 {@link Function}/{@link JSMethod} 方法作为"共享函数"安装到父 context。
 *
 * <p>与 {@code isolate.bind(ctx, receiver)}（仅绑定单个 context）不同，本安装器走
 * {@link QuickJSIsolate#installSharedFunction}，一次安装自动重放到所有现存与未来的子 context，
 * 契合"单运行时父子上下文"架构。@ContextSetter 用于把宿主 isolate 注入业务对象（深度交互）。
 */
public final class SharedBindingInstaller {
    private SharedBindingInstaller() {}

    public static int install(QuickJSIsolate iso, Object receiver) {
        if (iso == null || receiver == null) throw new NullPointerException();
        Class<?> cls = receiver.getClass();
        for (Method m : cls.getMethods()) {
            if (m.isAnnotationPresent(com.whl.quickjs.wrapper.ContextSetter.class)) {
                try { invokeSetter(m, receiver, iso); }
                catch (Throwable t) { throw new IllegalStateException("ContextSetter failed: " + m, t); }
            }
        }
        final int[] count = {0};
        for (Method m : cls.getMethods()) {
            Function fn = m.getAnnotation(Function.class);
            JSMethod jm = m.getAnnotation(JSMethod.class);
            if (fn == null && jm == null) continue;
            String name = (fn != null && !fn.name().isEmpty()) ? fn.name() : m.getName();
            final Method target = m;
            /* 句柄形参掩码：声明为 JSRef 子类（JSObject/JSArray/JSFunction/JSPromise）
               的形参位置由 native 以 JSRef 句柄传入；其余位置保持值直通，零开销。 */
            Class<?>[] formals = target.getParameterTypes();
            boolean[] refMask = new boolean[formals.length];
            for (int i = 0; i < formals.length; i++) {
                refMask[i] = JSRef.class.isAssignableFrom(formals[i]);
            }
            iso.installSharedFunction(name, args -> {
                try {
                    return target.invoke(receiver, adaptArgs(formals, args));
                } catch (InvocationTargetException e) {
                    Throwable c = e.getCause();
                    if (c instanceof RuntimeException) throw (RuntimeException) c;
                    throw new RuntimeException(c);
                } catch (IllegalAccessException e) {
                    throw new RuntimeException(e);
                }
            }, refMask);
            count[0]++;
        }
        return count[0];
    }

    private static void invokeSetter(Method m, Object receiver, QuickJSIsolate iso) throws Exception {
        Class<?>[] pt = m.getParameterTypes();
        if (pt.length == 1 && pt[0] == QuickJSIsolate.class) m.invoke(receiver, iso);
        else if (pt.length == 0) m.invoke(receiver);
        else throw new IllegalStateException("Unsupported @ContextSetter: " + m);
    }

    @SuppressWarnings("unchecked")
    private static Object[] adaptArgs(Class<?>[] formals, Object[] actual) {
        Object[] out = new Object[formals.length];
        for (int i = 0; i < formals.length; i++) {
            Object v = i < actual.length ? actual[i] : null;
            Class<?> t = formals[i];
            /* 句柄形参：native 已按掩码传入 JSRef，直接交给业务方法持有/操作。 */
            if (JSRef.class.isAssignableFrom(t)) {
                out[i] = v; /* 类型匹配由反射保证；不匹配时 invoke 抛异常，不静默 */
                continue;
            }
            /* 兼容：形参非 JSRef 但实参是 JSRef（例如注入函数签名改回 Map），
               用 toJava 导出为数据直通值，签名不变即可继续工作。 */
            if (v instanceof JSRef) v = ((JSRef) v).toJava();
            if (v == null) out[i] = def(t);
            else if (t.isInstance(v)) out[i] = v;
            else if (Map.class.isAssignableFrom(t) && v instanceof Map) out[i] = v;
            else if (v instanceof Number) {
                double d = ((Number) v).doubleValue();
                if (t == int.class || t == Integer.class) out[i] = (int) d;
                else if (t == long.class || t == Long.class) out[i] = (long) d;
                else if (t == boolean.class || t == Boolean.class) out[i] = d != 0;
                else out[i] = v;
            } else if (v instanceof Boolean && (t == boolean.class || t == Boolean.class)) out[i] = v;
            else out[i] = v;
        }
        return out;
    }

    private static Object def(Class<?> t) {
        if (t == int.class) return 0;
        if (t == long.class) return 0L;
        if (t == boolean.class) return false;
        if (t == double.class) return 0d;
        return null;
    }
}
