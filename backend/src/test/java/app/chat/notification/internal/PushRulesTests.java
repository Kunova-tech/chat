package app.chat.notification.internal;

import static org.assertj.core.api.Assertions.assertThat;

import app.chat.conversation.MessageEvents.MessagePosted;
import java.time.DayOfWeek;
import java.time.Instant;
import java.time.LocalTime;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import org.junit.jupiter.api.Test;

/** 谁会收到推送、内容长什么样、免打扰时段 */
class PushRulesTests {

    private static final UUID ME = UUID.randomUUID();
    private static final UUID OTHER = UUID.randomUUID();

    private static MessagePosted event(String type, Set<UUID> mentions, boolean all, String preview, int files) {
        return new MessagePosted(UUID.randomUUID(), UUID.randomUUID(), UUID.randomUUID(), type,
            "channel".equals(type) ? "design" : null, 1, OTHER, preview, files, mentions, all, Map.of(ME, "all"), null, null,
            null, null, false);
    }

    @Test
    void voiceMessagesSayHowLongTheyAre() {
        var voice = new MessagePosted(UUID.randomUUID(), null, UUID.randomUUID(), "dm", null, 1, OTHER, "", 1, Set.of(),
            false, Map.of(ME, "all"), null, null, 12_400, null, false);
        assertThat(PushNotifier.payload(voice, "Ann", null, false, ME)).containsEntry("body", "🎤 语音 0:12");
        assertThat(PushNotifier.payload(voice, "Ann", null, true, ME)).containsEntry("body", "🎤 Voice message 0:12");
        var round = new MessagePosted(UUID.randomUUID(), null, UUID.randomUUID(), "dm", null, 1, OTHER, "", 1, Set.of(),
            false, Map.of(ME, "all"), null, null, null, 7_200, false);
        assertThat(PushNotifier.payload(round, "Ann", null, false, ME)).containsEntry("body", "📹 视频消息 0:07");
        assertThat(PushNotifier.payload(round, "Ann", null, true, ME)).containsEntry("body", "📹 Video message 0:07");
        assertThat(PushNotifier.clock(300)).isEqualTo("0:01");
        assertThat(PushNotifier.clock(65_000)).isEqualTo("1:05");
    }

    @Test
    void channelsNotifyEveryMessageUnlessMutedOrMentionsOnly() {
        // 频道（话题也是频道）和私聊一样：默认每条都推
        assertThat(PushNotifier.wants(event("channel", Set.of(), false, "hi", 0), ME, "all")).isTrue();
        assertThat(PushNotifier.wants(event("channel", Set.of(), false, "hi", 0), ME, "mentions")).isFalse();
        assertThat(PushNotifier.wants(event("channel", Set.of(ME), false, "hi", 0), ME, "mentions")).isTrue();
        assertThat(PushNotifier.wants(event("channel", Set.of(), true, "hi", 0), ME, "mentions")).isTrue();
        assertThat(PushNotifier.wants(event("channel", Set.of(ME), false, "hi", 0), ME, "none")).isFalse();
    }

    @Test
    void directMessagesNotifyUnlessMutedOrMentionsOnly() {
        assertThat(PushNotifier.wants(event("dm", Set.of(), false, "hi", 0), ME, "all")).isTrue();
        assertThat(PushNotifier.wants(event("group", Set.of(), false, "hi", 0), ME, "all")).isTrue();
        assertThat(PushNotifier.wants(event("group", Set.of(), false, "hi", 0), ME, "mentions")).isFalse();
        assertThat(PushNotifier.wants(event("group", Set.of(ME), false, "hi", 0), ME, "mentions")).isTrue();
        assertThat(PushNotifier.wants(event("dm", Set.of(), false, "hi", 0), ME, "none")).isFalse();
    }

