package com.whl.quickjs.spider.loader;

import com.whl.quickjs.spider.utils.Module;
import com.github.catvod.utils.UriUtil;
import com.whl.quickjs.wrapper.ModuleLoader;
import com.whl.quickjs.wrapper.QuickJSIsolate;

import java.util.HashMap;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;

/**
 * Spider ES 模块加载器（字节码模式）——严格对齐上传包 Spider.java.createCtx() 的 loader 语义：
 *
 * <ul>
 *   <li>{@link #moduleNormalizeName(String, String)} 用 {@link UriUtil#resolve} 做 RFC-3986
 *       模块名归一化（与上传包一致）；</li>
 *   <li>{@link #isBytecodeMode()} 返回 true，走 {@link #getModuleBytecode(String)}；</li>
 *   <li>模块编译字节码 map 缓存：首次 import 某模块时 fetch→token 重写→
 *       {@link QuickJSIsolate#compileModule} 编译→put 进 map；后续命中直接返回。
 *       <b>按用户第 4 点要求：缓存是"懒"的、挂在 loader 里，不搞启动期父上下文拓扑预编译，
 *       只有第一个源执行稍慢，其余源直接复用字节码</b>。</li>
 * </ul>
 *
 * <p>注册在 runtime 级（{@code setModuleLoader} 一次），父 context 与所有子 context 共用同一
 * loader 实例；byte[] 是纯数据可跨 context 共享，各 context 首次 import 仍各自建独立
 * JSModuleDef，realm 隔离、无跨 context 悬空引用。
 */
public final class SpiderModuleLoader implements ModuleLoader {
    private final QuickJSIsolate iso;
    private final long compileCtx;
    /** 模块编译字节码缓存：canonicalName → byte[]（懒加载）。 */
    private final Map<String, byte[]> cache = new ConcurrentHashMap<>();

    /** 统计：编译次数 / 缓存命中次数，供测试验证"第一个源慢、后续快"。 */
    private volatile int compileCount = 0;
    private volatile int cacheHitCount = 0;

    public SpiderModuleLoader(QuickJSIsolate iso, long compileCtx) {
        if (iso == null) throw new NullPointerException();
        this.iso = iso;
        this.compileCtx = compileCtx;
    }

    @Override
    public boolean isBytecodeMode() { return true; }

    /** 与上传包一致：UriUtil.resolve(base, name)。 */
    @Override
    public String moduleNormalizeName(String baseModuleName, String moduleName) {
        if (moduleName == null) return null;
        String n = moduleName.trim();
        if (n.isEmpty()) return null;
        // 完整 URI（含自定义 scheme）原样返回；其余按 RFC-3986 相对解析。
        if (n.contains("://")) return n;
        String base = baseModuleName == null || baseModuleName.isEmpty() ? "assets://js/" : baseModuleName;
        String resolved = UriUtil.resolve(base, n);
        return resolved == null || resolved.isEmpty() ? n : resolved;
    }

    @Override
    public byte[] getModuleBytecode(String moduleName) {
        if (moduleName == null) return null;
        if (Boolean.getBoolean("spider.debug"))
            System.out.println("[loader] bytecode req: " + moduleName);
        String key = canonical(moduleName);
        byte[] hit = cache.get(key);
        if (hit != null) { cacheHitCount++; return hit; }

        // 上传包原版调用链：Module.get().fetch(moduleName)（Spider.createCtx() 同款），
        // Module 内部走 OkHttp.string/Asset.read + LruCache，双端靠 classpath 切实现。
        String code = Module.get().fetch(moduleName);
        if (code == null || code.isEmpty()) {
            if (Boolean.getBoolean("spider.debug"))
                System.out.println("[loader] NO SOURCE for: " + moduleName);
            return null;
        }
        // 与上传包一致：裸 __JS_SPIDER__ token 重写为 globalThis.__JS_SPIDER__，
        // 避免 ES module 严格模式下 ReferenceError。
        String rewritten = rewriteSpiderToken(code);
        // UMD 依赖兼容：drpy2.min.js 用 `import jinja from './jinja.min.js'`，
        // 但上传包 jinja.min.js 是 UMD（挂 globalThis.jinja，无 ES default 导出）。
        // 原版 quickjs module loader 会把此类模块全局对象当 default；这里等价补一条导出，
        // 使 drpy2 引擎可被 ES module import。仅此一个已知 UMD 依赖，最小面兼容。
        if (moduleName.endsWith("jinja.min.js") && !rewritten.contains("export default"))
            rewritten = rewritten + "\nexport default globalThis.jinja;\n";
        byte[] bc;
        synchronized (cache) {
            hit = cache.get(key);
            if (hit != null) { cacheHitCount++; return hit; }
            bc = iso.compileModule(compileCtx, rewritten, moduleName);
            if (bc != null) {
                cache.put(key, bc);
                compileCount++;
            }
        }
        return bc;
    }

    /** 源码模式下不使用；保留以兼容接口。 */
    @Override
    public String getModuleStringCode(String moduleName) {
        String code = Module.get().fetch(moduleName);
        return code == null ? null : rewriteSpiderToken(code);
    }

    private static String rewriteSpiderToken(String s) {
        return s.contains("__JS_SPIDER__")
                ? s.replace("__JS_SPIDER__", "globalThis.__JS_SPIDER__")
                : s;
    }

    /** 缓存 key：去掉 query/fragment 与末尾斜杠差异，保持写读一致。 */
    private static String canonical(String name) {
        String n = name.trim();
        int q = n.indexOf('?');
        if (q >= 0) n = n.substring(0, q);
        int h = n.indexOf('#');
        if (h >= 0) n = n.substring(0, h);
        return n;
    }

    public int compileCount() { return compileCount; }
    public int cacheHitCount() { return cacheHitCount; }
    public int cachedModules() { return cache.size(); }
}
