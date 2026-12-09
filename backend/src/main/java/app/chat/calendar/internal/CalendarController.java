package app.chat.calendar.internal;

import app.chat.calendar.internal.CalendarDtos.DoneRequest;
import app.chat.calendar.internal.CalendarDtos.EventRequest;
import app.chat.calendar.internal.CalendarDtos.EventView;
import app.chat.calendar.internal.CalendarDtos.ResponseRequest;
import app.chat.shared.security.CurrentUser;
import java.time.Instant;
import java.util.List;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

/** 日历事件（含任务、外出、专注时间、工作地点、生日）：查一段时间、建、改、取消、回复参加或不参加、任务打勾。 */
@RestController
class CalendarController {

    private final CalendarService calendar;

    CalendarController(CalendarService calendar) {
        this.calendar = calendar;
    }

    @GetMapping("/api/calendar/events")
    List<EventView> list(@AuthenticationPrincipal CurrentUser user, @RequestParam Instant from, @RequestParam Instant to) {
        return calendar.list(user.id(), from, to);
    }

    @GetMapping("/api/calendar/events/{id}")
    EventView get(@AuthenticationPrincipal CurrentUser user, @PathVariable UUID id) {
        return calendar.get(user.id(), id);
    }

    @PostMapping("/api/calendar/events")
    @ResponseStatus(HttpStatus.CREATED)
    EventView create(@AuthenticationPrincipal CurrentUser user, @RequestBody EventRequest request) {
        return calendar.create(user.id(), request);
    }

    @PutMapping("/api/calendar/events/{id}")
    EventView update(@AuthenticationPrincipal CurrentUser user, @PathVariable UUID id,
                     @RequestBody EventRequest request) {
        return calendar.update(user.id(), id, request);
    }

    @DeleteMapping("/api/calendar/events/{id}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    void delete(@AuthenticationPrincipal CurrentUser user, @PathVariable UUID id) {
        calendar.delete(user.id(), id);
    }

    @PutMapping("/api/calendar/events/{id}/response")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    void respond(@AuthenticationPrincipal CurrentUser user, @PathVariable UUID id,
                 @RequestBody ResponseRequest request) {
        calendar.respond(user.id(), id, request == null ? null : request.response());
    }

    @PutMapping("/api/calendar/events/{id}/done")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    void done(@AuthenticationPrincipal CurrentUser user, @PathVariable UUID id, @RequestBody DoneRequest request) {
        calendar.setDone(user.id(), id, request == null ? null : request.occurrenceStart(),
            request == null ? null : request.done());
    }
}
