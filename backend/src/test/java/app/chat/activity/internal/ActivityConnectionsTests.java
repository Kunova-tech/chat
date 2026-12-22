package app.chat.activity.internal;

import static org.assertj.core.api.Assertions.assertThat;

import app.chat.conversation.MessageEvents.ConversationRead;
import app.chat.support.IntegrationTest;
import com.zaxxer.hikari.HikariDataSource;
import java.util.ArrayList;
import java.util.UUID;
import java.util.concurrent.CyclicBarrier;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import javax.sql.DataSource;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.transaction.support.TransactionTemplate;

/**
 * 很多人同时标记已读，把数据库连接都占着的时候，不能再各自等第二个连接：
 * 以前会互相等满 30 秒，这期间整个后端谁的请求都回不了。
 */
class ActivityConnectionsTests extends IntegrationTest {

    @Autowired
    private ApplicationEventPublisher events;

    @Autowired
    private TransactionTemplate tx;

    @Autowired
    private DataSource dataSource;

    @Test
    void readingAtTheSameTimeDoesNotWaitForASecondConnection() throws Exception {
        int all = dataSource.unwrap(HikariDataSource.class).getMaximumPoolSize();
        var everyoneHoldsOne = new CyclicBarrier(all);
        try (var threads = Executors.newFixedThreadPool(all)) {
            var requests = new ArrayList<Future<?>>();
            for (int i = 0; i < all; i++) {
                requests.add(threads.submit(() -> tx.executeWithoutResult(status -> {
                    events.publishEvent(new ConversationRead(UUID.randomUUID(), UUID.randomUUID(), 1));
                    try {
                        everyoneHoldsOne.await(20, TimeUnit.SECONDS);
                    } catch (Exception e) {
                        throw new IllegalStateException(e);
                    }
                })));
            }
            long start = System.nanoTime();
            for (var request : requests) {
                request.get();
            }
            assertThat(TimeUnit.NANOSECONDS.toSeconds(System.nanoTime() - start)).isLessThan(25);
        }
    }
}
