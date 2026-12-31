package app.chat.notification.internal;

import app.chat.identity.UserDirectory;
import app.chat.work.WorkEvents.Happened;
import app.chat.work.WorkEvents.Told;
import jakarta.annotation.PreDestroy;
import java.time.Clock;
import java.time.LocalDate;
import java.time.format.DateTimeFormatter;
import java.time.format.DateTimeParseException;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Component;
import org.springframework.transaction.event.TransactionalEventListener;

/**
 * 工作有新变化（ADR-0044）：和日历提醒走同样的三条路，同样遵守免打扰、跳过停用的账号。
 * 同一个人一次给了几项合成一条，点开是工作表；只有一项的点开就是那一项。内容只进推送，不写日志（ADR-0011）。
 */
@Component
class WorkNoticeListener {

    private static final Logger log = LoggerFactory.getLogger(WorkNoticeListener.class);
    private static final DateTimeFormatter EN_DAY = DateTimeFormatter.ofPattern("d MMM", Locale.ENGLISH);

    private final NotificationRepository repository;
    private final UserDirectory users;
    private final DirectNotices notices;
    private final Clock clock;
    private final ExecutorService executor = Executors.newVirtualThreadPerTaskExecutor();

    WorkNoticeListener(NotificationRepository repository, UserDirectory users, DirectNotices notices, Clock clock) {
        this.repository = repository;
        this.users = users;
        this.notices = notices;
        this.clock = clock;
    }

    @TransactionalEventListener(fallbackExecution = true)
    void on(Happened event) {
        executor.execute(() -> {
            try {
                deliver(event);
            } catch (RuntimeException e) {
                log.error("Work notices failed", e);
            }
        });
    }

    @PreDestroy
    void stop() {
        executor.close();
    }

    private record Group(UUID userId, String kind, String actor) {
    }

    void deliver(Happened event) {
        var groups = new LinkedHashMap<Group, List<Told>>();
        event.told().forEach(t -> groups.computeIfAbsent(new Group(t.userId(), t.kind(), t.actor()), k -> new ArrayList<>()).add(t));
        var ids = event.told().stream().map(Told::userId).distinct().toList();
        var wanted = new HashSet<UUID>(users.activeAmong(ids));
        var now = clock.instant();
        var quiet = repository.quietHours(ids);
        wanted.removeIf(userId -> quiet.getOrDefault(userId, QuietHours.DEFAULT).quietAt(now));
        if (wanted.isEmpty()) {
            return;
        }
        var names = users.findAll(wanted);
        var sounds = repository.sounds(wanted);
        groups.forEach((group, told) -> {
            if (!wanted.contains(group.userId())) {
                return;
            }
            var recipient = names.get(group.userId());
            boolean english = recipient != null && recipient.locale() != null && recipient.locale().startsWith("en");
            var payload = payload(told, english);
            payload.put("sound", sounds.getOrDefault(group.userId(), Sounds.DEFAULT).message());
            var tag = (String) payload.get("tag");
            notices.send(Map.of(group.userId(), payload), topic(tag), tag);
        });
    }

    /** 标题说是什么事，正文是哪一项（几项时列前三项）和原因、日期；同一项工作的新通知替换旧的。 */
    static Map<String, Object> payload(List<Told> told, boolean english) {
        var first = told.getFirst();
        var body = new LinkedHashMap<String, Object>();
        if (told.size() == 1) {
            var more = more(first, english);
            body.put("title", title(first, english));
            body.put("body", more == null ? first.title() : first.title() + "\n" + more);
            boolean open = !"told".equals(first.kind()) && !"removed".equals(first.kind());
            body.put("url", open ? "/work?item=" + first.itemId() : "/work");
            body.put("tag", "work-" + first.itemId());
        } else {
            body.put("title", title(first, english) + (english ? " (" + told.size() + ")" : "，" + told.size() + " 项"));
            var titles = String.join(english ? ", " : "、", told.stream().limit(3).map(Told::title).toList());
            body.put("body", told.size() > 3 ? titles + "…" : titles);
            body.put("url", "/work");
            body.put("tag", "work-" + first.kind() + "-" + first.itemId());
        }
        return body;
    }

    private static String title(Told told, boolean english) {
        var who = told.actor() == null ? "" : told.actor();
        if (english) {
            return switch (told.kind()) {
                case "assigned" -> who.isEmpty() ? "New work" : "New work from " + who;
                case "handed" -> "Work handed over to you";
                case "share" -> "Work to give out";
                case "told" -> who + " gave work to " + text(told, "name");
                case "edited" -> "Work changed";
                case "removed" -> "No longer needed";
                case "submitted" -> who + " handed in a result";
                case "asked" -> who + " asks for more time";
                case "accepted" -> "Accepted";
                case "returned" -> "Returned to you";
                case "extended" -> "More time approved";
                case "refused" -> "More time not approved";
                default -> "Work";
            };
        }
        return switch (told.kind()) {
            case "assigned" -> who.isEmpty() ? "新工作" : who + " 派了新工作";
            case "handed" -> "交接给你的工作";
            case "share" -> "有工作等你分给人";
            case "told" -> who + " 派了工作给 " + text(told, "name");
            case "edited" -> "工作改了";
            case "removed" -> "这项不用做了";
            case "submitted" -> who + " 交了结果";
            case "asked" -> who + " 想延期";
            case "accepted" -> "通过了";
            case "returned" -> "退回给你了";
            case "extended" -> "可以延期";
            case "refused" -> "不能延期";
            default -> "工作";
        };
    }

    private static String more(Told told, boolean english) {
        return switch (told.kind()) {
            case "assigned", "handed", "share" -> due(told.due(), english);
            case "edited" -> told.detail().containsKey("due") ? due(text(told, "to"), english) : null;
            case "submitted" -> text(told, "result");
            case "returned", "refused" -> text(told, "reason");
            case "asked", "extended" -> english ? "Until " + day(text(told, "to"), true) : "到 " + day(text(told, "to"), false);
            default -> null;
        };
    }

    private static String due(String date, boolean english) {
        var day = day(date, english);
        return day.isEmpty() ? null : english ? "Due " + day : day + "要";
    }

    static String day(String date, boolean english) {
        try {
            var day = LocalDate.parse(date == null ? "" : date);
            return english ? EN_DAY.format(day) : day.getMonthValue() + "月" + day.getDayOfMonth() + "日";
        } catch (DateTimeParseException e) {
            return "";
        }
    }

    private static String text(Told told, String name) {
        return told.detail().get(name) instanceof String value ? value : "";
    }

    /** Topic 请求头最多 32 个字符，只能用字母、数字、横线 */
    private static String topic(String tag) {
        var clean = tag.replace("-", "");
        return clean.length() > 32 ? clean.substring(clean.length() - 32) : clean;
    }
}
