import com.whl.quickjs.wrapper.QuickJSIsolate;

import java.io.File;
import java.nio.file.Files;
import java.util.*;

/**
 * Fetch 标准一致性验证套件。
 *
 * <p>方法：同一份纯 JS 探针（tests/fetch-conformance.js）先在 Node.js 内置标准 Fetch(undici)
 * 上跑出基准，再把基准固化为本类的 EXPECTED；本套件在 QuickJS + webapi.js 上跑同一探针，
 * 逐字段对比。差异即为标准符合度缺陷。
 *
 * <p>覆盖 Headers / Response / Request / AbortController / AbortSignal / DOMException 的
 * 构造、属性、方法、迭代、错误形态与边界，共 49 项。
 * 异步 fetch 语义（网络/TYPE）在 WebApiSuite 单独验证。
 */
public class FetchConformanceSuite {
    static { System.loadLibrary("qjsiso"); }
    static int pass = 0, fail = 0;

    static void ok(String n, boolean c, String d) {
        if (c) { pass++; }
        else { fail++; System.out.println("FAIL   " + n + " :: " + d); }
    }

    /** Node.js 18.19 内置标准 Fetch(undici) 基准（已人工确认 R_static_text 为超集增强、F 项异步另测）。 */
    static final Map<String, Object> EXPECTED = new LinkedHashMap<String, Object>();
    static {
        EXPECTED.put("H_typeof", "function");
        EXPECTED.put("H_basic", Arrays.asList("application/json", "application/json", true, true));
        EXPECTED.put("H_append_merge", "1, 2");
        EXPECTED.put("H_set_overwrite", "9");
        EXPECTED.put("H_delete", false);
        EXPECTED.put("H_array_init", Arrays.asList("1", "2"));
        EXPECTED.put("H_headers_init", "1");
        EXPECTED.put("H_forEach_order", Arrays.asList("a=2", "m=3", "z=1"));
        EXPECTED.put("H_iter_keys_type", "ITERATOR");
        EXPECTED.put("H_iter_forof", Arrays.asList(Arrays.asList("a", "1"), Arrays.asList("b", "2")));
        EXPECTED.put("H_symbol_iterator", "function");
        EXPECTED.put("H_invalid_name", "THROW:TypeError");
        EXPECTED.put("H_invalid_name_throw", "THROW:TypeError");
        EXPECTED.put("H_invalid_value_throw", "THROW:TypeError");
        EXPECTED.put("H_getSetCookie", Arrays.asList("a=1", "b=2"));
        EXPECTED.put("H_get_null", null);
        EXPECTED.put("R_typeof", "function");
        EXPECTED.put("R_basic", Arrays.asList(201, "Created", true, "", "default", false, false, "1"));
        EXPECTED.put("R_ok", "THROW:RangeError");
        EXPECTED.put("R_default_status", 200);
        EXPECTED.put("R_status_range", "THROW:RangeError");
        EXPECTED.put("R_statusText_invalid", "THROW:TypeError");
        EXPECTED.put("R_null_body_204", "THROW:TypeError");
        EXPECTED.put("R_static_json", Arrays.asList(200, "application/json"));
        EXPECTED.put("R_static_text", "THROW:TypeError"); // Node18 无此静态方法，我们为超集增强，故跳过对比
        EXPECTED.put("R_static_error", Arrays.asList(0, "error", false));
        EXPECTED.put("R_static_redirect", Arrays.asList(302, "http://x/"));
        EXPECTED.put("R_redirect_invalid", "THROW:RangeError");
        EXPECTED.put("Q_typeof", "function");
        EXPECTED.put("Q_basic", Arrays.asList("http://x/", "POST", "1", "cors", "same-origin", "default", "follow", "about:client", "", false));
        EXPECTED.put("Q_method_normalize", Arrays.asList("GET", "del", "patch"));
        EXPECTED.put("Q_invalid_method", "THROW:TypeError");
        EXPECTED.put("Q_get_body_throw", "THROW:TypeError");
        EXPECTED.put("Q_bodyUsed", false);
        EXPECTED.put("Q_clone", Arrays.asList("POST", false));
        EXPECTED.put("A_typeof", Arrays.asList("function", "function"));
        EXPECTED.put("A_abort", Arrays.asList(false, true, "AbortError"));
        EXPECTED.put("A_abort_reason", "why");
        EXPECTED.put("A_abort_twice", Arrays.asList("first", "first"));
        EXPECTED.put("A_throwIfAborted", "stop");
        EXPECTED.put("A_static_abort", Arrays.asList(true, "AbortError"));
        EXPECTED.put("A_static_abort_reason", "x");
        EXPECTED.put("A_static_timeout", Arrays.asList(false, "undefined"));
        EXPECTED.put("A_signal_onabort", true);
        EXPECTED.put("A_event_props", Arrays.asList("abort", true));
        EXPECTED.put("A_listener_once", 1);
        EXPECTED.put("D_typeof", "function");
        EXPECTED.put("D_basic", Arrays.asList("AbortError", "msg", true));
        EXPECTED.put("F_typeof", "function");
    }

    static final Set<String> SKIP = new HashSet<String>(Arrays.asList("R_static_text", "F_forbidden_method"));

    static String read(String p) throws Exception {
        return new String(Files.readAllBytes(new File(p).toPath()), "UTF-8");
    }

    public static void main(String[] args) throws Exception {
        String base = System.getProperty("spider.adapt", ".");
        String assets = new File(base, "assets").getAbsolutePath();
        System.out.println("========== Fetch 标准一致性（Node 基准 vs QuickJS）==========");

        try (QuickJSIsolate iso = new QuickJSIsolate()) {
            long ctx = iso.createSubContext();
            iso.evaluate(ctx, "globalThis.setTimeout=function(){return 0;};", "stub.js");
            String webapi = read(new File(assets, "js/lib/webapi.js").getAbsolutePath());
            iso.evaluate(ctx, webapi, "webapi.js");
            String probe = read(new File(base, "tests/fetch-conformance.js").getAbsolutePath());
            String expr = probe + "\n; JSON.stringify(__probe());";
            Object raw = iso.evaluate(ctx, expr, "fetch-conformance.js");
            String json = String.valueOf(raw);

            // 用 Gson 解析为 Map（Gson 在依赖中）
            com.google.gson.JsonObject actual = com.google.gson.JsonParser.parseString(json).getAsJsonObject();
            com.google.gson.Gson gson = new com.google.gson.Gson();
            for (Map.Entry<String, Object> e : EXPECTED.entrySet()) {
                String k = e.getKey();
                if (SKIP.contains(k)) continue;
                com.google.gson.JsonElement exp = gson.toJsonTree(e.getValue());
                com.google.gson.JsonElement act = actual.get(k);
                ok(k, exp.equals(act), "exp=" + exp + " act=" + act);
            }
            iso.close();
        }

        System.out.println("========== RESULT: " + pass + " passed, " + fail + " failed ==========");
        if (fail > 0) System.exit(1);
    }
}
