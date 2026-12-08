package app.chat.calendar.internal;

import static org.assertj.core.api.Assertions.assertThat;

import java.time.Instant;
import java.time.ZoneId;
import java.util.List;
import org.junit.jupiter.api.Test;

/** 重复事件怎么展开：每天、工作日、每周、每月（31 号）、夏令时、跨天、全天、下一次提醒 */
class SeriesTests {

    private static Instant at(String iso) {
        return Instant.parse(iso);
    }

    private static List<String> starts(Series series, String from, String to) {
        return series.between(at(from), at(to)).stream().map(o -> o.start().toString()).toList();
    }

    private static Series timed(String start, String end, String zone, String recurrence) {
        return new Series(at(start), at(end), false, ZoneId.of(zone), recurrence);
    }

    @Test
    void aSingleEventAppearsOnlyWhereItOverlaps() {
        var series = timed("2026-12-08T10:00:00Z", "2026-12-08T11:00:00Z", "UTC", "none");
        assertThat(starts(series, "2026-12-08T00:00:00Z", "2026-12-09T00:00:00Z")).containsExactly("2026-12-08T10:00:00Z");
        assertThat(starts(series, "2026-12-08T10:59:00Z", "2026-12-09T00:00:00Z")).hasSize(1);
        assertThat(starts(series, "2026-12-08T11:00:00Z", "2026-12-09T00:00:00Z")).isEmpty();
        assertThat(starts(series, "2026-12-01T00:00:00Z", "2026-12-08T10:00:00Z")).isEmpty();
    }

    @Test
    void dailyRepeatsEveryDayButNotBeforeTheFirst() {
        var series = timed("2026-12-08T10:00:00Z", "2026-12-08T11:00:00Z", "UTC", "daily");
        assertThat(starts(series, "2026-12-01T00:00:00Z", "2026-12-11T00:00:00Z")).containsExactly(
            "2026-12-08T10:00:00Z", "2026-12-09T10:00:00Z", "2026-12-10T10:00:00Z");
    }

    @Test
    void weekdaysSkipSaturdayAndSundayInTheEventsZone() {
        // 2026-12-04 是周五
        var series = timed("2026-12-04T09:00:00Z", "2026-12-04T09:30:00Z", "UTC", "weekdays");
        assertThat(starts(series, "2026-12-04T00:00:00Z", "2026-12-11T00:00:00Z")).containsExactly(
            "2026-12-04T09:00:00Z", "2026-12-07T09:00:00Z", "2026-12-08T09:00:00Z", "2026-12-09T09:00:00Z",
            "2026-12-10T09:00:00Z");
    }

    @Test
    void weekdaysUseTheLocalDayNotTheUtcDay() {
        // 东京 2026-12-07（周一）早 8 点 = UTC 周日 23:00：在东京是工作日
        var series = timed("2026-12-06T23:00:00Z", "2026-12-07T00:00:00Z", "Asia/Tokyo", "weekdays");
        assertThat(starts(series, "2026-12-06T00:00:00Z", "2026-12-13T00:00:00Z")).containsExactly(
            "2026-12-06T23:00:00Z", "2026-12-07T23:00:00Z", "2026-12-08T23:00:00Z", "2026-12-09T23:00:00Z",
            "2026-12-10T23:00:00Z");
    }

    @Test
    void weeklyKeepsTheSameWeekday() {
        var series = timed("2026-12-08T10:00:00Z", "2026-12-08T11:00:00Z", "UTC", "weekly");
        assertThat(starts(series, "2026-12-01T00:00:00Z", "2027-01-06T00:00:00Z")).containsExactly(
            "2026-12-08T10:00:00Z", "2026-12-15T10:00:00Z", "2026-12-22T10:00:00Z", "2026-12-29T10:00:00Z",
            "2027-01-05T10:00:00Z");
    }

    @Test
    void monthlyOnThe31stSkipsShortMonths() {
        var series = timed("2026-01-31T10:00:00Z", "2026-01-31T11:00:00Z", "UTC", "monthly");
        assertThat(starts(series, "2026-01-01T00:00:00Z", "2026-06-30T00:00:00Z")).containsExactly(
            "2026-01-31T10:00:00Z", "2026-03-31T10:00:00Z", "2026-05-31T10:00:00Z");
    }

