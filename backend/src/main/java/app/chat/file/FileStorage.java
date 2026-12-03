package app.chat.file;

import java.io.IOException;
import java.io.InputStream;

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

    /** 打开 key 对应的内容；调用方负责关闭。 */
    InputStream open(String key) throws IOException;

    /** 删除；key 不存在也不报错。 */
    void delete(String key) throws IOException;
}
