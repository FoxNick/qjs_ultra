package com.fongmi.android.tv.bean;

/** 纯 Java stub：设备信息。 */
public class Device {
    private static final Device INSTANCE = new Device();
    public static Device get() { return INSTANCE; }
    public static Device objectFrom(String json) { return INSTANCE; }
    @Override public String toString() { return "{}"; }
}
