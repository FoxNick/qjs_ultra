package com.github.catvod.utils.log;

/** 纯 Java stub：原版日志门面。 */
public class LOG {
    public static void e(String msg) { System.err.println("[LOG.e] " + msg); }
    public static void e(String tag, String msg) { System.err.println("[LOG.e][" + tag + "] " + msg); }
    public static void e(String tag, Throwable t) { System.err.println("[LOG.e][" + tag + "] " + t); }
    public static void e(Throwable t) { System.err.println("[LOG.e] " + t); }
    public static void d(String msg) { System.out.println("[LOG.d] " + msg); }
    public static void i(String msg) { System.out.println("[LOG.i] " + msg); }
}
