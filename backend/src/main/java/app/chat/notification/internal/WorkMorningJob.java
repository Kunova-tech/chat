package app.chat.notification.internal;

import app.chat.identity.UserDirectory;
import app.chat.shared.web.ApiException;
import app.chat.work.WorkMornings;
import app.chat.work.WorkMornings.Going;
import app.chat.work.WorkMornings.Late;
import app.chat.work.WorkMornings.Morning;
import java.time.Clock;
import java.time.DateTimeException;
import java.time.Instant;
import java.time.LocalDate;
import java.time.LocalTime;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

/**
 * 每天早上 9 点（每个人自己的时区）的工作提醒：超时的、今天和明天到期的合成一条，Head 再加上他的人谁超时了、谁要走。
 * 没有要留意的就不发。到点后一小时内补发（服务器正好在重启、AIOS 一时连不上），一天只发一次，记在 work_morning_sent（V89）。
 * 遵守免打扰：那会儿在免打扰的人今天就不提醒了。
 */
@Component
class WorkMorningJob {

    private static final Logger log = LoggerFactory.getLogger(WorkMorningJob.class);
    private static final LocalTime AT = LocalTime.of(9, 0);

    private final WorkMornings mornings;
    private final UserDirectory users;
    private final NotificationRepository repository;
    private final DirectNotices notices;
    private final JdbcClient jdbc;
    private final Clock clock;

    WorkMorningJob(WorkMornings mornings, UserDirectory users, NotificationRepository repository, DirectNotices notices,
                   JdbcClient jdbc, Clock clock) {
        this.mornings = mornings;
        this.users = users;
        this.repository = repository;
        this.notices = notices;
        this.jdbc = jdbc;
        this.clock = clock;
    }

    @Scheduled(initialDelayString = "PT25S", fixedDelayString = "PT60S")
    void run() {
        try {
            int sent = remind();
            if (sent > 0) {
                log.info("work.mornings sent={}", sent);
            }
        } catch (ApiException e) {
            log.warn("work.mornings_later code={}", e.code());
        } catch (RuntimeException e) {
            log.error("Work morning job failed", e);
        }
    }

    /** 给现在到点、今天还没提醒过的人发，返回发了几个人。 */
    int remind() {
        var people = mornings.people();
        if (people.isEmpty()) {
            return 0;
        }
        var now = clock.instant();
        var quiet = repository.quietHours(people);
        var due = new LinkedHashMap<UUID, LocalDate>();
        for (var userId : users.activeAmong(people)) {
            var today = dueOn(now, zone(quiet.getOrDefault(userId, QuietHours.DEFAULT).timeZone()));
            if (today != null) {
                due.put(userId, today);
            }
        }
        due.keySet().removeAll(alreadySent(due));
        if (due.isEmpty()) {
            return 0;
        }
        // 先拿到内容再记「发过了」：AIOS 这会儿连不上，下一分钟再来
        var contents = mornings.now();
        var ready = new HashSet<UUID>();
        due.forEach((userId, today) -> {
            if (claim(userId, today) && contents.containsKey(userId) && !quiet.getOrDefault(userId, QuietHours.DEFAULT).quietAt(now)) {
                ready.add(userId);
            }
        });
        if (ready.isEmpty()) {
            return 0;
        }
        var names = users.findAll(ready);
        var sounds = repository.sounds(ready);
        var payloads = new LinkedHashMap<UUID, Map<String, Object>>();
        for (var userId : ready) {
            var recipient = names.get(userId);
            boolean english = recipient != null && recipient.locale() != null && recipient.locale().startsWith("en");
            var payload = payload(contents.get(userId), english);
            payload.put("sound", sounds.getOrDefault(userId, Sounds.DEFAULT).message());
            payloads.put(userId, payload);
        }
        notices.send(payloads, "work-morning", "work-morning");
        return payloads.size();
    }

    static LocalDate dueOn(Instant now, ZoneId zone) {
        var local = now.atZone(zone);
        var time = local.toLocalTime();
        return time.isBefore(AT) || !time.isBefore(AT.plusHours(1)) ? null : local.toLocalDate();
    }

    private List<UUID> alreadySent(Map<UUID, LocalDate> due) {
        return due.isEmpty() ? List.of() : jdbc.sql("SELECT user_id, sent_on FROM work_morning_sent WHERE user_id IN (:ids)")
            .param("ids", due.keySet())
            .query((rs, row) -> Map.entry(rs.getObject("user_id", UUID.class), rs.getObject("sent_on", LocalDate.class)))
            .list().stream().filter(e -> !e.getValue().isBefore(due.get(e.getKey()))).map(Map.Entry::getKey).toList();
    }

    private boolean claim(UUID userId, LocalDate today) {
        return jdbc.sql("""
                INSERT INTO work_morning_sent AS s (user_id, sent_on) VALUES (:user, :day)
                ON CONFLICT (user_id) DO UPDATE SET sent_on = EXCLUDED.sent_on WHERE s.sent_on < EXCLUDED.sent_on
                """)
            .param("user", userId).param("day", today).update() > 0;
    }

    private static ZoneId zone(String id) {
        try {
            return ZoneId.of(id);
        } catch (DateTimeException | NullPointerException e) {
            return ZoneId.of(QuietHours.DEFAULT.timeZone());
        }
    }

    /** 自己的一行，他的人的一行，要走的人一行。点开是工作表；只有自己的一项时点开就是那一项。 */
    static Map<String, Object> payload(Morning m, boolean english) {
        var lines = new ArrayList<String>();
        var own = new ArrayList<String>();
        if (m.late() > 0) {
            own.add(english ? m.late() + " overdue" : m.late() + " 项超时");
        }
        if (m.today() > 0) {
            own.add(english ? m.today() + " due today" : m.today() + " 项今天到期");
        }
        if (m.tomorrow() > 0) {
            own.add(english ? m.tomorrow() + " due tomorrow" : m.tomorrow() + " 项明天到期");
        }
        if (!own.isEmpty()) {
            var text = String.join(english ? ", " : "，", own);
            lines.add(m.title() == null ? text : m.title() + (english ? ": " : "：") + single(m, english));
        }
        if (!m.team().isEmpty()) {
            var who = m.team().stream().limit(3).map(WorkMorningJob::one).toList();
            var text = String.join(english ? ", " : "，", who) + (m.team().size() > 3 ? "…" : "");
            lines.add(english ? "Overdue on your team: " + text : "你的人超时了：" + text);
        }
        for (Going g : m.going().stream().limit(3).toList()) {
            var day = WorkNoticeListener.day(g.on(), english);
            boolean leaves = "leave".equals(g.kind());
            lines.add(english ? g.name() + (leaves ? " leaves on " : " changes department on ") + day + ", work not handed over"
                : g.name() + " " + day + (leaves ? "离职" : "换部门") + "，工作还没交接");
        }
        var body = new LinkedHashMap<String, Object>();
        body.put("title", english ? "Work to watch today" : "今天要留意的工作");
        body.put("body", String.join("\n", lines));
        body.put("url", m.itemId() != null && lines.size() == 1 ? "/work?item=" + m.itemId() : "/work");
        body.put("tag", "work-morning");
        return body;
    }

    private static String single(Morning m, boolean english) {
        if (m.late() > 0) {
            return english ? "overdue" : "超时了";
        }
        if (m.today() > 0) {
            return english ? "due today" : "今天到期";
        }
        return english ? "due tomorrow" : "明天到期";
    }

    private static String one(Late l) {
        return l.name() + " " + l.late();
    }
}
