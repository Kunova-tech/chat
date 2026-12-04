package app.chat.identity.internal;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatCode;

import app.chat.identity.UserEvents.AccessRevoked;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.CopyOnWriteArrayList;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;
import org.springframework.session.FindByIndexNameSessionRepository;
import org.springframework.session.MapSession;
import org.springframework.session.Session;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;

/** 收回访问时删会话出错（比如 Redis 连不上）：不往外抛，AccessRevoked 照样发（不连数据库和 Redis）。 */
@ExtendWith(OutputCaptureExtension.class)
class AccessRevokerTests {

    private final List<Object> published = new CopyOnWriteArrayList<>();

    @Test
    void publishesEvenWhenSignOutFails() {
        var revoker = new AccessRevoker(null, new Sessions(null, new BrokenSessions()), published::add);
        var userId = UUID.randomUUID();

        assertThatCode(() -> revoker.revoke(userId)).doesNotThrowAnyException();

        assertThat(published).containsExactly(new AccessRevoked(userId));
    }

    @Test
    void signOutFailureLogsWhoButNotWhy(CapturedOutput output) {
        var revoker = new AccessRevoker(null, new Sessions(null, new BrokenSessions()), published::add);
        var userId = UUID.randomUUID();

        revoker.revoke(userId);

        // 停用公司时一次收很多人：日志里要有是谁，但不记异常的内容
        assertThat(output.getOut()).contains("Signing out revoked user " + userId + " failed")
            .contains(IllegalStateException.class.getName())
            .doesNotContain("redis down");
    }

    @Test
    void afterCommitFailureDoesNotEscape() {
        var revoker = new AccessRevoker(null, new Sessions(null, new BrokenSessions()), published::add);
        var userId = UUID.randomUUID();
        TransactionSynchronizationManager.initSynchronization();
        try {
            revoker.revoke(userId);
            // 提交前什么都不做
            assertThat(published).isEmpty();
            for (TransactionSynchronization sync : TransactionSynchronizationManager.getSynchronizations()) {
                assertThatCode(sync::afterCommit).doesNotThrowAnyException();
            }
        } finally {
            TransactionSynchronizationManager.clearSynchronization();
        }
        assertThat(published).containsExactly(new AccessRevoked(userId));
    }

    @Test
    void listenerFailureDoesNotEscape() {
        var revoker = new AccessRevoker(null, new Sessions(null, new BrokenSessions()), event -> {
            throw new IllegalStateException("listener down");
        });

        assertThatCode(() -> revoker.revoke(UUID.randomUUID())).doesNotThrowAnyException();
    }

    /** 像 Redis 停了的会话仓库：一查就抛异常。 */
    private static final class BrokenSessions implements FindByIndexNameSessionRepository<Session> {

        @Override
        public Map<String, Session> findByIndexNameAndIndexValue(String indexName, String indexValue) {
            throw new IllegalStateException("redis down");
        }

        @Override
        public Session createSession() {
            return new MapSession();
        }

        @Override
        public void save(Session session) {
        }

        @Override
        public Session findById(String id) {
            return null;
        }

        @Override
        public void deleteById(String id) {
        }
    }
}
