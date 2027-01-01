package app.chat.file;

import java.io.IOException;
import java.io.InputStream;
import java.nio.file.Files;
import java.nio.file.Path;

/**
 * 存放文件内容的地方（ADR-0008）。第一版实现是 VPS 硬盘上的一个目录；
 * 以后要换成 R2 等对象存储，只需要再写一个实现并改配置，调用方不用改。
 *
 * <p>key 由服务器生成（见 {@link #newKey()}），绝不能直接用用户提供的文件名。
 * 权限检查（是不是会话成员）由调用方在调用之前做，这里只管存取。
 */
public interface FileStorage {

    /** 生成一个新的存储 key。 */
    String newKey();

    /** 把内容写到 key 下，返回写入的字节数。超过 maxBytes 时抛出 {@link FileTooLargeException}，不留下半个文件。 */
    long store(String key, InputStream content, long maxBytes) throws IOException;

    /**
     * 把本机上一个已经写好的文件放到 key 下（分片上传传完的文件），返回字节数；之后 source 不再存在。
     * 超过 maxBytes 时抛出 {@link FileTooLargeException}，source 留着。默认是复制再删，存在本机硬盘的实现直接改名
     */
    default long storeFile(String key, Path source, long maxBytes) throws IOException {
        if (Files.size(source) > maxBytes) {
            throw new FileTooLargeException(maxBytes);
        }
        long written;
        try (InputStream in = Files.newInputStream(source)) {
            written = store(key, in, maxBytes);
        }
        Files.deleteIfExists(source);
        return written;
    }

    /**
     * 把本机上一个已经写好的文件放一份到 key 下，返回字节数；source 留着，由调用方在入库成功以后删（入库失败还能再来一次）。
     * 超过 maxBytes 时抛出 {@link FileTooLargeException}。默认是复制，存在本机硬盘的实现不占两份空间
     */
    default long storeKeeping(String key, Path source, long maxBytes) throws IOException {
        try (InputStream in = Files.newInputStream(source)) {
            return store(key, in, maxBytes);
        }
    }

    /**
     * 让 to 也有 from 的内容（转发、存到「我的文件」、恢复旧版本）；以后删掉其中一个，另一个还在。
     * 默认是复制，存在本机硬盘的实现不占两份空间
     */
    default void copy(String from, String to) throws IOException {
        try (InputStream in = open(from)) {
            store(to, in, Long.MAX_VALUE);
        }
    }

    /**
     * key 在本机硬盘上的位置（给 ffmpeg 读视频截封面用，它要能来回跳着读）；存在别处（对象存储）的实现返回 null，
     * 这时就不做视频封面
     */
    default Path localPath(String key) {
        return null;
    }

    /** 打开 key 对应的内容；调用方负责关闭。 */
    InputStream open(String key) throws IOException;

    /** 删除；key 不存在也不报错。 */
    void delete(String key) throws IOException;
}
