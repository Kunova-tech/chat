package app.chat.calendar.internal;

import app.chat.calendar.CalendarEvents.Changed;
import app.chat.calendar.CalendarEvents.Invited;
import app.chat.calendar.CalendarEvents.ReminderDue;
import app.chat.calendar.internal.CalendarDtos.AttendeeView;
import app.chat.calendar.internal.CalendarDtos.ConversationRef;
import app.chat.calendar.internal.CalendarDtos.EventRequest;
import app.chat.calendar.internal.CalendarDtos.EventView;
import app.chat.calendar.internal.CalendarDtos.PersonRef;
import app.chat.calendar.internal.CalendarRepository.AttendeeRow;
import app.chat.calendar.internal.CalendarRepository.EventRow;
import app.chat.conversation.ConversationAccess;
import app.chat.conversation.ConversationAccess.ConversationBrief;
import app.chat.identity.UserDirectory;
import app.chat.identity.UserSummary;
import app.chat.shared.web.ApiException;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalTime;
import java.time.ZoneId;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/**
 * 事件的增删改、回复、查看和到点提醒。
 * 谁看得到：组织者、明确邀请的人、事件所属会话（频道、聊天）的现任成员；别人一律 404（ADR-0010）。
 * 只有组织者能改、能取消（别人看得到但不能改回 403）。日志里不写标题和备注（ADR-0011）。
 */
@Service
class CalendarService {

    static final int MAX_RANGE_DAYS = 62;
    static final int MAX_ATTENDEES = 200;
    static final Set<Integer> REMINDERS = Set.of(0, 5, 15, 30, 60, 1440);
    static final Set<String> RECURRENCES = Set.of("none", "daily", "weekdays", "weekly", "monthly");
    /** 提醒晚了超过这么久就不发了（服务停过、部署重启之后补发一堆老提醒没意义）。 */
    static final Duration LATE_LIMIT = Duration.ofMinutes(10);
    private static final Instant EARLIEST = Instant.parse("2000-01-01T00:00:00Z");
    private static final Instant LATEST = Instant.parse("2100-01-01T00:00:00Z");

    private final CalendarRepository events;
    private final ConversationAccess conversations;
    private final UserDirectory users;
    private final ApplicationEventPublisher publisher;
    private final Clock clock;

    CalendarService(CalendarRepository events, ConversationAccess conversations, UserDirectory users,
                    ApplicationEventPublisher publisher, Clock clock) {
        this.events = events;
        this.conversations = conversations;
        this.users = users;
        this.publisher = publisher;
        this.clock = clock;
    }

    // ---- 查 ----

