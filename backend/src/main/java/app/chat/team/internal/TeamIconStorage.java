package app.chat.team.internal;

import java.io.IOException;
import java.io.InputStream;
import java.nio.file.Files;
import java.nio.file.NoSuchFileException;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.util.UUID;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

/**
 * 团队图标存在头像目录（chat.avatars.root）的 teams 子目录里，跟着头像一起备份。
 * 每个团队一个文件「团队 id.jpg」，不用加数据库字段；地址里的版本号是文件的修改时间（十六进制毫秒），
 * 换了图标地址就变，浏览器会重新拿。文件名只由 UUID 拼出来，不会跑出根目录。
 */
@Component
class TeamIconStorage {

    private final Path root;

    TeamIconStorage(@Value("${chat.avatars.root}") Path avatarsRoot) throws IOException {
        this.root = avatarsRoot.resolve("teams").toAbsolutePath().normalize();
        Files.createDirectories(this.root);
    }

    /** 现在的版本号；没有图标返回 null。 */
    String version(UUID teamId) {
        try {
            return Long.toHexString(Files.getLastModifiedTime(path(teamId)).toMillis());
        } catch (NoSuchFileException e) {
            return null;
        } catch (IOException e) {
            return null;
        }
    }

    /** 图标的地址，带版本号，浏览器可以长期缓存。没有图标时返回 null。 */
    String url(UUID teamId) {
        var version = version(teamId);
        return version == null ? null : "/api/teams/" + teamId + "/icon/" + version;
    }

    /** 先写临时文件，写完再改名：写到一半出错不会留下残缺的图片。 */
    void put(UUID teamId, byte[] jpeg) throws IOException {
        Path temp = Files.createTempFile(root, ".icon-", ".tmp");
        try {
            Files.write(temp, jpeg);
            Files.move(temp, path(teamId), StandardCopyOption.ATOMIC_MOVE, StandardCopyOption.REPLACE_EXISTING);
        } finally {
            Files.deleteIfExists(temp);
        }
    }

    InputStream open(UUID teamId) throws IOException {
        return Files.newInputStream(path(teamId));
    }

    /** 文件不在也不报错；返回原来有没有。 */
    boolean delete(UUID teamId) throws IOException {
        return Files.deleteIfExists(path(teamId));
    }

    private Path path(UUID teamId) {
        return root.resolve(teamId + ".jpg");
    }
}
