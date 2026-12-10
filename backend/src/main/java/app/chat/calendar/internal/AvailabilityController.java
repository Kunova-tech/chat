package app.chat.calendar.internal;

import app.chat.calendar.internal.AvailabilityService.Availability;
import app.chat.calendar.internal.CalendarSettingsRepository.Settings;
import app.chat.identity.UserDirectory;
import app.chat.shared.security.CurrentUser;
import app.chat.shared.web.ApiException;
import java.time.DateTimeException;
import java.time.DayOfWeek;
import java.time.Instant;
import java.time.LocalTime;
import java.time.ZoneId;
import java.time.format.DateTimeParseException;
import java.util.EnumSet;
import java.util.List;
import java.util.Set;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

/** 自己的时区、工作时间；同事资料卡上的空闲忙碌、工作时间、当地时间。 */
@RestController
class AvailabilityController {

    /** workDays 用 1（周一）到 7（周日）；workStart、workEnd 是 "09:00" 这样的时刻。timeZone 还不知道时为空。 */
    record SettingsView(String timeZone, List<Integer> workDays, String workStart, String workEnd) {
    }

    /** outOfOfficeUntil / focusUntil：正在外出 / 专注时间里，到几点；locationKind / locationName：今天写的工作地点。 */
    record AvailabilityView(String timeZone, List<Integer> workDays, String workStart, String workEnd,
                            Instant busyUntil, Instant nextBusyAt, Instant outOfOfficeUntil, Instant focusUntil,
                            String locationKind, String locationName) {
    }

    record TimeZoneRequest(String timeZone) {
    }

    record WorkHoursRequest(List<Integer> workDays, String workStart, String workEnd) {
    }

    private final AvailabilityService availability;
    private final UserDirectory users;

    AvailabilityController(AvailabilityService availability, UserDirectory users) {
        this.availability = availability;
        this.users = users;
    }

    @GetMapping("/api/calendar/settings")
    SettingsView mine(@AuthenticationPrincipal CurrentUser user) {
        return view(availability.settingsOf(user.id()));
    }

    /** 页面打开时报告浏览器的时区（Intl 的时区名，比如 Asia/Kuala_Lumpur）。 */
    @PutMapping("/api/calendar/settings/time-zone")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    void timeZone(@AuthenticationPrincipal CurrentUser user, @RequestBody TimeZoneRequest body) {
        var name = body == null ? null : body.timeZone();
        if (name == null || name.isBlank() || name.length() > 64) {
            throw ApiException.invalidField("timeZone", "invalid", "timeZone is required");
        }
        ZoneId zone;
        try {
            zone = ZoneId.of(name);
        } catch (DateTimeException e) {
            throw ApiException.invalidField("timeZone", "invalid", "Unknown time zone");
        }
        availability.reportTimeZone(user.id(), zone);
    }

    @PutMapping("/api/calendar/settings/work-hours")
    SettingsView workHours(@AuthenticationPrincipal CurrentUser user, @RequestBody WorkHoursRequest body) {
        if (body == null || body.workDays() == null) {
            throw ApiException.invalidField("workDays", "invalid", "workDays is required");
        }
        Set<DayOfWeek> days = EnumSet.noneOf(DayOfWeek.class);
        for (var day : body.workDays()) {
            if (day == null || day < 1 || day > 7) {
                throw ApiException.invalidField("workDays", "invalid", "workDays must be 1 (Monday) to 7 (Sunday)");
            }
            days.add(DayOfWeek.of(day));
        }
        var start = time("workStart", body.workStart());
        var end = time("workEnd", body.workEnd());
        if (!end.isAfter(start)) {
            throw ApiException.invalidField("workEnd", "before_start", "workEnd must be after workStart");
        }
        availability.saveWorkHours(user.id(), days, start, end);
        return view(availability.settingsOf(user.id()));
    }

    /** 同事的空闲忙碌、工作时间、时区。只查得到同公司的在职同事（含自己），别的一律 404。 */
    @GetMapping("/api/calendar/availability/{userId}")
    AvailabilityView of(@AuthenticationPrincipal CurrentUser user, @PathVariable UUID userId) {
        if (!users.colleaguesAmong(user.id(), Set.of(userId)).contains(userId)) {
            throw new ApiException(HttpStatus.NOT_FOUND, "not_found", "Not found");
        }
        Availability a = availability.of(userId);
        return new AvailabilityView(a.timeZone(), dayNumbers(a.workDays()), format(a.workStart()), format(a.workEnd()),
            a.busyUntil(), a.nextBusyAt(), a.outOfOfficeUntil(), a.focusUntil(), a.locationKind(), a.locationName());
    }

    private static SettingsView view(Settings s) {
        return new SettingsView(s.timeZone(), dayNumbers(s.workDays()), format(s.workStart()), format(s.workEnd()));
    }

    private static List<Integer> dayNumbers(Set<DayOfWeek> days) {
        return days.stream().map(DayOfWeek::getValue).sorted().toList();
    }

    private static String format(LocalTime time) {
        return "%02d:%02d".formatted(time.getHour(), time.getMinute());
    }

    private static LocalTime time(String field, String value) {
        if (value == null) {
            throw ApiException.invalidField(field, "invalid", field + " is required");
        }
        try {
            return LocalTime.parse(value);
        } catch (DateTimeParseException e) {
            throw ApiException.invalidField(field, "invalid", field + " must look like 09:00");
        }
    }
}
