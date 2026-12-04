/*
 * OverloadDispatcher.java - 重载方法分发器（方案2：多态签名消歧）。
 *
 * 借鉴 DuktapeJava 的 JavaUtils.call(target, "putExtra(String,Float)", args)
 * 按类型签名精确选重载的思路，但适配到 qjs_final 的数据直通模型：
 *   - JS 传过来的值到 Java 后类型有限（String/Number/Boolean/Map/List/byte[]）；
 *   - @JSMethod(signature="putExtra(String,int)") 显式声明形参类型序列，
 *     消除 "Number 既可能是 int 又可能是 long/double" 的歧义；
 *   - 无 signature 时按实参运行时类型宽松匹配，保持向后兼容。
 *
 * 本类被 QuickJSIsolate.bind()（注解注入）与 SafeClassRegistry（白名单类桥）共用。
 * 纯 Java 实现，不触碰 native，异常一律以返回值 null 表示"无匹配"，由调用方抛 QuickJSException。
 */
package com.whl.quickjs.wrapper;

import java.lang.reflect.Method;
import java.util.List;

final class OverloadDispatcher {

    /** 显式 signature 解析结果。 */
    static final class Sig {
        final String name;      // 方法名（括号前）
        final String[] types;   // 形参类型 token（括号内，逗号分隔）
        Sig(String name, String[] types) { this.name = name; this.types = types; }
    }

    /** 候选方法：方法 + 声明形参类型（来自 signature 或反射）。 */
    static final class Candidate {
        final Method method;
        final Class<?>[] formals;
        final boolean explicit; // 是否来自显式 signature
        Candidate(Method method, Class<?>[] formals, boolean explicit) {
            this.method = method; this.formals = formals; this.explicit = explicit;
        }
    }

    private OverloadDispatcher() {}

    /** 解析 "putExtra(String,int)" -> name=putExtra, types=[String,int]。空串返回 null。 */
    static Sig parse(String signature) {
        if (signature == null || signature.trim().isEmpty()) return null;
        String s = signature.trim();
        int lp = s.indexOf('(');
        int rp = s.lastIndexOf(')');
        if (lp < 0 || rp < lp) return null; // 非法格式当作无 signature
        String name = s.substring(0, lp).trim();
        String inside = s.substring(lp + 1, rp).trim();
        String[] types = inside.isEmpty() ? new String[0] : inside.split(",");
        for (int i = 0; i < types.length; i++) types[i] = types[i].trim();
        return new Sig(name, types);
    }

    /** signature 类型 token -> 声明形参 Class；未知 token 返回 Object.class。 */
    static Class<?> typeOf(String token) {
        String t = token == null ? "" : token.trim().toLowerCase();
        switch (t) {
            case "string": case "str": case "java.lang.string": return String.class;
            case "int": case "integer": case "java.lang.integer": return int.class;
            case "long": case "java.lang.long": return long.class;
            case "double": case "java.lang.double": return double.class;
            case "float": case "java.lang.float": return float.class;
            case "short": case "java.lang.short": return short.class;
            case "byte": case "java.lang.byte": return byte.class;
            case "char": case "character": case "java.lang.character": return char.class;
            case "boolean": case "bool": case "java.lang.boolean": return boolean.class;
            case "bytes": case "byte[]": case "[b": return byte[].class;
            case "object": case "any": case "*": case "java.lang.object": return Object.class;
            case "map": case "java.util.map": return java.util.Map.class;
            case "list": case "java.util.list": return java.util.List.class;
            default: return Object.class;
        }
    }

    /**
     * 按实参从候选中选最佳重载。
     * 评分 = 各形参匹配分之和；显式 signature 的候选 +1 优先加权；返回 null 表示无匹配。
     */
    static Method resolve(List<Candidate> candidates, Object[] args) {
        Method best = null;
        int bestScore = Integer.MIN_VALUE;
        for (Candidate c : candidates) {
            int n = c.formals.length;
            if (n != args.length) continue;
            int score = c.explicit ? 1 : 0; // 显式声明优先
            boolean ok = true;
            for (int i = 0; i < n; i++) {
                int s = typeScore(args[i], c.formals[i]);
                if (s < 0) { ok = false; break; }
                score += s;
            }
            if (ok && score > bestScore) { bestScore = score; best = c.method; }
        }
        return best;
    }

    /**
     * 单个实参对形参类型的匹配分：-1=不匹配；0=Object 通配；10~100=具体匹配（越高越精确）。
     * 数字采用"就近"原则：Integer 实参对 int 声明得分最高，其次 long、float、double。
     */
    static int typeScore(Object arg, Class<?> formal) {
        if (formal == null) return -1;
        Class<?> f = box(formal);
        if (arg == null) {
            // null 只能赋给引用类型
            return f.isPrimitive() ? -1 : 5;
        }
        if (f == Object.class) return 0;
        // byte[] 特判
        if (f == byte[].class) return arg instanceof byte[] ? 100 : -1;
        if (f.isArray()) return arg.getClass().isArray() ? 50 : -1;
        // 数字族
        if (arg instanceof Number) {
            Number num = (Number) arg;
            if (f == Number.class) return 40;
            if (f == int.class || f == Integer.class) return 60 + (isIntegral(num) ? 40 : 0);
            if (f == long.class || f == Long.class) return 55 + (isIntegral(num) ? 35 : 0);
            if (f == short.class || f == Short.class) return 50 + (isIntegral(num) ? 30 : 0);
            if (f == byte.class || f == Byte.class) return 45 + (isIntegral(num) ? 25 : 0);
            if (f == float.class || f == Float.class) return 70;
            if (f == double.class || f == Double.class) return 65;
            return 30;
        }
        if (arg instanceof Boolean) return f == Boolean.class ? 100 : -1;
        if (arg instanceof CharSequence) {
            if (f == String.class) return 100;
            if (f == CharSequence.class) return 80;
            return -1;
        }
        if (arg instanceof java.util.Map) {
            if (f == java.util.Map.class) return 100;
            if (f.isAssignableFrom(arg.getClass())) return 70;
            return -1;
        }
        if (arg instanceof java.util.List) {
            if (f == java.util.List.class) return 100;
            if (f == java.util.Collection.class) return 80;
            if (f.isAssignableFrom(arg.getClass())) return 70;
            return -1;
        }
        if (f.isInstance(arg)) return f == Object.class ? 0 : 60;
        return -1;
    }

    private static boolean isIntegral(Number n) {
        return n instanceof Integer || n instanceof Long || n instanceof Short
            || n instanceof Byte || n instanceof java.math.BigInteger;
    }

    private static Class<?> box(Class<?> c) {
        if (!c.isPrimitive()) return c;
        if (c == int.class) return Integer.class;
        if (c == long.class) return Long.class;
        if (c == double.class) return Double.class;
        if (c == float.class) return Float.class;
        if (c == short.class) return Short.class;
        if (c == byte.class) return Byte.class;
        if (c == char.class) return Character.class;
        if (c == boolean.class) return Boolean.class;
        if (c == void.class) return Void.class;
        return c;
    }
}
