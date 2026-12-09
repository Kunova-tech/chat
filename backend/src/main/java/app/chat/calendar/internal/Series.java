package app.chat.calendar.internal;

import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.time.ZonedDateTime;
import java.time.DayOfWeek;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.List;

/**
 * 一个事件（可能重复）在它自己的时区里怎么展开成一次一次的。只有整个系列，没有结束日期，没有单次例外。
 * 重复按「当地日期 + 当地时间」算：夏令时换了以后，每次还是当地同一个钟点（早 9 点还是早 9 点）。
 * 当地不存在的钟点（夏令时跳过的那一小时）顺延到跳过之后；全天事件从当地 0 点到后面某天的 0 点。
 *
 * @param recurrence none / daily / weekdays / weekly / monthly / yearly（weekdays 是当地周一到周五；yearly 给生日用，
 *                   2 月 29 日的在不是闰年的年份放在 2 月 28 日）
 */
record Series(Instant start, Instant end, boolean allDay, ZoneId zone, String recurrence) {

    /** 一次出现。 */
    record Occurrence(Instant start, Instant end) {
    }

    /** 事件最长 14 天，所以往前多看 15 天就不会漏掉「开始得早、还没结束」的那一次。 */
    static final int MAX_DAYS = 14;
    private static final int LOOKBACK_DAYS = MAX_DAYS + 1;
    /** 找下一次最多往后看这么多天：每月 31 号最久隔两个月，留足余量。 */
    private static final int LOOKAHEAD_DAYS = 800;

    private LocalDate firstDate() {
        return start.atZone(zone).toLocalDate();
    }

    private boolean matches(LocalDate date, LocalDate first) {
        return switch (recurrence) {
            case "daily" -> true;
            case "weekdays" -> date.getDayOfWeek().compareTo(DayOfWeek.SATURDAY) < 0;
            case "weekly" -> date.getDayOfWeek() == first.getDayOfWeek();
            // 31 号的事件在没有 31 号的月份跳过
            case "monthly" -> date.getDayOfMonth() == first.getDayOfMonth();
            case "yearly" -> date.getMonth() == first.getMonth() && (date.getDayOfMonth() == first.getDayOfMonth()
                || (first.getMonthValue() == 2 && first.getDayOfMonth() == 29 && !date.isLeapYear()
                    && date.getDayOfMonth() == 28));
            default -> false;
        };
    }

    private Occurrence at(LocalDate date) {
        if (allDay) {
            long days = ChronoUnit.DAYS.between(firstDate(), end.atZone(zone).toLocalDate());
            return new Occurrence(date.atStartOfDay(zone).toInstant(), date.plusDays(days).atStartOfDay(zone).toInstant());
        }
        var time = start.atZone(zone).toLocalTime();
        var from = ZonedDateTime.of(date, time, zone).toInstant();
        return new Occurrence(from, from.plus(Duration.between(start, end)));
    }

    /** 和 [from, to) 有重叠的所有次，按开始时间排。 */
    List<Occurrence> between(Instant from, Instant to) {
        var result = new ArrayList<Occurrence>();
        if ("none".equals(recurrence)) {
            if (start.isBefore(to) && end.isAfter(from)) {
                result.add(new Occurrence(start, end));
            }
            return result;
        }
        var first = firstDate();
        var low = from.atZone(zone).toLocalDate().minusDays(LOOKBACK_DAYS);
        if (low.isBefore(first)) {
            low = first;
        }
        var high = to.atZone(zone).toLocalDate();
        for (var date = low; !date.isAfter(high); date = date.plusDays(1)) {
            if (!matches(date, first)) {
                continue;
            }
            var occurrence = at(date);
            if (occurrence.start().isBefore(to) && occurrence.end().isAfter(from)) {
                result.add(occurrence);
            }
        }
        result.sort(java.util.Comparator.comparing(Occurrence::start));
        return result;
    }

    /** 开始时间严格晚于 after 的第一次的开始时间；没有了返回 null。 */
    Instant nextStartAfter(Instant after) {
        if ("none".equals(recurrence)) {
            return start.isAfter(after) ? start : null;
        }
        var first = firstDate();
        var low = after.atZone(zone).toLocalDate().minusDays(1);
        if (low.isBefore(first)) {
            low = first;
        }
        for (int i = 0; i < LOOKAHEAD_DAYS; i++) {
            var date = low.plusDays(i);
            if (matches(date, first)) {
                var occurrence = at(date);
                if (occurrence.start().isAfter(after)) {
                    return occurrence.start();
                }
            }
        }
        return null;
    }

    /** 下一次提醒的时间：提前 minutes 分钟、而且晚于 after 的第一次；不提醒（minutes 为空）或没有下一次了返回 null。 */
    Instant nextReminderAfter(Instant after, Integer minutes) {
        if (minutes == null) {
            return null;
        }
        var next = nextStartAfter(after.plus(minutes, ChronoUnit.MINUTES));
        return next == null ? null : next.minus(minutes, ChronoUnit.MINUTES);
    }
}
