package app.chat.calendar.internal;

import java.time.DayOfWeek;
import java.time.LocalTime;
import java.util.Collection;
import java.util.EnumSet;
import java.util.HashMap;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

/** 表 calendar_settings（V34）：每个人的时区和工作时间。 */
@Repository
class CalendarSettingsRepository {

    /** timeZone 为空表示还不知道（他还没用新版页面打开过）。workDays 周一到周日。 */
    record Settings(String timeZone, Set<DayOfWeek> workDays, LocalTime workStart, LocalTime workEnd) {
    }

    static final Settings DEFAULT = new Settings(null,
        EnumSet.range(DayOfWeek.MONDAY, DayOfWeek.FRIDAY), LocalTime.of(9, 0), LocalTime.of(18, 0));

    private final JdbcClient jdbc;

    CalendarSettingsRepository(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    Settings find(UUID userId) {
        return jdbc.sql("SELECT time_zone, work_days, work_start, work_end FROM calendar_settings WHERE user_id = :user")
            .param("user", userId)
            .query((rs, n) -> new Settings(rs.getString("time_zone"), days(rs.getInt("work_days")),
                minutes(rs.getInt("work_start")), minutes(rs.getInt("work_end"))))
            .optional()
            .orElse(DEFAULT);
    }

    /** 一次查很多人的上班日；没存过的人给默认的周一到周五。 */
    Map<UUID, Set<DayOfWeek>> workDays(Collection<UUID> userIds) {
        var result = new HashMap<UUID, Set<DayOfWeek>>();
        if (userIds.isEmpty()) {
            return result;
        }
        userIds.forEach(id -> result.put(id, DEFAULT.workDays()));
        jdbc.sql("SELECT user_id, work_days FROM calendar_settings WHERE user_id IN (:users)")
            .param("users", userIds)
            .query(rs -> {
                result.put(rs.getObject("user_id", UUID.class), days(rs.getInt("work_days")));
            });
        return result;
    }

    /** 记下浏览器报告的时区。返回 true 表示变了。 */
    boolean saveTimeZone(UUID userId, String zone) {
        return jdbc.sql("""
                INSERT INTO calendar_settings (user_id, time_zone) VALUES (:user, :zone)
                ON CONFLICT (user_id) DO UPDATE SET time_zone = EXCLUDED.time_zone, updated_at = now()
                WHERE calendar_settings.time_zone IS DISTINCT FROM EXCLUDED.time_zone
                """)
            .param("user", userId).param("zone", zone)
            .update() > 0;
    }

    void saveWorkHours(UUID userId, Set<DayOfWeek> days, LocalTime start, LocalTime end) {
        jdbc.sql("""
                INSERT INTO calendar_settings (user_id, work_days, work_start, work_end) VALUES (:user, :days, :start, :end)
                ON CONFLICT (user_id) DO UPDATE SET work_days = EXCLUDED.work_days, work_start = EXCLUDED.work_start,
                    work_end = EXCLUDED.work_end, updated_at = now()
                """)
            .param("user", userId).param("days", (short) mask(days))
            .param("start", (short) toMinutes(start)).param("end", (short) toMinutes(end))
            .update();
    }

    static Set<DayOfWeek> days(int mask) {
        var result = EnumSet.noneOf(DayOfWeek.class);
        for (var day : DayOfWeek.values()) {
            if ((mask & (1 << (day.getValue() - 1))) != 0) {
                result.add(day);
            }
        }
        return result;
    }

    static int mask(Set<DayOfWeek> days) {
        return days.stream().mapToInt(d -> 1 << (d.getValue() - 1)).sum();
    }

    /** 1440 分钟（24:00）存成 LocalTime.MAX 读出来，toMinutes 再换回 1440。 */
    private static LocalTime minutes(int m) {
        return m >= 1440 ? LocalTime.MAX : LocalTime.of(m / 60, m % 60);
    }

    static int toMinutes(LocalTime time) {
        return time.equals(LocalTime.MAX) ? 1440 : time.getHour() * 60 + time.getMinute();
    }
}
