//
// Decompiled by Jadx - 524ms
//
package com.whl.quickjs.wrapper;

public interface ModuleLoader {
    default byte[] getModuleBytecode(String str) {
        return null;
    }

    default String getModuleStringCode(String str) {
        return null;
    }

    default boolean isBytecodeMode() {
        return false;
    }

    default String moduleNormalizeName(String str, String str2) {
        return str2;
    }
}
