package app.chat.notification.internal;

import static org.assertj.core.api.Assertions.assertThat;

import java.time.Clock;
import java.time.Instant;
import java.time.ZoneId;
import java.util.HashMap;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.Test;

/** 桌面版断线后补弹用的「最近的通知」：号越来越大、过期、条数上限、读过的会话拿掉 */
class RecentNoticesTests {

    private static final UUID ME = UUID.randomUUID();
    private static final UUID OTHER = UUID.randomUUID();

    /** 能拨的钟 */
    private static final class TestClock extends Clock {
        Instant now = Instant.parse("2026-12-14T02:00:00Z");

        @Override
        public ZoneId getZone() {
            return ZoneId.of("UTC");
        }

        @Override
        public Clock withZone(ZoneId zone) {
            return this;
        }

        @Override
        public Instant instant() {
            return now;
        }
    }

    private static Map<String, Object> data(String body) {
        var data = new HashMap<String, Object>();
        data.put("title", "Ann");
        data.put("body", body);
        data.put("senderAvatarUrl", null);
        return data;
    }

    private static RecentNotices.Source message(UUID conversationId, long seq) {
        return new RecentNotices.Source(conversationId, UUID.randomUUID(), seq);
    }

    @Test
    void idsGrowAndOnlyNewerOnesComeBack() {
        var clock = new TestClock();
        var recent = new RecentNotices(clock);
        long start = recent.latest();
        var chat = UUID.randomUUID();
        var first = recent.record(ME, message(chat, 1), data("一"));
        var second = recent.record(ME, message(chat, 1), data("二"));
        recent.record(OTHER, message(chat, 1), data("别人的"));

        long firstId = (long) first.get("noticeId");
        assertThat((long) second.get("noticeId")).isGreaterThan(firstId);
        assertThat(firstId).isGreaterThan(start);
        assertThat(recent.after(ME, start)).extracting(n -> n.data().get("body")).containsExactly("一", "二");
        assertThat(recent.after(ME, firstId)).extracting(n -> n.data().get("body")).containsExactly("二");
        assertThat(recent.after(ME, firstId).get(0).withId()).containsEntry("noticeId", second.get("noticeId"));
    }

    @Test
    void oldOnesExpireAndThereIsACap() {
        var clock = new TestClock();
        var recent = new RecentNotices(clock);
        recent.record(ME, message(UUID.randomUUID(), 1), data("旧的"));
        clock.now = clock.now.plus(RecentNotices.KEEP).plusSeconds(1);
        for (int i = 0; i < RecentNotices.MAX_PER_USER + 5; i++) {
            recent.record(ME, message(UUID.randomUUID(), 1), data("新的 " + i));
        }
        var left = recent.after(ME, 0);
        assertThat(left).hasSize(RecentNotices.MAX_PER_USER);
        assertThat(left.get(0).data().get("body")).isEqualTo("新的 5");
    }

    @Test
    void readingDropsNoticesUpToThatMessageOnly() {
        var recent = new RecentNotices(new TestClock());
        var read = UUID.randomUUID();
        var unread = UUID.randomUUID();
        recent.record(ME, message(read, 1), data("读过了"));
        recent.record(ME, message(read, 2), data("刚到的"));
        recent.record(ME, message(unread, 1), data("还没读"));
        recent.record(ME, null, data("日历提醒"));
        recent.read(ME, read, 1);
        assertThat(recent.after(ME, 0)).extracting(n -> n.data().get("body")).containsExactly("刚到的", "还没读", "日历提醒");
    }

    @Test
    void idsAfterARestartAreStillBiggerThanBefore() {
        var clock = new TestClock();
        long before = (long) new RecentNotices(clock).record(ME, null, data("重启前")).get("noticeId");
        clock.now = clock.now.plusSeconds(60);
        long after = (long) new RecentNotices(clock).record(ME, null, data("重启后")).get("noticeId");
        assertThat(after).isGreaterThan(before);
    }
}
