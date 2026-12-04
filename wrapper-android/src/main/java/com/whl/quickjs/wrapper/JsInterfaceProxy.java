/*
 * JsInterfaceProxy.java - 方案1：Java 接口 ← JS 实现代理。
 *
 * 借鉴 DuktapeJava 的 JavaUtils.newInstanceClass(接口) + JSInvocationHandler：
 * 让宿主定义一个 Java 接口，JS 侧传入一个函数或对象作为实现，Java 侧得到一个
 * 类型安全的接口实例；接口方法调用通过 InvocationHandler 转调 JS：
 *   - JS 实现为 function：忽略方法名直接调用该函数（对齐 DuktapeJava JSRef 语义），
 *     适合单方法回调接口（Runnable/OnClickListener 等）；
 *   - JS 实现为 object：按 Java 方法名以对象自身为 this 调用同名 JS 方法。
 *
 * 生命周期铁律（杜绝泄露/崩溃）：
 *   1. 构造时对传入的 JS 实现句柄做 dup()，得到独立引用，不依赖注入回调的临时句柄；
 *   2. 必须 close()（try-with-resources），幂等；close 后任何接口方法抛 QuickJSException 不崩溃；
 *   3. 每次方法调用的结果句柄在导出 Java 值后立即 close；仅当接口方法返回 JSRef 子类时
 *      把结果句柄原样交给调用方（由其负责 close）；
 *   4. 句柄归属构造时的 context，禁止跨 context 使用（native 侧校验）；
 *   5. Object 基础方法（toString/hashCode/equals）本地处理，不转调 JS。
 */
package com.whl.quickjs.wrapper;

import java.lang.reflect.InvocationHandler;
import java.lang.reflect.Method;
import java.lang.reflect.Proxy;

/**
 * Java 接口 ← JS 实现的类型安全代理。实现 AutoCloseable，务必 close() 释放句柄。
 *
 * @param <T> 宿主定义的 Java 接口类型
 */
public final class JsInterfaceProxy<T> implements AutoCloseable {

    private final QuickJSIsolate iso;
    /** dup 出的独立 JS 实现句柄（function 或 object），长期持有至 close。 */
    private final JSRef impl;
    /** Java 接口类型（诊断用）。 */
    private final Class<T> iface;
    /** Java 接口实例。 */
    private final T proxy;
    private volatile boolean closed = false;

    private JsInterfaceProxy(QuickJSIsolate iso, JSRef impl, Class<T> iface) {
        this.iso = iso;
        this.iface = iface;
        /* 关键：复制独立句柄，避免注入回调返回后 native 释放临时句柄导致悬空。 */
        this.impl = impl.dup();
        this.proxy = iface.cast(Proxy.newProxyInstance(
                iface.getClassLoader(), new Class<?>[]{iface}, new Handler()));
    }

    /**
     * 用 JS 函数/对象实现包装为 Java 接口实例。
     *
     * @param iso   JS 隔离运行时（实现句柄的归属方）
     * @param iface 宿主定义的 Java 接口
     * @param impl  JS 实现句柄（必须是 TYPE_FUNCTION 或 TYPE_OBJECT，源自 impl.context()）
     * @return 代理包装对象；调用 {@link #get()} 取接口实例，用完 {@link #close()}
     */
    public static <T> JsInterfaceProxy<T> create(QuickJSIsolate iso, Class<T> iface, JSRef impl) {
        if (iso == null) throw new NullPointerException("iso");
        if (iface == null || !iface.isInterface()) throw new IllegalArgumentException("iface must be an interface");
        if (impl == null) throw new NullPointerException("impl");
        int t = impl.typeOf();
        if (t != JSRef.TYPE_FUNCTION && t != JSRef.TYPE_OBJECT) {
            throw new QuickJSException("JS implementation must be function or object, type=" + t);
        }
        return new JsInterfaceProxy<>(iso, impl, iface);
    }

    /** 返回 Java 接口实例。 */
    public T get() {
        ensureOpen();
        return proxy;
    }

    /** 实现句柄归属的 context（断言用）。 */
    public long context() { return impl.context(); }

    /** 是否已关闭。 */
    public boolean isClosed() { return closed; }

    private void ensureOpen() {
        if (closed) throw new QuickJSException("JsInterfaceProxy has been closed");
    }

    /** 幂等释放实现句柄。 */
    @Override
    public void close() {
        if (closed) return;
        closed = true;
        try { impl.close(); } catch (Throwable ignored) {}
    }