    @Test
    void payloadNamesTheSenderAndChannel() {
        var photo = "/api/users/" + OTHER + "/avatar/0123456789";
        var channel = PushNotifier.payload(event("channel", Set.of(ME), false, "看一下", 0), "Ann", photo, false, ME);
        assertThat(channel).containsEntry("title", "Ann 提到了你 · #design").containsEntry("body", "看一下").containsEntry("mention", true);
        assertThat(channel).containsEntry("senderId", OTHER.toString()).containsEntry("senderAvatarUrl", photo);
        assertThat((String) channel.get("url")).startsWith("/t/");
        var files = PushNotifier.payload(event("dm", Set.of(), false, "", 3), "Ann", null, false, ME);
        assertThat(files).containsEntry("title", "Ann").containsEntry("body", "📎 3 个文件").containsEntry("mention", false);
        // 没有照片时 senderAvatarUrl 也在，是 null（桌面版退回默认图标）
        assertThat(files).containsEntry("senderId", OTHER.toString()).containsEntry("senderAvatarUrl", null);
        var english = PushNotifier.payload(event("dm", Set.of(), false, "", 1), "Ann", null, true, ME);
        assertThat(english).containsEntry("body", "📎 1 file");
    }

    private static String title(String type, String name, Set<UUID> mentions, boolean all, UUID replyTo, boolean english) {
        var event = new MessagePosted(UUID.randomUUID(), null, UUID.randomUUID(), type, name, 1, OTHER, "hi", 0, mentions, all,
            Map.of(ME, "all"), null, replyTo, null, null, false);
        return (String) PushNotifier.payload(event, "Ann", null, english, ME).get("title");
    }

    @Test
    void titlesSayWhatTheSenderDidToYou() {
        var me = Set.of(ME);
        assertThat(title("group", "项目群", me, false, null, false)).isEqualTo("Ann 提到了你 · 项目群");
        assertThat(title("group", "项目群", me, false, null, true)).isEqualTo("Ann mentioned you · 项目群");
        assertThat(title("group", null, me, false, null, true)).isEqualTo("Ann mentioned you");
        assertThat(title("channel", "design", Set.of(), true, null, false)).isEqualTo("Ann 提到了所有人 · #design");
        assertThat(title("channel", "design", Set.of(), true, null, true)).isEqualTo("Ann mentioned everyone · #design");
        // 又 @频道 又单独 @我：写「提到了你」
        assertThat(title("channel", "design", me, true, null, false)).isEqualTo("Ann 提到了你 · #design");
        assertThat(title("group", "项目群", Set.of(), false, ME, false)).isEqualTo("Ann 回复了你 · 项目群");
        assertThat(title("group", "项目群", Set.of(), false, ME, true)).isEqualTo("Ann replied to you · 项目群");
        // 回复我同时 @我：@ 优先
        assertThat(title("group", "项目群", me, false, ME, false)).isEqualTo("Ann 提到了你 · 项目群");
        // @ 的、回复的是别人，或者普通消息：和以前一样
        assertThat(title("group", "项目群", Set.of(UUID.randomUUID()), false, UUID.randomUUID(), false)).isEqualTo("Ann · 项目群");
        assertThat(title("channel", "design", Set.of(), false, null, false)).isEqualTo("Ann · #design");
        // 私聊只有名字
        assertThat(title("dm", null, me, false, ME, false)).isEqualTo("Ann");
    }

    @Test
    void editsSayTheMessageWasEdited() {
        var channel = PushNotifier.payload(event("channel", Set.of(ME), false, "改到四点", 0), "Ann", null, false, ME, true);
        assertThat(channel).containsEntry("title", "Ann 编辑了消息 · #design").containsEntry("body", "改到四点")
            .containsEntry("mention", true).containsEntry("edited", true);
        var dm = event("dm", Set.of(), false, "hi", 0);
        assertThat(PushNotifier.payload(dm, "Ann", null, false, ME, true)).containsEntry("title", "Ann 编辑了消息");
        assertThat(PushNotifier.payload(dm, "Ann", null, true, ME, true)).containsEntry("title", "Ann edited a message");
        assertThat(PushNotifier.payload(dm, "Ann", null, true, ME)).doesNotContainKey("edited");
    }

