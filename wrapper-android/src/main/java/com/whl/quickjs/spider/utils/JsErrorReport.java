package com.whl.quickjs.spider.utils;

import com.whl.quickjs.wrapper.QuickJSException;
import com.whl.quickjs.wrapper.QuickJSInterruptedException;

import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * JS 错误结构化报告（业务层异常链路的终点）。
 *
 * <p>目标（用户本轮要求）：JS 代码错误必须<b>报告源码位置</b>（file:line:col + stack），
 * 而不是崩溃引擎或 App。本类把异常链路各层形态统一解析：
 * <ul>
 *   <li>native 直接抛出的 {@link QuickJSException}（isJSError=true，message 含 message+stack）；</li>
 *   <li>经 {@code CompletableFuture} 包装后的 {@code ExecutionException}/{@code CompletionException}；</li>
 *   <li>业务层重抛的 RuntimeException。</li>
 * </ul>
 * 逐层解包直到找到 JS 原生异常，再提取 name/message/首个 {@code xxx.js:line:col} 位置与完整 stack。
 *
 * <p>铁律：不吞异常、不崩溃；纯新增工具类，不改 native、不改原版结构。
 */
public final class JsErrorReport {
    /** 匹配 stack 里的源码位置：syntax_err.js:1:9 / at <eval> (runtime_err.js:1:14)。 */
    private static final Pattern LOC = Pattern.compile("([^\\s()]+\\.js):(\\d+):(\\d+)");

    public final String name;
    public final String message;
    public final String file;
    public final int line;
    public final int column;
    public final String stack;
    public final boolean jsError;
    public final boolean interrupted;
    public final Throwable cause;

    private JsErrorReport(String name, String message, String file, int line, int column,
                          String stack, boolean jsError, boolean interrupted, Throwable cause) {
        this.name = name;
        this.message = message;
        this.file = file;
        this.line = line;
        this.column = column;
        this.stack = stack;
        this.jsError = jsError;
        this.interrupted = interrupted;
        this.cause = cause;
    }

    /** 是否有可用的源码位置。 */
    public boolean hasLocation() { return file != null && line > 0; }

    /** 人类可读的单行报告：{@code SyntaxError @ file.js:1:9 — message}。 */
    public String format() {
        StringBuilder sb = new StringBuilder();
        sb.append(name == null ? "JsError" : name);
        if (hasLocation()) sb.append(" @ ").append(file).append(':').append(line).append(':').append(column);
        if (message != null && !message.isEmpty()) sb.append(" — ").append(message);
        return sb.toString();
    }

    /** 完整报告（含 stack），用于日志/上报。 */
    public String formatDetailed() {
        StringBuilder sb = new StringBuilder(format());
        if (stack != null && !stack.isEmpty()) sb.append('\n').append(stack);
        return sb.toString();
    }

    /**
     * 从任意链路异常生成报告；非 JS 错误返回 {@code null}。
     */
    public static JsErrorReport from(Throwable t) {
        Throwable c = unwrapJs(t);
        if (c == null) return null;

        boolean jsErr = c instanceof QuickJSException && ((QuickJSException) c).isJSError();
        boolean itr = c instanceof QuickJSInterruptedException;
        String raw = c.getMessage() == null ? "" : c.getMessage();

        String name = jsErr ? "JsError" : (itr ? "JsInterrupted" : c.getClass().getSimpleName());
        String message = raw;
        String stack = "";

        String[] lines = raw.split("\\n", -1);
        // 协议一（业务层 async 包裹回传）："name\nmessage\n  at ...\n  at ..."
        // 首行恰为 XxxError，第二行是 message，其后是 stack。
        if (lines.length >= 2 && (lines[0].matches("[A-Za-z]*Error") || lines[0].endsWith("Exception"))) {
            name = lines[0];
            message = lines[1];
            StringBuilder sb = new StringBuilder();
            for (int i = 2; i < lines.length; i++) { if (i > 2) sb.append('\n'); sb.append(lines[i]); }
            stack = sb.toString();
        } else {
            // 协议二（native 直接抛）："message\n    at ..." 或 "SyntaxError: msg\n    at ..."。
            // 第一行是 message（可能带 "XxxError: " 前缀），其后所有缩进行是 stack。
            int nl = raw.indexOf('\n');
            String firstLine = nl >= 0 ? raw.substring(0, nl) : raw;
            stack = nl >= 0 ? raw.substring(nl + 1) : "";
            message = firstLine;
            int colon = firstLine.indexOf(": ");
            if (colon > 0) {
                String head = firstLine.substring(0, colon);
                if (head.matches("[A-Za-z]+Error") || head.equals("Error")) {
                    name = head;
                    message = firstLine.substring(colon + 2);
                }
            }
        }

        String file = null;
        int line = -1, col = -1;
        Matcher m = LOC.matcher(stack.isEmpty() ? raw : stack);
        if (m.find()) {
            file = m.group(1);
            try { line = Integer.parseInt(m.group(2)); } catch (NumberFormatException ignored) {}
            try { col = Integer.parseInt(m.group(3)); } catch (NumberFormatException ignored) {}
        }

        // 防御：无限递归的 stack 可达数千行，截断避免日志/内存爆炸（位置已在首行保留）。
        stack = truncateStack(stack);

        return new JsErrorReport(name, message, file, line, col, stack, jsErr, itr, c);
    }

    /** 截断过长 stack：最多保留前 24 行 + 省略提示，位置信息（首行）不受影响。 */
    private static String truncateStack(String stack) {
        if (stack == null || stack.isEmpty()) return stack;
        String[] lines = stack.split("\\n", -1);
        if (lines.length <= 24) return stack;
        StringBuilder sb = new StringBuilder();
        for (int i = 0; i < 24; i++) { if (i > 0) sb.append('\n'); sb.append(lines[i]); }
        sb.append("\n    ... (共 ").append(lines.length).append(" 行，已截断) ...");
        return sb.toString();
    }

    /** 逐层解包（含循环保护），返回链中第一个 JS 原生异常；找不到返回 null。 */
    private static Throwable unwrapJs(Throwable t) {
        int guard = 0;
        while (t != null && guard++ < 24) {
            if (t instanceof QuickJSException || t instanceof QuickJSInterruptedException) return t;
            Throwable c = t.getCause();
            if (c == null || c == t) break;
            t = c;
        }
        return null;
    }
}
