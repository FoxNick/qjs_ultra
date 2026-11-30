package com.whl.quickjs.spider.loader;

/** 源模块引导：把源模块导出挂到 globalThis.__JS_SPIDER__（等价上传包 spider.js 模板）。 */
public final class SpiderBootstrap {
    private SpiderBootstrap() {}

    public static final String SPIDER_GLOBAL = "__JS_SPIDER__";
    public static final String BOOTSTRAP_MODULE = "__spider_bootstrap__.js";
    /** drpy2 引擎模块名（上传包 assets/js/lib/drpy2.min.js）。 */
    public static final String DRPY_ENGINE = "assets://js/lib/drpy2.min.js";

    /**
     * 生成 bootstrap ES module 源码：import 源模块 → 发布 __JS_SPIDER__。
     * 兼容 __jsEvalReturn（cat）与 default（drpy/ESM）两种导出形态。
     */
    public static String source(String apiModuleName) {
        String api = apiModuleName.replace("\\", "\\\\").replace("'", "\\'");
        return "import * as spider from '" + api + "';\n"
                + "if (!globalThis.__JS_SPIDER__) {\n"
                + "  if (typeof spider.__jsEvalReturn === 'function') {\n"
                + "    globalThis.__JS_SPIDER__ = spider.__jsEvalReturn();\n"
                + "  } else if (spider.default) {\n"
                + "    globalThis.__JS_SPIDER__ = typeof spider.default === 'function' ? spider.default() : spider.default;\n"
                + "  } else {\n"
                + "    globalThis.__JS_SPIDER__ = spider;\n"
                + "  }\n"
                + "}\n";
    }

    /**
     * drpy 源（普通脚本 {@code var rule = {...}}）的引导模块：
     * import drpy2 引擎 → 内联源 rule 求值 → engine.init(rule) → 发布引擎接口到 __JS_SPIDER__。
     * 与上传包 drpy 框架一致：真正的 init/home/category/search/detail/play 由 drpy2 引擎提供，
     * rule 只是规则配置——这是让 drpy 源跑通接口的正确形态（原版 Spider 走 drpy 专用壳）。
     *
     * @param ruleSource drpy 源原文（含 var rule = {...}）
     */
    public static String drpySource(String ruleSource) {
        // 用 JSON 字符串字面量承载源码，避免引号/换行转义问题。
        String srcJs = jsString(ruleSource);
        return "import * as DRPYM from '" + DRPY_ENGINE + "';\n"
                + "var _D = DRPYM.default || DRPYM;\n"
                + "var _eng = (_D && _D.DRPY) ? _D.DRPY() : _D;\n"
                + "var _ruleSrc = " + srcJs + ";\n"
                + "var _rule = (function(){" + srcJs + "; return (typeof rule!=='undefined') ? rule : {};})();\n"
                + "try { _eng.init(_rule); } catch(e) { console.error('drpy init: '+e); }\n"
                + "globalThis.__DRPY_ENGINE__ = _eng;\n"
                + "globalThis.__JS_SPIDER__ = _eng;\n";
    }

    private static String jsString(String s) {
        if (s == null) return "\"\"";
        StringBuilder sb = new StringBuilder(s.length() + 2).append('"');
        for (int i = 0; i < s.length(); i++) {
            char c = s.charAt(i);
            switch (c) {
                case '\\': sb.append("\\\\"); break;
                case '"': sb.append("\\\""); break;
                case '\n': sb.append("\\n"); break;
                case '\r': sb.append("\\r"); break;
                case '\t': sb.append("\\t"); break;
                default:
                    if (c < 0x20) sb.append(String.format("\\u%04x", (int) c)); else sb.append(c);
            }
        }
        return sb.append('"').toString();
    }
}
