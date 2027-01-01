package app.chat.work.internal;

import app.chat.identity.AiosPeople;
import app.chat.identity.AiosPeople.Linked;
import app.chat.realtime.EventPusher;
import app.chat.realtime.RealtimeEvent;
import app.chat.shared.web.ApiException;
import app.chat.work.WorkEvents.Happened;
import app.chat.work.WorkEvents.Told;
import app.chat.work.WorkMornings;
import java.io.InputStream;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Collection;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.support.TransactionTemplate;
import tools.jackson.core.type.TypeReference;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.node.ObjectNode;

/**
 * 「工作」（ADR-0044）：工作都存在 AIOS，页面要的、做的都转给 AIOS，按这个人自己的权限办，这里不另外判断谁能做什么。
 * 后台每 10 秒问一次 AIOS 有什么变化：记红点、告诉开着的页面重新拉、发 WorkEvents 让通知模块弹通知。
 */
@Service
class WorkService implements WorkMornings {

    private static final TypeReference<Map<String, Object>> DETAIL = new TypeReference<>() {
    };
    /** 停机很久以后补上来的旧变化只留红点，不再弹通知 */
    private static final Duration STILL_NEWS = Duration.ofHours(1);
    private static final int MAX_BODY = 256 * 1024;
    private static final long MAX_FILE = 50L * 1024 * 1024;

    /** enabled：竖栏有没有「工作」这一格。unread 是竖栏的红色数字。 */
    record Summary(boolean enabled, int unread) {
    }

    private final AiosWork aios;
    private final AiosPeople people;
    private final WorkRepository repository;
    private final EventPusher pusher;
    private final ApplicationEventPublisher events;
    private final TransactionTemplate tx;
    private final Clock clock;

    WorkService(AiosWork aios, AiosPeople people, WorkRepository repository, EventPusher pusher, ApplicationEventPublisher events,
                TransactionTemplate tx, Clock clock) {
        this.aios = aios;
        this.people = people;
        this.repository = repository;
        this.pusher = pusher;
        this.events = events;
        this.tx = tx;
        this.clock = clock;
    }

    // ================================================================ 页面

    Summary summary(UUID me) {
        boolean enabled = aios.configured() && repository.hasAccount(me) && people.find(me).isPresent();
        return new Summary(enabled, enabled ? repository.counted(me) : 0);
    }

    /** AIOS 给的整页，去掉邮箱，换成 chat 里的员工（chat：AIOS 的人 → chat 的人，「问 Head」用），再加上有红点的几项。 */
    ObjectNode board(UUID me, UUID open) {
        var who = linked(me);
        var board = object(aios.call(who.email(), "GET", "/board?entityId=" + AiosWork.encode(who.entityId()) + (open == null ? "" : "&open=" + open), null));
        emailsToPeople(me, board);
        var here = new HashSet<UUID>();
        for (var items : List.of(board.path("mine").path("items"), board.path("queue"), board.path("toShare"), board.path("late"))) {
            items.forEach(item -> here.add(UUID.fromString(item.path("id").asString())));
        }
        if (board.path("opened").isObject()) {
            here.add(UUID.fromString(board.path("opened").path("id").asString()));
        }
        repository.keepOnly(me, here);
        var fresh = board.putArray("fresh");
        repository.marked(me).forEach(id -> fresh.add(id.toString()));
        return board;
    }

    /** 这个 Head 能派给谁；不是 Head 由 AIOS 说不行。 */
    ObjectNode team(UUID me, String entityId) {
        var who = linked(me);
        var wanted = entityId == null || entityId.isBlank() ? who.entityId() : entityId;
        var team = object(aios.call(who.email(), "GET", "/team?entityId=" + AiosWork.encode(wanted), null));
        emailsToPeople(me, team);
        return team;
    }

    /** 邮箱不给页面看，换成 chat 里的员工，只换自己公司的。 */
    private void emailsToPeople(UUID me, ObjectNode answer) {
        var emails = new HashMap<String, String>();
        answer.path("emails").properties().forEach(e -> emails.put(e.getKey(), e.getValue().asString("").toLowerCase(Locale.ROOT)));
        answer.remove("emails");
        var known = people.colleaguesByEmail(me, emails.values());
        var chat = answer.putObject("chat");
        emails.forEach((id, email) -> {
            if (known.containsKey(email)) {
                chat.put(id, known.get(email).toString());
            }
        });
    }

    JsonNode read(UUID me, String path) {
        return aios.call(linked(me).email(), "GET", path, null);
    }

    /** 做一件事。做完告诉自己别的设备；别人的页面等下一次同步（十来秒）。 */
    JsonNode change(UUID me, String method, String path, byte[] body) {
        if (body != null && body.length > MAX_BODY) {
            throw new ApiException(HttpStatus.CONTENT_TOO_LARGE, "work_too_long", "Body too large");
        }
        var result = aios.call(linked(me).email(), method, path, body);
        changed(Set.of(me));
        return result;
    }

    JsonNode upload(UUID me, String entityId, String name, long size, InputStream content) {
        if (size > MAX_FILE) {
            throw new ApiException(HttpStatus.CONTENT_TOO_LARGE, "work_file_too_large", "Files may be up to 50 MB");
        }
        return aios.upload(linked(me).email(), "/files?entityId=" + AiosWork.encode(entityId) + "&name=" + AiosWork.encode(name), content);
    }

    AiosWork.Download download(UUID me, UUID fileId) {
        return aios.download(linked(me).email(), "/files/" + fileId);
    }

    void seen(UUID me) {
        if (repository.seen(me)) {
            changed(Set.of(me));
        }
    }

