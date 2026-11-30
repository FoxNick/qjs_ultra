package com.whl.quickjs.spider.utils;

/** JS 字符串转义、函数名校验（句柄式调用后不再需要参数字面量序列化/拼接）。 */
public final class SpiderUtils {
    private SpiderUtils() {}

    public static String sanitizeFuncName(String name) {
        if (name == null || !name.matches("[a-zA-Z_$][a-zA-Z0-9_$]*"))
            throw new IllegalArgumentException("Invalid function name: " + name);
        return name;
    }

    public static String asString(Object v) { return v == null ? "" : String.valueOf(v); }

    /** 尝试 JSON.parse，失败则作为字符串字面量（供 RawJs 表达式内嵌 extend）。 */
    public static String tryParseJson(String s) {
        if (s == null) return "null";
        String q = jsString(s);
        return "(function(){try{return JSON.parse(" + q + ");}catch(e){return " + q + ";}})()";
    }

    public static String jsString(String s) {
        StringBuilder sb = new StringBuilder(s.length() + 2); sb.append('"');
        for (int i = 0; i < s.length(); i++) {
            char c = s.charAt(i);
            switch (c) {
                case '\\': sb.append("\\\\"); break;
                case '"': sb.append("\\\""); break;
                case '\n': sb.append("\\n"); break;
                case '\r': sb.append("\\r"); break;
                case '\t': sb.append("\\t"); break;
                case '\b': sb.append("\\b"); break;
                case '\f': sb.append("\\f"); break;
                default:
                    if (c < 0x20) sb.append(String.format("\\u%04x", (int) c)); else sb.append(c);
            }
        }
        return sb.append('"').toString();
    }
}
