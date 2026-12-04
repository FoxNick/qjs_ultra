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

    /**
     * 把源码里的裸 {@code __JS_SPIDER__} 标识符重写为 {@code globalThis.__JS_SPIDER__}。
     *
     * <p>#109 打磨：旧实现用 {@code String.replace} 无差别替换，会误伤字符串字面量与注释里的
     * 同名文本（如日志 {@code "__JS_SPIDER__ missing"} 被改成 {@code "globalThis.__JS_SPIDER__ missing"}，
     * 改变源作者意图）。现改为词法扫描：只在「代码态」且标识符边界处替换，
     * 字符串（' " `）、注释（// /* * /）内的出现原样保留。
     */
    private static final String SPIDER_TOKEN = "__JS_SPIDER__";
    private static final String SPIDER_TOKEN_FULL = "globalThis.__JS_SPIDER__";

    private static String rewriteSpiderToken(String s) {
        if (s == null || s.indexOf("__JS_SPIDER__") < 0) return s;
        // 已带前缀的出现直接跳过：扫描时若前一个标识符字符是 '.' 则不替换。
        StringBuilder out = new StringBuilder(s.length() + 32);
        final int n = s.length();
        int i = 0;
        char quote = 0;          // 当前字符串定界符：' " ` ；0=代码态
        boolean inLineComment = false;
        boolean inBlockComment = false;
        while (i < n) {
            char c = s.charAt(i);
            if (inLineComment) {
                out.append(c);
                if (c == '\n' || c == '\r') inLineComment = false;
                i++;
                continue;
            }
            if (inBlockComment) {
                out.append(c);
                if (c == '*' && i + 1 < n && s.charAt(i + 1) == '/') {
                    out.append('/'); i += 2; inBlockComment = false;
                } else i++;
                continue;
            }
            if (quote != 0) {
                out.append(c);
                if (c == '\\' && i + 1 < n) { out.append(s.charAt(i + 1)); i += 2; continue; }
                if (c == quote) quote = 0;
                i++;
                continue;
            }
            // 代码态：识别注释/字符串起点
            if (c == '/' && i + 1 < n && s.charAt(i + 1) == '/') {
                inLineComment = true; out.append(c); i++; continue;
            }
            if (c == '/' && i + 1 < n && s.charAt(i + 1) == '*') {
                inBlockComment = true; out.append(c); i++; continue;
            }
            if (c == '\'' || c == '"' || c == '`') { quote = c; out.append(c); i++; continue; }
            // 代码态：匹配 token 且左右均为标识符边界（避免替换 a__JS_SPIDER__ 或已有 globalThis. 前缀）
            if (s.startsWith(SPIDER_TOKEN, i) && isLeftBoundary(s, i - 1) && isRightBoundary(s, i + SPIDER_TOKEN.length())) {
                out.append(SPIDER_TOKEN_FULL);
                i += SPIDER_TOKEN.length();
                continue;
            }
            out.append(c);
            i++;
        }
        return out.toString();
    }

    /**
     * 左边界：前一个字符不能是标识符字符，也不能是 '.'——
     * 排除 '.' 是为了不把已有的 {@code globalThis.__JS_SPIDER__} 重复替换成
     * {@code globalThis.globalThis.__JS_SPIDER__}。
     */
    private static boolean isLeftBoundary(String s, int p) {
        if (p < 0 || p >= s.length()) return true;
        char ch = s.charAt(p);
        return !(Character.isLetterOrDigit(ch) || ch == '_' || ch == '$' || ch == '.');
    }

    /**
     * 右边界：后一个字符不能是标识符字符；'.' 允许——
     * {@code __JS_SPIDER__.init()} 的属性访问是合法替换场景。
     */
    private static boolean isRightBoundary(String s, int p) {
        if (p < 0 || p >= s.length()) return true;
        char ch = s.charAt(p);
        return !(Character.isLetterOrDigit(ch) || ch == '_' || ch == '$');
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
