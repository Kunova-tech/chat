package app.chat.file.internal;

import app.chat.file.FileStorage;
import app.chat.file.FileTooLargeException;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.util.UUID;
import java.util.regex.Pattern;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

/**
 * 把文件存在本机目录里（正式环境是 VPS 上的 /var/lib/chat/files，每天随备份一起加密传到异地）。
 * key 形如 "ab/abcdef01-...": 前两位做子目录，避免一个目录里堆几十万个文件。
 */
@Component
class LocalDiskFileStorage implements FileStorage {

    private static final Pattern KEY = Pattern.compile("[0-9a-f]{2}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}");

    private final Path root;

    LocalDiskFileStorage(@Value("${chat.files.root}") Path root) throws IOException {
        this.root = root.toAbsolutePath().normalize();
        Files.createDirectories(this.root);
    }

    @Override
    public String newKey() {
        String id = UUID.randomUUID().toString();
        return id.substring(0, 2) + "/" + id;
    }

    @Override
    public long store(String key, InputStream content, long maxBytes) throws IOException {
        Path target = resolve(key);
        Files.createDirectories(target.getParent());
        // 先写临时文件，写完再改名：写到一半出错不会留下残缺文件
        Path temp = Files.createTempFile(target.getParent(), ".upload-", ".tmp");
        try {
            long written;
            try (OutputStream out = Files.newOutputStream(temp)) {
                written = copyWithLimit(content, out, maxBytes);
            }
            Files.move(temp, target, StandardCopyOption.ATOMIC_MOVE);
            return written;
        } finally {
            Files.deleteIfExists(temp);
        }
    }

    /** 分片上传的文件就在同一块硬盘上（根目录的 .uploads 里）：直接改名，2 GB 也不用再复制一遍 */
    @Override
    public long storeFile(String key, Path source, long maxBytes) throws IOException {
        long size = Files.size(source);
        if (size > maxBytes) {
            throw new FileTooLargeException(maxBytes);
        }
        Path target = resolve(key);
        Files.createDirectories(target.getParent());
        try {
            Files.move(source, target, StandardCopyOption.ATOMIC_MOVE);
        } catch (java.nio.file.AtomicMoveNotSupportedException e) {
            // 不在同一块盘上（配置成别的目录了）：退回复制
            return FileStorage.super.storeFile(key, source, maxBytes);
        }
        return size;
    }

    /** 同一块硬盘上给文件多起一个名字（硬链接）：马上好、不多占空间，删掉其中一个名字另一个还在 */
    @Override
    public long storeKeeping(String key, Path source, long maxBytes) throws IOException {
        long size = Files.size(source);
        if (size > maxBytes) {
            throw new FileTooLargeException(maxBytes);
        }
        Path target = resolve(key);
        Files.createDirectories(target.getParent());
        try {
            Files.createLink(target, source);
        } catch (UnsupportedOperationException | java.nio.file.FileSystemException e) {
            // 不在同一块盘上，或者这种硬盘格式不支持：退回复制
            return FileStorage.super.storeKeeping(key, source, maxBytes);
        }
        return size;
    }

    /** 硬链接：同一份内容两个名字。存好的文件从不在原地改（改了内容就是新的 key），所以共用一份不会互相影响 */
    @Override
    public void copy(String from, String to) throws IOException {
        storeKeeping(to, resolve(from), Long.MAX_VALUE);
    }

    @Override
    public InputStream open(String key) throws IOException {
        return Files.newInputStream(resolve(key));
    }

    @Override
    public void delete(String key) throws IOException {
        Files.deleteIfExists(resolve(key));
    }

    @Override
    public Path localPath(String key) {
        return resolve(key);
    }

    /** 只接受 newKey() 生成的格式，并确认最终路径还在根目录里，防止 ../ 之类跳出去。 */
    private Path resolve(String key) {
        if (key == null || !KEY.matcher(key).matches()) {
            throw new IllegalArgumentException("Invalid storage key");
        }
        Path path = root.resolve(key).normalize();
        if (!path.startsWith(root)) {
            throw new IllegalArgumentException("Invalid storage key");
        }
        return path;
    }

    private static long copyWithLimit(InputStream in, OutputStream out, long maxBytes) throws IOException {
        byte[] buffer = new byte[64 * 1024];
        long total = 0;
        int n;
        while ((n = in.read(buffer)) != -1) {
            total += n;
            if (total > maxBytes) {
                throw new FileTooLargeException(maxBytes);
            }
            out.write(buffer, 0, n);
        }
        return total;
    }
}
