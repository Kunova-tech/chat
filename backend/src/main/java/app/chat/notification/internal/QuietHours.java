package app.chat.notification.internal;

import java.time.DayOfWeek;
import java.time.Instant;
import java.time.LocalTime;
import java.time.ZoneId;
import java.util.EnumSet;
import java.util.Set;

/**
 * 免打扰设置，两个互不相干的开关（和 Teams、Slack 一样）：
 * <ul>
 *   <li>daily：每天 from 到 to 不推送（to 比 from 早就是跨午夜，比如 22:00–08:00）；</li>
 *   <li>daysEnabled：days 里的日子全天不推送（比如周六周日，或者周五周六休息的地方选周五周六）。</li>
 * </ul>
 * 时间按用户自己的时区算，换了时区的设备不会提前或推迟。
 */
record QuietHours(boolean daily, LocalTime from, LocalTime to, boolean daysEnabled, Set<DayOfWeek> days,
                  String timeZone) {

    static final Set<DayOfWeek> WEEKEND = EnumSet.of(DayOfWeek.SATURDAY, DayOfWeek.SUNDAY);
    static final QuietHours DEFAULT = new QuietHours(false, LocalTime.of(22, 0), LocalTime.of(8, 0), false, WEEKEND,
        "Asia/Shanghai");

    QuietHours {
        days = days.isEmpty() ? EnumSet.noneOf(DayOfWeek.class) : EnumSet.copyOf(days);
    }

    boolean quietAt(Instant now) {
        var local = now.atZone(ZoneId.of(timeZone));
        if (daysEnabled && days.contains(local.getDayOfWeek())) {
            return true;
        }
        if (!daily || from.equals(to)) {
            return false;
        }
        var time = local.toLocalTime();
        if (from.isBefore(to)) {
            return !time.isBefore(from) && time.isBefore(to);
        }
        return !time.isBefore(from) || time.isBefore(to);
    }

    /** 存进数据库的位掩码：周一是第 0 位……周日是第 6 位 */
    static int mask(Set<DayOfWeek> days) {
        int mask = 0;
        for (var day : days) {
            mask |= 1 << (day.getValue() - 1);
        }
        return mask;
    }

    static Set<DayOfWeek> days(int mask) {
        var days = EnumSet.noneOf(DayOfWeek.class);
        for (var day : DayOfWeek.values()) {
            if ((mask & (1 << (day.getValue() - 1))) != 0) {
                days.add(day);
            }
        }
        return days;
    }
}
