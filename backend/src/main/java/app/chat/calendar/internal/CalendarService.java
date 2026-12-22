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
import app.chat.conversation.MeetingCards;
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
    static final Set<String> RECURRENCES = Set.of("none", "daily", "weekdays", "weekly", "monthly", "yearly");
    static final Set<String> KINDS = Set.of("event", "task", "out_of_office", "focus", "working_location", "birthday");
    static final Set<String> LOCATIONS = Set.of("office", "home", "other");
    /** 不重复的外出最长这么多天（放长假）；别的事件、重复的外出还是最长 14 天。 */
    static final int MAX_OUT_OF_OFFICE_DAYS = 92;
    /** 开了自动拒绝的外出、专注时间，往后看这么久里已有的会一起拒掉。 */
    static final Duration DECLINE_AHEAD = Duration.ofDays(92);
    /** 提醒晚了超过这么久就不发了（服务停过、部署重启之后补发一堆老提醒没意义）。 */
    static final Duration LATE_LIMIT = Duration.ofMinutes(10);
    private static final Instant EARLIEST = Instant.parse("2000-01-01T00:00:00Z");
    private static final Instant LATEST = Instant.parse("2100-01-01T00:00:00Z");

    private final CalendarRepository events;
    private final ConversationAccess conversations;
    private final MeetingCards meetingCards;
    private final UserDirectory users;
    private final ApplicationEventPublisher publisher;
    private final Clock clock;

    CalendarService(CalendarRepository events, ConversationAccess conversations, MeetingCards meetingCards,
                    UserDirectory users, ApplicationEventPublisher publisher, Clock clock) {
        this.events = events;
        this.conversations = conversations;
        this.meetingCards = meetingCards;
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
        var kind = request == null || request.kind() == null ? "event" : request.kind();
        if (!KINDS.contains(kind)) {
            throw ApiException.invalidField("kind", "invalid", "unknown kind");
        }
        var valid = validate(request, kind);
        if (valid.conversationId() != null && !conversations.isMember(valid.conversationId(), me)) {
            throw notFound();
        }
        var attendees = attendeeIds(me, request, kind);
        var now = clock.instant();
        var row = row(UUID.randomUUID(), me, valid, kind, now);
        events.insert(row);
        events.setInvited(row.id(), attendees);
        publishInvited(row.id(), me, attendees);
        autoDeclineInvitees(row, attendees);
        publishChanged(row.id(), audience(row, events.attendees(row.id())));
        declineExisting(me, row);
        // 关联了会话的事件：会话里留一张会议卡片
        if (row.conversationId() != null) {
            meetingCards.post(row.conversationId(), me, new MeetingCards.Meeting(row.id(), row.title(), row.startsAt(),
                row.endsAt(), row.allDay(), row.online()));
        }
        return get(me, row.id());
    }

    @Transactional
    EventView update(UUID me, UUID id, EventRequest request) {
        var old = visible(me, id);
        requireOrganizer(me, old);
        var valid = validate(request, old.kind());
        if (valid.conversationId() != null && !valid.conversationId().equals(old.conversationId())
            && !conversations.isMember(valid.conversationId(), me)) {
            throw notFound();
        }
        var attendees = attendeeIds(me, request, old.kind());
        var oldAttendees = events.attendees(id);
        var before = audience(old, oldAttendees);
        var alreadyInvited = new HashSet<UUID>();
        oldAttendees.stream().filter(AttendeeRow::invited).forEach(a -> alreadyInvited.add(a.userId()));
        var row = row(id, me, valid, old.kind(), clock.instant());
        events.update(row);
        if (!java.util.Objects.equals(old.conversationId(), row.conversationId())) {
            events.deleteMemberResponses(id);
        }
        events.setInvited(id, attendees);
        var newlyInvited = new LinkedHashSet<>(attendees);
        newlyInvited.removeAll(alreadyInvited);
        publishInvited(id, me, newlyInvited);
        // 时间或重复规则改了，大家要重新回复（开着自动拒绝的人按新时间再看一遍）
        var toCheck = newlyInvited;
        if (!old.startsAt().equals(row.startsAt()) || !old.endsAt().equals(row.endsAt())
            || !old.recurrence().equals(row.recurrence()) || old.allDay() != row.allDay()
            || !old.timeZone().equals(row.timeZone())) {
            events.resetResponses(id);
            toCheck = new LinkedHashSet<>(attendees);
        }
        autoDeclineInvitees(row, toCheck);
        var affected = new LinkedHashSet<>(before);
        affected.addAll(audience(row, events.attendees(id)));
        publishChanged(id, affected);
        declineExisting(me, row);
        return get(me, id);
    }

    /** 任务的某一次打勾 / 取消打勾。只有自己的任务，occurrenceStart 要是真的有的那一次。 */
    @Transactional
    void setDone(UUID me, UUID id, Instant occurrenceStart, Boolean done) {
        var row = visible(me, id);
        requireOrganizer(me, row);
        if (!"task".equals(row.kind())) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "not_a_task", "Only a task can be marked done");
        }
        if (occurrenceStart == null || done == null) {
            throw ApiException.invalidField(occurrenceStart == null ? "occurrenceStart" : "done", "required",
                "occurrenceStart and done are required");
        }
        boolean exists = row.series().between(occurrenceStart, occurrenceStart.plusMillis(1)).stream()
            .anyMatch(o -> o.start().equals(occurrenceStart));
        if (!exists) {
            throw ApiException.invalidField("occurrenceStart", "invalid", "the task has no such occurrence");
        }
        events.setDone(id, occurrenceStart, done);
        publishChanged(id, Set.of(me));
    }

    /**
     * 新邀请的人里，开着「自动拒绝」的外出或专注时间正好盖住这个会的：直接替他回「不参加」，附上他写的那句话。
     * 只管不重复的会（回复是针对整个系列的，重复的会只撞上一次就整个拒掉不对）。
     */
    private void autoDeclineInvitees(EventRow row, Set<UUID> invitees) {
        if (!row.isEvent() || !"none".equals(row.recurrence()) || invitees.isEmpty()) {
            return;
        }
        for (var status : events.statusesBetween(invitees, row.startsAt(), row.endsAt())) {
            if (!status.autoDecline() || "working_location".equals(status.kind())) {
                continue;
            }
            boolean overlaps = !status.series().between(row.startsAt(), row.endsAt()).isEmpty();
            if (overlaps) {
                events.respond(row.id(), status.organizerId(), "declined", status.declineMessage());
            }
        }
    }

    /** 自己开了自动拒绝的外出 / 专注时间：这段时间里已经收到的（不重复的）会一起拒掉，告诉组织者。 */
    private void declineExisting(UUID me, EventRow row) {
        if (!row.autoDecline()) {
            return;
        }
        var now = clock.instant();
        for (var occurrence : row.series().between(now, now.plus(DECLINE_AHEAD))) {
            for (var meeting : events.invitationsOverlapping(me, occurrence.start(), occurrence.end())) {
                events.respond(meeting.id(), me, "declined", row.declineMessage());
                var affected = new LinkedHashSet<UUID>();
                affected.add(meeting.organizerId());
                affected.add(me);
                events.attendees(meeting.id()).stream().filter(AttendeeRow::invited).forEach(a -> affected.add(a.userId()));
                publishChanged(meeting.id(), affected);
            }
        }
    }

    private EventRow row(UUID id, UUID me, Valid valid, String kind, Instant now) {
        var series = new Series(valid.start(), valid.end(), valid.allDay(), valid.zone(), valid.recurrence());
        return new EventRow(id, me, valid.title(), valid.notes(), valid.start(), valid.end(), valid.allDay(),
            valid.zone().getId(), valid.recurrence(), valid.reminderMinutes(), valid.online(), valid.conversationId(),
            series.nextReminderAfter(now, valid.reminderMinutes()), kind, valid.autoDecline(), valid.declineMessage(),
            valid.muteNotifications(), valid.locationKind(), valid.locationName());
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
     * 找到点的提醒、发出去、把 next_reminder_at 挪到下一次。晚了超过 10 分钟的、任务这一次已经打勾的只挪不发。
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
            var done = events.doneOccurrences(due.stream().filter(r -> "task".equals(r.kind())).map(EventRow::id).toList());
            for (var row : due) {
                var series = row.series();
                var minutes = row.reminderMinutes();
                if (minutes != null && Duration.between(row.nextReminderAt(), now).compareTo(LATE_LIMIT) <= 0) {
                    var start = row.nextReminderAt().plus(minutes, ChronoUnit.MINUTES);
                    boolean finished = done.getOrDefault(row.id(), Set.of()).contains(start);
                    var recipients = finished ? Set.<UUID>of() : reminderRecipients(row);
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
                         String recurrence, boolean online, UUID conversationId, Integer reminderMinutes,
                         boolean autoDecline, String declineMessage, boolean muteNotifications, String locationKind,
                         String locationName) {
    }

    /** 按种类检查。kind 已经确认是 KINDS 里的。 */
    private Valid validate(EventRequest request, String kind) {
        if (request == null) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "malformed_request", "Request body is required");
        }
        boolean event = "event".equals(kind);
        if (!event) {
            // 只有事件能请人、挂到会话、开线上会议
            if (request.attendeeIds() != null && !request.attendeeIds().isEmpty()) {
                throw ApiException.invalidField("attendeeIds", "not_allowed", "only an event has attendees");
            }
            if (request.conversationId() != null) {
                throw ApiException.invalidField("conversationId", "not_allowed", "only an event belongs to a conversation");
            }
            if (Boolean.TRUE.equals(request.online())) {
                throw ApiException.invalidField("online", "not_allowed", "only an event can be an online meeting");
            }
        }
        // 工作地点：标题就是地点（办公室 / 在家由前端按语言显示，其他地点是自己写的名字）
        String locationKind = null;
        String locationName = "";
        if ("working_location".equals(kind)) {
            locationKind = request.locationKind();
            if (locationKind == null || !LOCATIONS.contains(locationKind)) {
                throw ApiException.invalidField("locationKind", "invalid", "locationKind must be office, home or other");
            }
            locationName = request.locationName() == null ? "" : request.locationName().strip();
            if (locationName.length() > 100) {
                throw ApiException.invalidField("locationName", "length", "locationName is at most 100 characters");
            }
            if ("other".equals(locationKind) && locationName.isEmpty()) {
                throw ApiException.invalidField("locationName", "required", "say where you work");
            }
        }
        boolean autoDecline = false;
        var declineMessage = "";
        if ("out_of_office".equals(kind) || "focus".equals(kind)) {
            autoDecline = Boolean.TRUE.equals(request.autoDecline());
            declineMessage = request.declineMessage() == null ? "" : request.declineMessage().strip();
            if (declineMessage.length() > 500) {
                throw ApiException.invalidField("declineMessage", "length", "declineMessage is at most 500 characters");
            }
        }
        boolean mute = "focus".equals(kind) && Boolean.TRUE.equals(request.muteNotifications());
        // 外出、工作地点没有提醒
        var reminderMinutes = "out_of_office".equals(kind) || "working_location".equals(kind)
            ? null : request.reminderMinutes();

        var title = request.title() == null ? "" : request.title().strip();
        if (title.isEmpty() && locationKind != null) {
            title = locationName.isEmpty() ? locationKind : locationName;
        }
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
        // 生日每年一次
        if ("birthday".equals(kind)) {
            recurrence = "yearly";
        }
        if (reminderMinutes != null && !REMINDERS.contains(reminderMinutes)) {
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
        if (!allDay && ("birthday".equals(kind) || "working_location".equals(kind))) {
            throw ApiException.invalidField("allDay", "required", "a birthday or working location is all day");
        }
        // 不重复的外出可以长一些（放长假）
        int maxDays = "out_of_office".equals(kind) && "none".equals(recurrence) ? MAX_OUT_OF_OFFICE_DAYS : Series.MAX_DAYS;
        if ("birthday".equals(kind) && allDay
            && ChronoUnit.DAYS.between(start.atZone(zone).toLocalDate(), end.atZone(zone).toLocalDate()) != 1) {
            throw ApiException.invalidField("end", "one_day", "a birthday is one day");
        }
        if (allDay) {
            if (!start.atZone(zone).toLocalTime().equals(LocalTime.MIDNIGHT)) {
                throw ApiException.invalidField("start", "not_whole_day", "all-day start must be midnight in timeZone");
            }
            if (!end.atZone(zone).toLocalTime().equals(LocalTime.MIDNIGHT)) {
                throw ApiException.invalidField("end", "not_whole_day", "all-day end must be midnight in timeZone");
            }
            long days = ChronoUnit.DAYS.between(start.atZone(zone).toLocalDate(), end.atZone(zone).toLocalDate());
            if (days > maxDays) {
                throw ApiException.invalidField("end", "too_long", "an event is at most " + maxDays + " days");
            }
        } else if (Duration.between(start, end).compareTo(Duration.ofDays(maxDays)) > 0) {
            throw ApiException.invalidField("end", "too_long", "an event is at most " + maxDays + " days");
        }
        boolean online = Boolean.TRUE.equals(request.online());
        if (online && request.conversationId() == null) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "online_needs_conversation",
                "An online meeting needs a conversation to hold the call in");
        }
        return new Valid(title, notes, start, end, allDay, zone, recurrence, online, request.conversationId(),
            reminderMinutes, autoDecline, declineMessage, mute, locationKind, locationName);
    }

    /**
     * 被邀请的人必须是同公司的在职同事（别的公司的人不行，ADR-0025）；组织者自己不用邀请。
     * 只有事件有参加人（别的种类在 validate 里已经挡掉）。
     */
    private Set<UUID> attendeeIds(UUID me, EventRequest request, String kind) {
        if (!"event".equals(kind)) {
            return Set.of();
        }
        var ids = new LinkedHashSet<UUID>(request.attendeeIds() == null ? List.of() : request.attendeeIds());
        ids.remove(me);
        if (ids.size() > MAX_ATTENDEES) {
            throw ApiException.invalidField("attendeeIds", "too_many", "at most " + MAX_ATTENDEES + " attendees");
        }
        if (!users.colleaguesAmong(me, ids).containsAll(ids)) {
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
        var done = events.doneOccurrences(items.stream().filter(i -> "task".equals(i.row().kind()))
            .map(i -> i.row().id()).distinct().toList());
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
                    attendees.add(new AttendeeView(a.userId(), nameOf(names, a.userId()), a.response(), a.comment(),
                        a.invited()));
                }
            }
            for (var memberId : members.getOrDefault(row.conversationId(), List.of())) {
                if (seen.add(memberId)) {
                    attendees.add(new AttendeeView(memberId, nameOf(names, memberId), "pending", null, false));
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
                row.organizerId().equals(me), row.kind(), done.getOrDefault(row.id(), Set.of()).contains(item.start()),
                row.autoDecline(), row.declineMessage(), row.muteNotifications(), row.locationKind(), row.locationName()));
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