    private static final Set<DayOfWeek> NONE = Set.of();

    @Test
    void quietHoursWrapAroundMidnightInTheUsersTimeZone() {
        var night = new QuietHours(true, LocalTime.of(22, 0), LocalTime.of(8, 0), false, NONE, "Asia/Shanghai");
        // 上海 2026-12-02（周三）23:30 = UTC 15:30
        assertThat(night.quietAt(Instant.parse("2026-12-02T15:30:00Z"))).isTrue();
        // 上海 07:59
        assertThat(night.quietAt(Instant.parse("2026-12-02T23:59:00Z"))).isTrue();
        // 上海 08:00
        assertThat(night.quietAt(Instant.parse("2026-12-03T00:00:00Z"))).isFalse();
        // 上海 14:00
        assertThat(night.quietAt(Instant.parse("2026-12-03T06:00:00Z"))).isFalse();

        var lunch = new QuietHours(true, LocalTime.of(12, 0), LocalTime.of(13, 0), false, NONE, "Europe/London");
        assertThat(lunch.quietAt(Instant.parse("2026-12-03T12:30:00Z"))).isTrue();
        assertThat(lunch.quietAt(Instant.parse("2026-12-03T13:00:00Z"))).isFalse();

        var off = new QuietHours(false, LocalTime.of(0, 0), LocalTime.of(23, 59), false, QuietHours.WEEKEND, "Asia/Shanghai");
        assertThat(off.quietAt(Instant.parse("2026-12-05T06:00:00Z"))).isFalse();
    }

    @Test
    void chosenDaysAreQuietAllDayEvenWithoutDailyHours() {
        // 只开「周六周日全天」，每天的时段关着：以前做不到
        var weekends = new QuietHours(false, LocalTime.of(22, 0), LocalTime.of(8, 0), true, QuietHours.WEEKEND,
            "Asia/Shanghai");
        // 上海 2026-12-05 周六 14:00
        assertThat(weekends.quietAt(Instant.parse("2026-12-05T06:00:00Z"))).isTrue();
        // 上海 2026-12-04 周五 14:00、23:30（每天的时段没开）
        assertThat(weekends.quietAt(Instant.parse("2026-12-04T06:00:00Z"))).isFalse();
        assertThat(weekends.quietAt(Instant.parse("2026-12-04T15:30:00Z"))).isFalse();

        // 周五周六休息的地方
        var friSat = new QuietHours(true, LocalTime.of(22, 0), LocalTime.of(8, 0), true,
            Set.of(DayOfWeek.FRIDAY, DayOfWeek.SATURDAY), "Asia/Kuala_Lumpur");
        assertThat(friSat.quietAt(Instant.parse("2026-12-04T06:00:00Z"))).isTrue();
        // 周日 14:00 不是全天的日子，也不在 22:00–08:00
        assertThat(friSat.quietAt(Instant.parse("2026-12-06T06:00:00Z"))).isFalse();
        // 周日 23:30 在每天的时段里
        assertThat(friSat.quietAt(Instant.parse("2026-12-06T15:30:00Z"))).isTrue();
    }

    @Test
    void daysRoundTripThroughTheBitMask() {
        assertThat(QuietHours.mask(QuietHours.WEEKEND)).isEqualTo(96);
        assertThat(QuietHours.days(96)).isEqualTo(QuietHours.WEEKEND);
        assertThat(QuietHours.days(QuietHours.mask(Set.of(DayOfWeek.MONDAY, DayOfWeek.FRIDAY))))
            .containsExactlyInAnyOrder(DayOfWeek.MONDAY, DayOfWeek.FRIDAY);
    }
}