    void opened(UUID me, UUID itemId) {
        if (repository.unmark(me, itemId)) {
            changed(Set.of(me));
        }
    }

    private Linked linked(UUID me) {
        return people.find(me).orElseThrow(() ->
            new ApiException(HttpStatus.NOT_FOUND, "work_no_account", "This person has no AIOS account"));
    }

    // ================================================================ 同步

    boolean configured() {
        return aios.configured();
    }

    /** AIOS 里有哪些人。多出来、少掉的人的竖栏马上跟着变。 */
    void syncPeople() {
        var emails = new ArrayList<String>();
        array(aios.call(null, "GET", "/people", null), "emails").forEach(email -> emails.add(email.asString("")));
        var now = people.byEmail(emails).values();
        tx.executeWithoutResult(status -> changed(repository.replaceAccounts(now)));
    }

    /** 从上次看到的地方往后拿。第一次只记下现在到哪里，不把以前的都通知一遍。 */
    int syncChanges() {
        var last = repository.lastEvent();
        if (last.isEmpty()) {
            repository.startFrom(aios.call(null, "GET", "/feed", null).path("last").asLong());
            return 0;
        }
        long from = last.getAsLong();
        int told = 0;
        for (int page = 0; page < 20; page++) {
            var feed = aios.call(null, "GET", "/feed?after=" + from, null);
            long to = feed.path("last").asLong(from);
            if (to <= from) {
                break;
            }
            told += apply(from, to, array(feed, "notices"));
            from = to;
            if (!feed.path("more").asBoolean(false)) {
                break;
            }
        }
        return told;
    }

    private int apply(long from, long to, JsonNode notices) {
        var emails = new HashSet<String>();
        notices.forEach(n -> {
            n.path("to").forEach(e -> emails.add(e.asString()));
            n.path("watch").forEach(e -> emails.add(e.asString()));
        });
        var known = people.byEmail(emails);
        Integer count = tx.execute(status -> {
            if (!repository.advance(from, to)) {
                return 0;
            }
            var touched = new HashSet<UUID>();
            var told = new ArrayList<Told>();
            for (var n : notices) {
                var kind = n.path("kind").asString();
                var itemId = UUID.fromString(n.path("item").asString());
                var recipients = users(n.path("to"), known);
                touched.addAll(users(n.path("watch"), known));
                if ("removed".equals(kind)) {
                    touched.addAll(repository.unmarkOthers(itemId, Set.of()));
                } else if (!"told".equals(kind)) {
                    if (!recipients.isEmpty()) {
                        touched.addAll(repository.unmarkOthers(itemId, recipients));
                    }
                    recipients.forEach(userId -> repository.mark(userId, itemId));
                }
                boolean news = Instant.parse(n.path("at").asString()).isAfter(clock.instant().minus(STILL_NEWS));
                if (news && !n.path("quiet").asBoolean(false)) {
                    Map<String, Object> detail = AiosWork.JSON.convertValue(n.path("detail"), DETAIL);
                    recipients.forEach(userId -> told.add(new Told(userId, kind, itemId, n.path("title").asString(""),
                        n.path("due").asString(""), n.path("actor").isString() ? n.path("actor").asString() : null,
                        detail == null ? Map.of() : detail)));
                }
                touched.addAll(recipients);
            }
            changed(touched);
            if (!told.isEmpty()) {
                events.publishEvent(new Happened(List.copyOf(told)));
            }
            return told.size();
        });
        return count == null ? 0 : count;
    }

    private static Set<UUID> users(JsonNode emails, Map<String, UUID> known) {
        var ids = new HashSet<UUID>();
        emails.forEach(e -> {
            var id = known.get(e.asString().toLowerCase(Locale.ROOT));
            if (id != null) {
                ids.add(id);
            }
        });
        return ids;
    }

    private void changed(Collection<UUID> userIds) {
        if (!userIds.isEmpty()) {
            pusher.push(userIds, RealtimeEvent.of("work.changed", null, null, Map.of()));
        }
    }

    // ================================================================ 早上的提醒

    @Override
    public Set<UUID> people() {
        return aios.configured() ? repository.accounts() : Set.of();
    }

    @Override
    public Map<UUID, Morning> now() {
        var rows = array(aios.call(null, "GET", "/digest", null), "people");
        var emails = new ArrayList<String>();
        rows.forEach(row -> emails.add(row.path("email").asString()));
        var known = people.byEmail(emails);
        var result = new HashMap<UUID, Morning>();
        for (var row : rows) {
            var userId = known.get(row.path("email").asString().toLowerCase(Locale.ROOT));
            if (userId == null) {
                continue;
            }
            var team = new ArrayList<Late>();
            row.path("team").forEach(one -> team.add(new Late(one.path("name").asString(), one.path("late").asInt())));
            var going = new ArrayList<Going>();
            row.path("going").forEach(one -> going.add(new Going(one.path("name").asString(), one.path("kind").asString(), one.path("on").asString())));
            var item = row.path("item");
            result.put(userId, new Morning(row.path("late").asInt(), row.path("today").asInt(), row.path("tomorrow").asInt(),
                row.path("title").isString() ? row.path("title").asString() : null,
                item.isString() ? UUID.fromString(item.asString()) : null, team, going));
        }
        return result;
    }

    private static ObjectNode object(JsonNode node) {
        if (node instanceof ObjectNode object) {
            return object;
        }
        throw AiosWork.unavailable();
    }

    /** 不是名单就当作连不上：空名单会把所有人的「工作」拿掉。 */
    private static JsonNode array(JsonNode node, String field) {
        var value = node.path(field);
        if (!value.isArray()) {
            throw AiosWork.unavailable();
        }
        return value;
    }
}