    private final class Handler implements InvocationHandler {
        @Override
        public Object invoke(Object p, Method method, Object[] args) {
            String name = method.getName();
            int argc = args == null ? 0 : args.length;
            /* Object 基础方法本地处理 */
            if (argc == 0 && name.equals("toString")) return "JsInterfaceProxy<" + ifaceName() + ">";
            if (argc == 0 && name.equals("hashCode")) return System.identityHashCode(p);
            if (argc == 1 && name.equals("equals")) return p == args[0];
            ensureOpen();

            Object[] argv = args == null ? new Object[0] : args;
            boolean isFunction = impl.typeOf() == JSRef.TYPE_FUNCTION;
            JSRef result;
            if (isFunction) {
                /* function 实现：忽略方法名，直接调用 */
                result = impl.call(argv);
            } else {
                /* object 实现：按方法名以对象自身为 this 调用 */
                result = ((JSObject) impl).invoke(name, argv);
            }
            Class<?> ret = method.getReturnType();
            boolean handOff = JSRef.class.isAssignableFrom(ret); // 句柄移交调用方，不 close
            try {
                if (ret == void.class || ret == Void.class) return null;
                /* 接口方法直接返回 JSRef 句柄：交给调用方负责 close */
                if (handOff) {
                    if (!ret.isInstance(result)) {
                        throw new QuickJSException("JS return type not assignable to " + ret.getName());
                    }
                    return result; // 不 close
                }
                /* 数据直传：导出 Java 值并适配到返回类型 */
                Object adapted = coerce(result.toJava(), ret);
                // #109 打磨②：不可转换的结果在此抛带上下文的 QuickJSException，
                // 而非让 Proxy 层抛裸 ClassCastException（无方法名/期望类型，难以定位源问题）。
                if (adapted != null && !wrap(ret).isInstance(adapted)) {
                    throw new QuickJSException("JS impl for " + ifaceName() + "." + name
                            + "() returned " + adapted.getClass().getName()
                            + ", not assignable to " + ret.getName());
                }
                return adapted;
            } finally {
                if (!handOff) {
                    try { result.close(); } catch (Throwable ignored) {}
                }
            }
        }

        private String ifaceName() { return iface.getName(); }
    }

    /** 把 JS 导出的 Java 值适配到接口方法返回类型。 */
    private static Object coerce(Object v, Class<?> ret) {
        if (ret == void.class || ret == Void.class) return null;
        if (v == null) return primitiveDefault(ret);
        /* boolean 返回类型：接受 JS 布尔及 truthy 数值/字符串（对齐 Duktape 适配） */
        if (ret == boolean.class || ret == Boolean.class) {
            if (v instanceof Boolean) return v;
            if (v instanceof Number) return ((Number) v).doubleValue() != 0d;
            if (v instanceof CharSequence) return ((CharSequence) v).length() > 0;
            return v;
        }
        if (ret.isInstance(v)) return v;
        if (v instanceof Number) {
            Number n = (Number) v;
            if (ret == int.class || ret == Integer.class) return n.intValue();
            if (ret == long.class || ret == Long.class) return n.longValue();
            if (ret == double.class || ret == Double.class) return n.doubleValue();
            if (ret == float.class || ret == Float.class) return n.floatValue();
            if (ret == short.class || ret == Short.class) return n.shortValue();
            if (ret == byte.class || ret == Byte.class) return n.byteValue();
        }
        if (ret == String.class) return String.valueOf(v);
        return v;
    }

    /** 把 primitive class 映射到包装类，供 isInstance 校验（int.class.isInstance(1)==false）。 */
    private static Class<?> wrap(Class<?> t) {
        if (!t.isPrimitive()) return t;
        if (t == int.class) return Integer.class;
        if (t == long.class) return Long.class;
        if (t == double.class) return Double.class;
        if (t == float.class) return Float.class;
        if (t == short.class) return Short.class;
        if (t == byte.class) return Byte.class;
        if (t == char.class) return Character.class;
        if (t == boolean.class) return Boolean.class;
        if (t == void.class) return Void.class;
        return t;
    }

    private static Object primitiveDefault(Class<?> t) {
        if (t == int.class) return 0;
        if (t == long.class) return 0L;
        if (t == double.class) return 0d;
        if (t == float.class) return 0f;
        if (t == short.class) return (short) 0;
        if (t == byte.class) return (byte) 0;
        if (t == char.class) return (char) 0;
        if (t == boolean.class) return Boolean.FALSE;
        return null;
    }
}
