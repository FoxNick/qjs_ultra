package com.whl.quickjs.wrapper;

/**
 * ES 模块加载器：当 JS 侧执行 {@code import} 时，native 回调本接口按需提供模块源码或字节码。
 *
 * <p>注册方式：{@code QuickJSIsolate.setModuleLoader(loader)}。回调挂在 <b>JSRuntime</b> 上，
 * 整个 isolate 只需注册一次，父 context 与所有子 context 共享同一个 loader 实例
 * （各 context 首次 import 时分别触发回调，各自编译独立的 JSModuleDef，行为共享、状态隔离）。
 *
 * <p>两种模式：
 * <ul>
 *   <li>源码模式（默认）：{@link #isBytecodeMode()} 返回 false，实现 {@link #getModuleStringCode(String)}；</li>
 *   <li>字节码模式：{@link #isBytecodeMode()} 返回 true，实现 {@link #getModuleBytecode(String)}，
 *       字节码由 {@code QuickJSIsolate.compileModule(...)} 预编译得到。</li>
 * </ul>
 *
 * <p>{@link #moduleNormalizeName(String, String)} 用于把相对模块名归一化为绝对名（如补路径前缀、
 * 补 .js 后缀），返回 null 视为加载失败。
 */
public interface ModuleLoader {
    /** 字节码模式下返回模块字节码；源码模式可返回 null。 */
    default byte[] getModuleBytecode(String moduleName) {
        return null;
    }

    /** 源码模式下返回模块 JS 源码；字节码模式可返回 null。 */
    default String getModuleStringCode(String moduleName) {
        return null;
    }

    /** 是否使用字节码模式。 */
    default boolean isBytecodeMode() {
        return false;
    }

    /**
     * 归一化模块名。@param moduleBaseName 父模块名（可能为空）；@param moduleName 原始 import 名。
     * 返回归一化后的名字，null 视为失败。
     */
    default String moduleNormalizeName(String moduleBaseName, String moduleName) {
        return moduleName;
    }
}