    @Transactional(readOnly = true)
    List<EventView> list(UUID me, Instant from, Instant to) {
        if (from == null || to == null || !to.isAfter(from)
            || Duration.between(from, to).compareTo(Duration.ofDays(MAX_RANGE_DAYS)) > 0) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "invalid_range",
                "from and to must be at most " + MAX_RANGE_DAYS + " days apart");
        }
        var rows = events.visibleBetween(me, conversations.conversationIdsOf(me), from, to);
        var items = new ArrayList<Item>();
        for (var row : rows) {
            for (var occurrence : row.series().between(from, to)) {
                items.add(new Item(row, occurrence.start(), occurrence.end()));
            }
        }
        items.sort(Comparator.comparing(Item::start).thenComparing(item -> item.row().id()));
        return views(me, items);
    }

    @Transactional(readOnly = true)
    EventView get(UUID me, UUID id) {
        var row = visible(me, id);
        return views(me, List.of(new Item(row, row.startsAt(), row.endsAt()))).getFirst();
    }

    // ---- 改 ----

    @Transactional
    EventView create(UUID me, EventRequest request) {
        var valid = validate(request);
        if (valid.conversationId() != null && !conversations.isMember(valid.conversationId(), me)) {
            throw notFound();
        }
        var attendees = attendeeIds(me, request);
        var now = clock.instant();
        var series = new Series(valid.start(), valid.end(), valid.allDay(), valid.zone(), valid.recurrence());
        var row = new EventRow(UUID.randomUUID(), me, valid.title(), valid.notes(), valid.start(), valid.end(),
            valid.allDay(), valid.zone().getId(), valid.recurrence(), request.reminderMinutes(), valid.online(),
            valid.conversationId(), series.nextReminderAfter(now, request.reminderMinutes()));
        events.insert(row);
        events.setInvited(row.id(), attendees);
        publishInvited(row.id(), me, attendees);
        publishChanged(row.id(), audience(row, events.attendees(row.id())));
        return get(me, row.id());
    }

    @Transactional
    EventView update(UUID me, UUID id, EventRequest request) {
        var old = visible(me, id);
        requireOrganizer(me, old);
        var valid = validate(request);
        if (valid.conversationId() != null && !valid.conversationId().equals(old.conversationId())
            && !conversations.isMember(valid.conversationId(), me)) {
            throw notFound();
        }
        var attendees = attendeeIds(me, request);
        var oldAttendees = events.attendees(id);
        var before = audience(old, oldAttendees);
        var alreadyInvited = new HashSet<UUID>();
        oldAttendees.stream().filter(AttendeeRow::invited).forEach(a -> alreadyInvited.add(a.userId()));
        var series = new Series(valid.start(), valid.end(), valid.allDay(), valid.zone(), valid.recurrence());
        var row = new EventRow(id, me, valid.title(), valid.notes(), valid.start(), valid.end(), valid.allDay(),
            valid.zone().getId(), valid.recurrence(), request.reminderMinutes(), valid.online(), valid.conversationId(),
            series.nextReminderAfter(clock.instant(), request.reminderMinutes()));
        events.update(row);
        if (!java.util.Objects.equals(old.conversationId(), row.conversationId())) {
            events.deleteMemberResponses(id);
        }
        events.setInvited(id, attendees);
        var newlyInvited = new LinkedHashSet<>(attendees);
        newlyInvited.removeAll(alreadyInvited);
        publishInvited(id, me, newlyInvited);
        // 时间或重复规则改了，大家要重新回复
        if (!old.startsAt().equals(row.startsAt()) || !old.endsAt().equals(row.endsAt())
            || !old.recurrence().equals(row.recurrence()) || old.allDay() != row.allDay()
            || !old.timeZone().equals(row.timeZone())) {
            events.resetResponses(id);
        }
        var affected = new LinkedHashSet<>(before);
        affected.addAll(audience(row, events.attendees(id)));
        publishChanged(id, affected);
        return get(me, id);
    }

    @Transactional
    void delete(UUID me, UUID id) {
        var row = visible(me, id);
        requireOrganizer(me, row);
        var affected = audience(row, events.attendees(id));
        events.delete(id);
        publishChanged(id, affected);
    }

    @Transactional
    void respond(UUID me, UUID id, String response) {
        var row = visible(me, id);
        if (row.organizerId().equals(me)) {
            throw new ApiException(HttpStatus.FORBIDDEN, "organizer_cannot_respond",
                "The organizer does not reply to their own event");
        }
        if (!"accepted".equals(response) && !"declined".equals(response)) {
            throw ApiException.invalidField("response", "invalid", "response must be accepted or declined");
        }
        events.respond(id, me, response);
        var rows = events.attendees(id);
        var affected = new LinkedHashSet<UUID>();
        affected.add(row.organizerId());
        affected.add(me);
        rows.stream().filter(AttendeeRow::invited).forEach(a -> affected.add(a.userId()));
        // 频道可能有几百人，回复只告诉组织者和被邀请的人；聊天和小群人少，大家都看得到谁回复了
        if (row.conversationId() != null && !"channel".equals(conversations.typeOf(row.conversationId()).orElse(""))) {
            affected.addAll(conversations.memberIds(row.conversationId()));
        }
        publishChanged(id, affected);
    }

    // ---- 提醒 ----

    /**
     * 找到点的提醒、发出去、把 next_reminder_at 挪到下一次。晚了超过 10 分钟的只挪不发。
     * 行锁加 SKIP LOCKED：两个实例同时跑，一个事件只会被一边处理。每 30 秒由 ReminderJob 调用。
     */
    @Transactional
    int remindDue() {
        var now = clock.instant();
        int sent = 0;
        for (int round = 0; round < 20; round++) {
            var due = events.lockDue(now, 100);
            if (due.isEmpty()) {
                break;
            }
            for (var row : due) {
                var series = row.series();
                var minutes = row.reminderMinutes();
                if (minutes != null && Duration.between(row.nextReminderAt(), now).compareTo(LATE_LIMIT) <= 0) {
                    var start = row.nextReminderAt().plus(minutes, ChronoUnit.MINUTES);
                    var recipients = reminderRecipients(row);
                    if (!recipients.isEmpty()) {
                        publisher.publishEvent(new ReminderDue(row.id(), row.title(), start, row.allDay(), minutes,
                            recipients));
                        sent++;
                    }
                }
                events.setNextReminder(row.id(), series.nextReminderAfter(now, minutes));
            }
        }
        return sent;
    }

    /** 组织者、明确邀请的人、会话成员，去掉回复了「不参加」的。 */
    private Set<UUID> reminderRecipients(EventRow row) {
        var rows = events.attendees(row.id());
        var recipients = new LinkedHashSet<UUID>();
        recipients.add(row.organizerId());
        rows.stream().filter(AttendeeRow::invited).forEach(a -> recipients.add(a.userId()));
        if (row.conversationId() != null) {
            recipients.addAll(conversations.memberIds(row.conversationId()));
        }
        rows.stream().filter(a -> "declined".equals(a.response())).forEach(a -> recipients.remove(a.userId()));
        return recipients;
    }

    // ---- 内部 ----

    private record Item(EventRow row, Instant start, Instant end) {
    }

    private record Valid(String title, String notes, Instant start, Instant end, boolean allDay, ZoneId zone,
                         String recurrence, boolean online, UUID conversationId) {
    }

    private Valid validate(EventRequest request) {
        if (request == null) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "malformed_request", "Request body is required");
        }
        var title = request.title() == null ? "" : request.title().strip();
        if (title.isEmpty()) {
            throw ApiException.invalidField("title", "required", "title is required");
        }
        if (title.length() > 200) {
            throw ApiException.invalidField("title", "length", "title is at most 200 characters");
        }
        var notes = request.notes() == null ? "" : request.notes();
        if (notes.length() > 4000) {
            throw ApiException.invalidField("notes", "length", "notes are at most 4000 characters");
        }
        ZoneId zone;
        try {
            if (request.timeZone() == null || !ZoneId.getAvailableZoneIds().contains(request.timeZone())) {
                throw new IllegalArgumentException();
            }
            zone = ZoneId.of(request.timeZone());
        } catch (RuntimeException e) {
            throw ApiException.invalidField("timeZone", "invalid", "timeZone must be an IANA zone name");
        }
        var recurrence = request.recurrence() == null ? "none" : request.recurrence();
        if (!RECURRENCES.contains(recurrence)) {
            throw ApiException.invalidField("recurrence", "invalid", "unknown recurrence");
        }
        if (request.reminderMinutes() != null && !REMINDERS.contains(request.reminderMinutes())) {
            throw ApiException.invalidField("reminderMinutes", "invalid", "unsupported reminder");
        }
        var start = request.start();
        var end = request.end();
        if (start == null) {
            throw ApiException.invalidField("start", "required", "start is required");
        }
        if (end == null) {
            throw ApiException.invalidField("end", "required", "end is required");
        }
        if (start.isBefore(EARLIEST) || start.isAfter(LATEST)) {
            throw ApiException.invalidField("start", "out_of_range", "start is out of range");
        }
        if (!end.isAfter(start)) {
            throw ApiException.invalidField("end", "before_start", "end must be after start");
        }
        boolean allDay = Boolean.TRUE.equals(request.allDay());
        if (allDay) {
            if (!start.atZone(zone).toLocalTime().equals(LocalTime.MIDNIGHT)) {
                throw ApiException.invalidField("start", "not_whole_day", "all-day start must be midnight in timeZone");
            }
            if (!end.atZone(zone).toLocalTime().equals(LocalTime.MIDNIGHT)) {
                throw ApiException.invalidField("end", "not_whole_day", "all-day end must be midnight in timeZone");
            }
            long days = ChronoUnit.DAYS.between(start.atZone(zone).toLocalDate(), end.atZone(zone).toLocalDate());
            if (days > Series.MAX_DAYS) {
                throw ApiException.invalidField("end", "too_long", "an event is at most 14 days");
            }
        } else if (Duration.between(start, end).compareTo(Duration.ofDays(Series.MAX_DAYS)) > 0) {
            throw ApiException.invalidField("end", "too_long", "an event is at most 14 days");
        }
        boolean online = Boolean.TRUE.equals(request.online());
        if (online && request.conversationId() == null) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "online_needs_conversation",
                "An online meeting needs a conversation to hold the call in");
        }
        return new Valid(title, notes, start, end, allDay, zone, recurrence, online, request.conversationId());
    }

    /** 被邀请的人必须是在职同事；组织者自己不用邀请。 */
    private Set<UUID> attendeeIds(UUID me, EventRequest request) {
        var ids = new LinkedHashSet<UUID>(request.attendeeIds() == null ? List.of() : request.attendeeIds());
        ids.remove(me);
        if (ids.size() > MAX_ATTENDEES) {
            throw ApiException.invalidField("attendeeIds", "too_many", "at most " + MAX_ATTENDEES + " attendees");
        }
        if (!users.activeAmongColleagues(ids).containsAll(ids)) {
            throw ApiException.invalidField("attendeeIds", "unknown_user", "Every attendee must be an active colleague");
        }
        return ids;
    }

    /** 看得到就返回；看不到 404。 */
    private EventRow visible(UUID me, UUID id) {
        var row = events.find(id).orElseThrow(CalendarService::notFound);
        boolean canSee = row.organizerId().equals(me) || events.invited(id, me)
            || (row.conversationId() != null && conversations.isMember(row.conversationId(), me));
        if (!canSee) {
            throw notFound();
        }
        return row;
    }

    private static void requireOrganizer(UUID me, EventRow row) {
        if (!row.organizerId().equals(me)) {
            throw new ApiException(HttpStatus.FORBIDDEN, "not_organizer", "Only the organizer can change this event");
        }
    }

    private static ApiException notFound() {
        return new ApiException(HttpStatus.NOT_FOUND, "event_not_found", "Event not found");
    }

    /** 这个事件牵涉的所有人：组织者、被邀请的、会话成员。 */
    private Set<UUID> audience(EventRow row, List<AttendeeRow> rows) {
        var all = new LinkedHashSet<UUID>();
        all.add(row.organizerId());
        rows.stream().filter(AttendeeRow::invited).forEach(a -> all.add(a.userId()));
        if (row.conversationId() != null) {
            all.addAll(conversations.memberIds(row.conversationId()));
        }
        return all;
    }

    /** 新邀请的人（不含组织者）：没有新人就不发。 */
    private void publishInvited(UUID eventId, UUID organizerId, Set<UUID> userIds) {
        if (!userIds.isEmpty()) {
            publisher.publishEvent(new Invited(eventId, organizerId, Set.copyOf(userIds)));
        }
    }

    private void publishChanged(UUID eventId, Set<UUID> userIds) {
        publisher.publishEvent(new Changed(eventId, Set.copyOf(userIds)));
    }

    /** 批量拼出返回给前端的样子：名字、会话、回复一次查完。 */
    private List<EventView> views(UUID me, List<Item> items) {
        if (items.isEmpty()) {
            return List.of();
        }
        var rowIds = items.stream().map(i -> i.row().id()).distinct().toList();
        var attendeeRows = events.attendees(rowIds);
        var conversationIds = items.stream().map(i -> i.row().conversationId()).filter(java.util.Objects::nonNull)
            .collect(java.util.stream.Collectors.toCollection(LinkedHashSet::new));
        var briefs = conversations.briefs(conversationIds);
        // 聊天和小群人少，没回复的成员也列出来（待回复）；频道只列回复过的人
        var members = new HashMap<UUID, List<UUID>>();
        for (var id : conversationIds) {
            var brief = briefs.get(id);
            if (brief != null && !"channel".equals(brief.type())) {
                members.put(id, conversations.memberIds(id));
            }
        }
        var people = new HashSet<UUID>();
        items.forEach(i -> people.add(i.row().organizerId()));
        attendeeRows.values().forEach(list -> list.forEach(a -> people.add(a.userId())));
        members.values().forEach(people::addAll);
        Map<UUID, UserSummary> names = users.findAll(people);

        var result = new ArrayList<EventView>();
        for (var item : items) {
            var row = item.row();
            var rows = attendeeRows.getOrDefault(row.id(), List.of());
            var attendees = new ArrayList<AttendeeView>();
            var seen = new HashSet<UUID>();
            seen.add(row.organizerId());
            for (var a : rows) {
                if (seen.add(a.userId())) {
                    attendees.add(new AttendeeView(a.userId(), nameOf(names, a.userId()), a.response()));
                }
            }
            for (var memberId : members.getOrDefault(row.conversationId(), List.of())) {
                if (seen.add(memberId)) {
                    attendees.add(new AttendeeView(memberId, nameOf(names, memberId), "pending"));
                }
            }
            String mine;
            if (row.organizerId().equals(me)) {
                mine = "organizer";
            } else {
                mine = rows.stream().filter(a -> a.userId().equals(me)).map(AttendeeRow::response).findFirst()
                    .orElse("pending");
            }
            ConversationRef conversation = null;
            if (row.conversationId() != null) {
                var brief = briefs.get(row.conversationId());
                if (brief != null) {
                    conversation = ref(brief);
                }
            }
            result.add(new EventView(row.id(), item.start(), item.end(), row.allDay(), row.title(), row.notes(),
                row.timeZone(), row.recurrence(), row.reminderMinutes(), row.online(), conversation,
                new PersonRef(row.organizerId(), nameOf(names, row.organizerId())), attendees, mine,
                row.organizerId().equals(me)));
        }
        return result;
    }

    private static ConversationRef ref(ConversationBrief brief) {
        return new ConversationRef(brief.id(), brief.type(), brief.name(), brief.teamId());
    }

    private static String nameOf(Map<UUID, UserSummary> names, UUID id) {
        var user = names.get(id);
        return user == null ? "?" : user.displayName();
    }
}
