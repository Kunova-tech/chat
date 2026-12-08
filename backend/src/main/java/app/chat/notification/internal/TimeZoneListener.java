package app.chat.notification.internal;

import app.chat.calendar.CalendarEvents.TimeZoneChanged;
import org.springframework.stereotype.Component;
import org.springframework.transaction.event.TransactionalEventListener;

/** 浏览器报告的时区变了：免打扰改按新时区算（只改已经保存过的设置，没保存过的用默认时区，下次保存时带上浏览器时区）。 */
@Component
class TimeZoneListener {

    private final NotificationRepository repository;

    TimeZoneListener(NotificationRepository repository) {
        this.repository = repository;
    }

    @TransactionalEventListener
    void timeZoneChanged(TimeZoneChanged event) {
        repository.updateTimeZone(event.userId(), event.timeZone());
    }
}
