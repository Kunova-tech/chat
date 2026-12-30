package app.chat.file.internal;

import static org.assertj.core.api.Assertions.assertThat;

import app.chat.support.ApiClient;
import app.chat.support.IntegrationTest;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.attribute.FileTime;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.Callable;
import java.util.concurrent.CyclicBarrier;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

/** 分片上传传到网盘、传成新版本；没传完放着不管的会被清理 */
class UploadSessionTests extends IntegrationTest {

    @Autowired
    JdbcClient jdbc;

    @Autowired
    UploadSessions uploads;

    @Autowired
    DriveService drive;

    @Autowired
    PlatformTransactionManager transactions;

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

    private Path partOf(String id) {
        return filesRoot.toAbsolutePath().normalize().resolve(".uploads").resolve(id);
    }

    /** 文件存好了、写数据库时出错：进度和内容都还在，再来一次就行 */
    @Test
    void aFailedSaveCanBeTriedAgain() {
        var me = signedUp(uniqueEmail("retry-parts"), "Retry");
        var userId = UUID.fromString(me.get("/api/me").json().path("id").asString());
        var id = sent(me, "a.txt", "内容".getBytes());
        // 事务里先存，最后故意回滚
        var file = uploads.completed(UUID.fromString(id), userId);
        new TransactionTemplate(transactions).executeWithoutResult(status -> {
            drive.upload(userId, null, null, null, file);
            status.setRollbackOnly();
        });
        assertThat(partOf(id)).exists();
        assertThat(me.get("/api/drive/items").json().path("items").size()).isZero();

        var again = me.post("/api/drive/files?uploadId=" + id, null);
        assertThat(again.status()).as(again.body()).isEqualTo(201);
        assertThat(me.download("/api/drive/items/" + again.json().path("id").asString() + "/content").body())
            .isEqualTo("内容".getBytes());
        assertThat(partOf(id)).doesNotExist();
        // 用过了就没了
        assertThat(me.post("/api/drive/files?uploadId=" + id, null).status()).isEqualTo(404);
    }

    private static List<Integer> together(int count, Callable<Integer> each) throws Exception {
        var start = new CyclicBarrier(count);
        try (var pool = Executors.newFixedThreadPool(count)) {
            var running = new ArrayList<Future<Integer>>();
            for (int i = 0; i < count; i++) {
                running.add(pool.submit(() -> {
                    start.await();
                    return each.call();
                }));
            }
            var result = new ArrayList<Integer>();
            for (var r : running) {
                result.add(r.get(20, TimeUnit.SECONDS));
            }
            return result;
        }
    }

    @Test
    void theSameUploadTakenTwiceTogetherIsSavedOnce() throws Exception {
        var me = signedUp(uniqueEmail("twice-parts"), "Twice");
        for (int i = 0; i < 10; i++) {
            var id = sent(me, "f" + i + ".txt", new byte[5]);
            assertThat(together(2, () -> me.post("/api/drive/files?uploadId=" + id, null).status()))
                .containsOnlyOnce(201);
        }
        assertThat(me.get("/api/drive/items").json().path("items").size()).isEqualTo(10);
    }

    @Test
    void startingSeveralTogetherStaysWithinTheLimit() throws Exception {
        var me = signedUp(uniqueEmail("many-parts"), "Many");
        var body = Map.of("fileName", "x.bin", "size", 10);
        for (int i = 0; i < UploadSessions.OPEN_PER_USER - 1; i++) {
            assertThat(me.post("/api/uploads", body).status()).isEqualTo(201);
        }
        assertThat(together(4, () -> me.post("/api/uploads", body).status()))
            .containsExactlyInAnyOrder(201, 429, 429, 429);
    }

    /** 取消以后迟到的块、重复的取消：不留下锁 */
    /** 电脑卡死、直接关掉时没传完的没人取消：名额满了，自己 20 分钟没动静的让位，还在传的和别人的不动 */
    @Test
    void abandonedUploadsGiveWayWhenTheLimitIsReached() {
        var me = signedUp(uniqueEmail("stuck-parts"), "Stuck");
        var other = signedUp(uniqueEmail("other-parts"), "Other");
        var body = Map.of("fileName", "a.ARW", "size", 100);
        var mine = new ArrayList<String>();
        for (int i = 0; i < UploadSessions.OPEN_PER_USER; i++) {
            mine.add(me.post("/api/uploads", body).json().path("id").asString());
        }
        var others = other.post("/api/uploads", body).json().path("id").asString();
        assertThat(me.post("/api/uploads", body).status()).isEqualTo(429);

        var stuck = mine.getFirst();
        assertThat(me.putBytes("/api/uploads/" + stuck + "?offset=0", new byte[10]).status()).isEqualTo(200);
        jdbc.sql("UPDATE upload_sessions SET updated_at = now() - interval '21 minutes' WHERE id IN (:ids)")
            .param("ids", List.of(UUID.fromString(stuck), UUID.fromString(others))).update();
        assertThat(me.post("/api/uploads", body).status()).isEqualTo(201);
        assertThat(me.get("/api/uploads/" + stuck).status()).isEqualTo(404);
        assertThat(partOf(stuck)).doesNotExist();
        assertThat(me.get("/api/uploads/" + mine.get(1)).status()).isEqualTo(200);
        assertThat(other.get("/api/uploads/" + others).status()).isEqualTo(200);
        // 剩下的都是刚开始的：照样不让再开
        assertThat(me.post("/api/uploads", body).status()).isEqualTo(429);
    }

    @Test
    void lateRequestsLeaveNoLocksBehind() {
        var me = signedUp(uniqueEmail("late-parts"), "Late");
        var id = me.post("/api/uploads", Map.of("fileName", "x.bin", "size", 10)).json().path("id").asString();
        assertThat(me.delete("/api/uploads/" + id).status()).isEqualTo(204);
        assertThat(me.delete("/api/uploads/" + id).status()).isEqualTo(404);
        assertThat(me.putBytes("/api/uploads/" + id + "?offset=0", new byte[4]).status()).isEqualTo(404);
        assertThat(uploads.locksHeld()).isZero();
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
