import com.github.catvod.utils.Asset;

import java.io.File;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.HashMap;
import java.util.Map;

/**
 * 纯 Java 测试供源辅助——已按"原版结构 + 真实后端"收敛：
 * 内存源/磁盘源统一经 {@link Asset} 注册表与路径映射，供原版 Module.fetch() 取用。
 * 不再有自造 HttpProvider/SourceProvider；HTTP 全部走 {@link TestBackend} 真本地服务。
 */
final class TestProviders {
    /** 兼容既有测试的源辅助：put 写 Asset 注册表，fetch 走 Asset.read（原版路径）。 */
    static final class DiskSource {
        private final String assetsRoot;
        private final String sourcesRoot;

        DiskSource(String assetsRoot, String sourcesRoot) {
            this.assetsRoot = assetsRoot; this.sourcesRoot = sourcesRoot;
        }

        void put(String name, String source) { Asset.put(name, source); }

        String fetch(String name) { return Asset.read(name); }
    }
}
