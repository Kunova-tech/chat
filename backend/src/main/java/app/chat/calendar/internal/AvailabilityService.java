package app.chat.calendar.internal;

import app.chat.calendar.CalendarEvents.TimeZoneChanged;
import app.chat.calendar.internal.CalendarSettingsRepository.Settings;
import app.chat.conversation.ConversationAccess;
import java.time.Clock;
import java.time.DayOfWeek;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalTime;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.Set;
import java.util.UUID;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/**
 * 同事资料卡上的「空闲 / 忙碌」「工作时间」「当地时间」。
 * 忙不忙只看时间段，不给标题、不给是什么会（谁都能看任何同事的忙闲，像 Teams）。
 */
@Service
class AvailabilityService {

    /** 往后看多久的日程：够算「空闲到几点」「几点结束」。 */
    static final Duration HORIZON = Duration.ofHours(24);

    /**
     * busyUntil：现在正在忙（会议中），忙到什么时候（连着的会算一段）；不忙为空。
     * nextBusyAt：接下来 24 小时里下一个会几点开始（正在忙时是忙完以后的下一个）；没有为空。
     */
    record Availability(String timeZone, Set<DayOfWeek> workDays, LocalTime workStart, LocalTime workEnd,
                        Instant busyUntil, Instant nextBusyAt) {
    }

    private record Interval(Instant start, Instant end) {
    }

    private final CalendarRepository events;
    private final CalendarSettingsRepository settings;
    private final ConversationAccess conversations;
    private final ApplicationEventPublisher publisher;
    private final Clock clock;

    AvailabilityService(CalendarRepository events, CalendarSettingsRepository settings, ConversationAccess conversations,
                        ApplicationEventPublisher publisher, Clock clock) {
        this.events = events;
        this.settings = settings;
        this.conversations = conversations;
        this.publisher = publisher;
        this.clock = clock;
    }

    @Transactional(readOnly = true)
    Settings settingsOf(UUID userId) {
        return settings.find(userId);
    }

    /** 浏览器报告的时区。变了才记，并告诉通知模块（免打扰按这个时区算）。 */
    @Transactional
    void reportTimeZone(UUID userId, ZoneId zone) {
        if (settings.saveTimeZone(userId, zone.getId())) {
            publisher.publishEvent(new TimeZoneChanged(userId, zone.getId()));
        }
    }

    @Transactional
    void saveWorkHours(UUID userId, Set<DayOfWeek> days, LocalTime start, LocalTime end) {
        settings.saveWorkHours(userId, days, start, end);
    }

    @Transactional(readOnly = true)
    Availability of(UUID userId) {
        var mine = settings.find(userId);
        var now = clock.instant();
        var busy = busyIntervals(userId, now, now.plus(HORIZON));
        Instant busyUntil = null;
        Instant nextBusyAt = null;
        for (var interval : busy) {
            if (!interval.start().isAfter(now)) {
                busyUntil = interval.end();
            } else {
                nextBusyAt = interval.start();
                break;
            }
        }
        return new Availability(mine.timeZone(), mine.workDays(), mine.workStart(), mine.workEnd(), busyUntil, nextBusyAt);
    }

    /**
     * 这个人 [from, to) 里忙的时间段，按开始排、连着或重叠的合成一段。
     * 算忙的：他组织的、被明确邀请且没回复不参加的、自己回复了参加的。全天事件不算（多是放假、提醒，不是开会）。
     */
    private List<Interval> busyIntervals(UUID userId, Instant from, Instant to) {
        var rows = events.visibleBetween(userId, conversations.conversationIdsOf(userId), from, to);
        if (rows.isEmpty()) {
            return List.of();
        }
        var attendees = events.attendees(rows.stream().map(CalendarRepository.EventRow::id).toList());
        var raw = new ArrayList<Interval>();
        for (var row : rows) {
            if (row.allDay()) {
                continue;
            }
            var counts = row.organizerId().equals(userId) || attendees.getOrDefault(row.id(), List.of()).stream()
                .anyMatch(a -> a.userId().equals(userId) && !"declined".equals(a.response())
                    && (a.invited() || "accepted".equals(a.response())));
            if (!counts) {
                continue;
            }
            for (var occurrence : row.series().between(from, to)) {
                if (occurrence.end().isAfter(from)) {
                    raw.add(new Interval(occurrence.start(), occurrence.end()));
                }
            }
        }
        raw.sort(Comparator.comparing(Interval::start));
        var merged = new ArrayList<Interval>();
        for (var interval : raw) {
            if (!merged.isEmpty() && !interval.start().isAfter(merged.getLast().end())) {
                var last = merged.removeLast();
                merged.add(new Interval(last.start(), interval.end().isAfter(last.end()) ? interval.end() : last.end()));
            } else {
                merged.add(interval);
            }
        }
        return merged;
    }
}
