package com.whl.quickjs.wrapper;

import java.lang.annotation.ElementType;
import java.lang.annotation.Retention;
import java.lang.annotation.RetentionPolicy;
import java.lang.annotation.Target;

/*
 * JSMethod.java - 方法注入注解（多态签名消歧版）。
 *
 * 无 signature() 时行为与原版完全一致：以 Java 方法名注入，按实参宽松匹配（向后兼容）。
 * 设置 signature() 时按类型签名精确消歧重载，格式 "方法名(类型1,类型2,...)"，
 * 类型 token 见 OverloadDispatcher.typeOf（如 String/int/long/double/boolean/bytes/object）。
 * 多个同名重载各自声明不同 signature，注入到同一个 JS 名，由重载分发器按实参选择。
 */
@Retention(value = RetentionPolicy.RUNTIME)
@Target(value = {ElementType.METHOD})
public @interface JSMethod {
    /**
     * 可选类型签名，用于同名重载精确消歧；例 "putExtra(String,int)"。
     * 为空（默认）时退化为按方法名 + 实参宽松匹配。
     */
    String signature() default "";
}