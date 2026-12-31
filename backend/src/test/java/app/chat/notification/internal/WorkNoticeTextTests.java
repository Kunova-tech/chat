package app.chat.notification.internal;

import static org.assertj.core.api.Assertions.assertThat;

import app.chat.work.WorkEvents.Told;
import app.chat.work.WorkMornings.Going;
import app.chat.work.WorkMornings.Late;
import app.chat.work.WorkMornings.Morning;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.Test;

/** 工作通知、早上的提醒怎么写（ADR-0044）。 */
class WorkNoticeTextTests {

    private static final UUID ITEM = UUID.randomUUID();

    private static Told told(String kind, Map<String, Object> detail) {
        return new Told(UUID.randomUUID(), kind, ITEM, "修摄像头", "2027-01-05", "Daniel", detail);
    }

    @Test
    void oneItemSaysWhatHappenedAndWhy() {
        var back = WorkNoticeListener.payload(List.of(told("returned", Map.of("reason", "还是没有画面"))), false);
        assertThat(back).containsEntry("title", "退回给你了").containsEntry("body", "修摄像头\n还是没有画面")
            .containsEntry("url", "/work?item=" + ITEM);
        assertThat(WorkNoticeListener.payload(List.of(told("assigned", Map.of())), true))
            .containsEntry("title", "New work from Daniel").containsEntry("body", "修摄像头\nDue 5 Jan");
        assertThat(WorkNoticeListener.payload(List.of(told("removed", Map.of())), false)).containsEntry("url", "/work");
        assertThat(WorkNoticeListener.payload(List.of(told("told", Map.of("name", "Kai Xin"))), false))
            .containsEntry("title", "Daniel 派了工作给 Kai Xin").containsEntry("body", "修摄像头");
    }

    @Test
    void theMorningIsOneNotice() {
        var worker = WorkMorningJob.payload(new Morning(1, 2, 0, null, null, List.of(), List.of()), false);
        assertThat(worker).containsEntry("body", "1 项超时，2 项今天到期").containsEntry("url", "/work");
        var single = WorkMorningJob.payload(new Morning(0, 1, 0, "修摄像头", ITEM, List.of(), List.of()), false);
        assertThat(single).containsEntry("body", "修摄像头：今天到期").containsEntry("url", "/work?item=" + ITEM);
        var head = WorkMorningJob.payload(new Morning(0, 0, 0, null, null, List.of(new Late("Kai Xin", 2)),
            List.of(new Going("Zhi Hao", "leave", "2027-01-08"))), false);
        assertThat(head).containsEntry("body", "你的人超时了：Kai Xin 2\nZhi Hao 1月8日离职，工作还没交接");
    }

    @Test
    void nineToTenInTheirOwnTimeZone() {
        var zone = ZoneId.of("Asia/Kuala_Lumpur");
        assertThat(WorkMorningJob.dueOn(Instant.parse("2027-01-04T00:59:00Z"), zone)).isNull();
        assertThat(WorkMorningJob.dueOn(Instant.parse("2027-01-04T01:00:00Z"), zone)).isEqualTo(LocalDate.of(2027, 1, 4));
        assertThat(WorkMorningJob.dueOn(Instant.parse("2027-01-04T02:00:00Z"), zone)).isNull();
    }
}