    @Test
    void theLocalClockTimeSurvivesDaylightSavingChange() {
        // 柏林 2026-03-29 凌晨 2 点切夏令时：每天早 9 点，前一天 UTC 8 点，后一天 UTC 7 点
        var series = timed("2026-03-26T08:00:00Z", "2026-03-26T09:00:00Z", "Europe/Berlin", "daily");
        assertThat(starts(series, "2026-03-27T00:00:00Z", "2026-03-31T00:00:00Z")).containsExactly(
            "2026-03-27T08:00:00Z", "2026-03-28T08:00:00Z", "2026-03-29T07:00:00Z", "2026-03-30T07:00:00Z");
        var all = series.between(at("2026-03-29T00:00:00Z"), at("2026-03-30T00:00:00Z"));
        assertThat(all.getFirst().end()).isEqualTo(at("2026-03-29T08:00:00Z"));
    }

    @Test
    void aLocalTimeThatDoesNotExistMovesForward() {
        // 02:30 在 2026-03-29 的柏林不存在，顺延到 03:30（UTC 01:30）
        var series = timed("2026-03-28T01:30:00Z", "2026-03-28T02:00:00Z", "Europe/Berlin", "daily");
        assertThat(starts(series, "2026-03-29T00:00:00Z", "2026-03-30T00:00:00Z")).containsExactly("2026-03-29T01:30:00Z");
    }

    @Test
    void anEventThatStartedEarlierStillShowsOnTheDaysItCovers() {
        var series = timed("2026-12-07T22:00:00Z", "2026-12-08T02:00:00Z", "UTC", "daily");
        assertThat(starts(series, "2026-12-08T00:00:00Z", "2026-12-08T01:00:00Z")).containsExactly("2026-12-07T22:00:00Z");
    }

    @Test
    void allDayEventsRunFromLocalMidnightToLocalMidnight() {
        // 柏林 2026-03-28 到 2026-03-30 的全天（2 天，中间有夏令时切换）
        var series = new Series(at("2026-03-27T23:00:00Z"), at("2026-03-29T22:00:00Z"), true,
            ZoneId.of("Europe/Berlin"), "weekly");
        var next = series.between(at("2026-04-04T00:00:00Z"), at("2026-04-06T00:00:00Z"));
        assertThat(next).hasSize(1);
        assertThat(next.getFirst().start()).isEqualTo(at("2026-04-03T22:00:00Z"));
        assertThat(next.getFirst().end()).isEqualTo(at("2026-04-05T22:00:00Z"));
    }

    @Test
    void nextReminderIsTheFirstOneStrictlyAfterNow() {
        var series = timed("2026-12-08T10:00:00Z", "2026-12-08T11:00:00Z", "UTC", "daily");
        assertThat(series.nextReminderAfter(at("2026-12-08T09:00:00Z"), 15)).isEqualTo(at("2026-12-08T09:45:00Z"));
        // 今天的提醒已经过了，下一次是明天的
        assertThat(series.nextReminderAfter(at("2026-12-08T09:50:00Z"), 15)).isEqualTo(at("2026-12-09T09:45:00Z"));
        assertThat(series.nextReminderAfter(at("2026-12-08T09:00:00Z"), null)).isNull();
        assertThat(series.nextReminderAfter(at("2026-12-08T09:00:00Z"), 0)).isEqualTo(at("2026-12-08T10:00:00Z"));
    }

    @Test
    void aSingleEventHasNoReminderAfterItHasPassed() {
        var series = timed("2026-12-08T10:00:00Z", "2026-12-08T11:00:00Z", "UTC", "none");
        assertThat(series.nextReminderAfter(at("2026-12-08T09:50:00Z"), 15)).isNull();
    }

    @Test
    void monthlyReminderFindsTheNextMonthThatHasTheDay() {
        var series = timed("2026-01-31T10:00:00Z", "2026-01-31T11:00:00Z", "UTC", "monthly");
        assertThat(series.nextStartAfter(at("2026-02-01T00:00:00Z"))).isEqualTo(at("2026-03-31T10:00:00Z"));
    }
}
