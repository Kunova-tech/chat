package app.chat.file.internal;

import static org.assertj.core.api.Assertions.assertThat;

import app.chat.support.ApiClient;
import app.chat.support.IntegrationTest;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.attribute.FileTime;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.jdbc.core.simple.JdbcClient;

/** 分片上传传到网盘、传成新版本；没传完放着不管的会被清理 */
class UploadSessionTests extends IntegrationTest {

    @Autowired
    JdbcClient jdbc;

    @Autowired
    UploadSessions uploads;

    @Value("${chat.files.root}")
    Path filesRoot;

    /** 开始、一次传完，返回 uploadId */
    private static String sent(ApiClient client, String name, byte[] content) {
        var start = client.post("/api/uploads", Map.of("fileName", name, "size", content.length));
        assertThat(start.status()).as(start.body()).isEqualTo(201);
        var id = start.json().path("id").asString();
        var part = client.putBytes("/api/uploads/" + id + "?offset=0", content);
        assertThat(part.status()).as(part.body()).isEqualTo(200);
        return id;
    }

    @Test
    void finishedUploadsGoIntoTheDriveAndAsNewVersions() {
        var me = signedUp(uniqueEmail("drive-parts"), "Parts");
        var file = me.post("/api/drive/files?uploadId=" + sent(me, "报告.docx", "第一版".getBytes()), null);
        assertThat(file.status()).as(file.body()).isEqualTo(201);
        assertThat(file.json().path("name").asString()).isEqualTo("报告.docx");
        var itemId = file.json().path("id").asString();

        var version = me.post("/api/drive/items/" + itemId + "/versions?uploadId="
            + sent(me, "报告.docx", "第二版，长一点".getBytes()) + "&note=v2", null);
        assertThat(version.status()).as(version.body()).isEqualTo(201);
        assertThat(version.json().path("size").asLong()).isEqualTo("第二版，长一点".getBytes().length);
    }

    @Test
    void abandonedUploadsAreCleanedUp() throws Exception {
        var me = signedUp(uniqueEmail("idle-parts"), "Idle");
        var start = me.post("/api/uploads", Map.of("fileName", "big.bin", "size", 100));
        var id = UUID.fromString(start.json().path("id").asString());
        me.putBytes("/api/uploads/" + id + "?offset=0", new byte[40]);
        var part = filesRoot.toAbsolutePath().normalize().resolve(".uploads").resolve(id.toString());
        assertThat(part).exists();
        // 没有记录的旧内容（账号删了的）也删
        var orphan = part.resolveSibling(UUID.randomUUID().toString());
        Files.write(orphan, new byte[3]);
        Files.setLastModifiedTime(orphan, FileTime.from(Instant.now().minus(3, ChronoUnit.DAYS)));

        jdbc.sql("UPDATE upload_sessions SET updated_at = now() - interval '25 hours' WHERE id = :id")
            .param("id", id).update();
        uploads.cleanup();

        assertThat(part).doesNotExist();
        assertThat(orphan).doesNotExist();
        assertThat(me.get("/api/uploads/" + id).status()).isEqualTo(404);
    }
}
