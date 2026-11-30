package androidx.media3.common.util;

/** 纯 Java 测试 stub：委托到上传包 com.github.catvod.utils.UriUtil 的 RFC-3986 resolve。 */
public final class UriUtil {
    private UriUtil() {}
    public static String resolve(String baseUri, String referenceUri) {
        return com.github.catvod.utils.UriUtil.resolve(baseUri, referenceUri);
    }
}
