package app.chat.notification.internal;

import app.chat.calendar.CalendarStatus;
import app.chat.conversation.DailyReports;
import app.chat.identity.UserDirectory;
import java.time.Clock;
import java.time.DateTimeException;
import java.time.DayOfWeek;
import java.time.Instant;
import java.time.LocalDate;
import java.time.LocalTime;
import java.time.ZoneId;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.stream.Collectors;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

/**
 * 日报提醒（V70）：开了日报的部门，部门里的人在自己的上班日到点收到「该写日报了」，点开是部门频道。
 * 哪天上班看每个人「工作时间」里设的（没设过是周一到周五），那里的上下班时刻不影响提醒。
 * 几点由部门定（V71，默认 17:30），按每个人自己的时区（通知设置里的，没存过的用默认时区）。每分钟看一次，到点后一小时内
 * 还没提醒过的发一次（服务器到点时正好在重启也不会漏；过了一小时就不补了，跨不过半夜）。一天只发一次，记在 daily_report_sent；
 * 那里也记着当天按哪几个时间提醒过（V74）：部门改了提醒时间，当天按新时间再提醒一次；改回已经提醒过的时间不再提醒。
 * 在几个部门的人（V92）每个开了日报的部门都提醒：一起到点的合成一条，时间不一样的各提醒各的。
 * 遵守免打扰：那会儿在免打扰的人今天就不提醒了。
 */
@Component
class DailyReportJob {

    private static final Logger log = LoggerFactory.getLogger(DailyReportJob.class);

    private final DailyReports reports;
    private final UserDirectory users;
    private final CalendarStatus calendar;
    private final NotificationRepository repository;
    private final DirectNotices notices;
    private final JdbcClient jdbc;
    private final Clock clock;

    DailyReportJob(DailyReports reports, UserDirectory users, CalendarStatus calendar, NotificationRepository repository,
                   DirectNotices notices, JdbcClient jdbc, Clock clock) {
        this.reports = reports;
        this.users = users;
        this.calendar = calendar;
        this.repository = repository;
        this.notices = notices;
        this.jdbc = jdbc;
        this.clock = clock;
    }

    @Scheduled(initialDelayString = "PT20S", fixedDelayString = "PT60S")
    void run() {
        try {
            int sent = remind();
            if (sent > 0) {
                log.info("daily_report.reminders sent={}", sent);
            }
        } catch (RuntimeException e) {
            log.error("Daily report reminder job failed", e);
        }
    }

    /** 给现在到点、今天还没提醒过的人发提醒，返回发了几个人。 */
    int remind() {
        var recipients = reports.recipients();
        if (recipients.isEmpty()) {
            return 0;
        }
        var now = clock.instant();
        var ids = recipients.stream().map(DailyReports.Recipient::userId).toList();
        var active = new HashSet<>(users.activeAmong(ids));
        var quiet = repository.quietHours(ids);
        var workDays = calendar.workDays(ids);
        var sounds = repository.sounds(ids);
        var names = users.findAll(active);
        var payloads = new LinkedHashMap<UUID, Map<String, Object>>();
        var byPerson = recipients.stream().filter(r -> active.contains(r.userId()))
            .collect(Collectors.groupingBy(DailyReports.Recipient::userId, LinkedHashMap::new, Collectors.toList()));
        byPerson.forEach((userId, all) -> {
            var settings = quiet.getOrDefault(userId, QuietHours.DEFAULT);
            // 在几个部门的人：这会儿到点的频道合成一条；几个部门同一个时间只记一次
            var claimed = new HashMap<LocalTime, Boolean>();
            var due = new LinkedHashMap<UUID, DailyReports.Recipient>();
            for (var r : all) {
                var today = dueOn(now, zone(settings.timeZone()), r.at(), workDays.get(userId));
                if (today != null && claimed.computeIfAbsent(r.at(), at -> claim(userId, today, at))) {
                    due.putIfAbsent(r.channelId(), r);
                }
            }
            if (due.isEmpty() || settings.quietAt(now)) {
                return;
            }
            var recipient = names.get(userId);
            boolean english = recipient != null && recipient.locale() != null && recipient.locale().startsWith("en");
            var payload = payload(List.copyOf(due.values()), english);
            payload.put("sound", sounds.getOrDefault(userId, Sounds.DEFAULT).message());
            payloads.put(userId, payload);
        });
        notices.send(payloads, "daily-report", "daily-report");
        return payloads.size();
    }

    /** 这个时区今天是不是上班日、现在在不在 at 到 at 后一小时之间（到半夜为止）：是就返回当地的日期，不是返回 null。 */
    static LocalDate dueOn(Instant now, ZoneId zone, LocalTime at, Set<DayOfWeek> workDays) {
        var local = now.atZone(zone);
        if (!workDays.contains(local.getDayOfWeek())) {
            return null;
        }
        var time = local.toLocalTime();
        var until = at.plusHours(1);
        var inWindow = !time.isBefore(at) && (until.isBefore(at) || time.isBefore(until));
        return inWindow ? local.toLocalDate() : null;
    }

    /** 记下今天按 at 提醒过了；今天按这个时间已经记过（哪怕中间改成过别的时间）返回 false，没提醒过的新时间照样能再记。 */
    private boolean claim(UUID userId, LocalDate today, LocalTime at) {
        return jdbc.sql("""
                INSERT INTO daily_report_sent AS s (user_id, sent_on, sent_for, sent_times)
                VALUES (:user, :day, :at, ARRAY[CAST(:at AS time)])
                ON CONFLICT (user_id) DO UPDATE
                   SET sent_on = EXCLUDED.sent_on, sent_for = EXCLUDED.sent_for,
                       sent_times = CASE WHEN s.sent_on = EXCLUDED.sent_on THEN s.sent_times || EXCLUDED.sent_times
                                         ELSE EXCLUDED.sent_times END
                 WHERE s.sent_on < EXCLUDED.sent_on
                    OR (s.sent_for IS DISTINCT FROM EXCLUDED.sent_for AND NOT s.sent_times @> EXCLUDED.sent_times)
                """)
            .param("user", userId).param("day", today).param("at", at).update() > 0;
    }

    private static ZoneId zone(String id) {
        try {
            return ZoneId.of(id);
        } catch (DateTimeException | NullPointerException e) {
            return ZoneId.of(QuietHours.DEFAULT.timeZone());
        }
    }

    /**
     * 标题「该写日报了」；正文说去哪个频道写（几个部门一起到点的都写上）；点开是（第一个）部门频道；
     * tag 让今天的提醒替换昨天没点掉的，带上频道：另一个部门晚一点的提醒不会把这条盖掉。
     */
    static Map<String, Object> payload(List<DailyReports.Recipient> due, boolean english) {
        var r = due.getFirst();
        var channels = due.stream().map(one -> "#" + one.channelName()).collect(Collectors.joining(english ? ", " : "、"));
        var body = new LinkedHashMap<String, Object>();
        body.put("title", english ? "Time for your daily report" : "该写日报了");
        body.put("body", english ? "Post what you did today in " + channels : "在 " + channels + " 里写下今天做了什么");
        body.put("url", "/t/" + r.teamId() + "/c/" + r.channelId());
        body.put("tag", "daily-report-" + r.channelId());
        body.put("conversationId", r.channelId().toString());
        return body;
    }
}
