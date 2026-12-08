package app.chat.calendar.internal;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

/**
 * 每 30 秒找一次到点的提醒。测试里把 chat.calendar.reminders.enabled 设成 false，直接调 CalendarService.remindDue()。
 * （定时任务本身由别的模块的 @EnableScheduling 打开。）
 */
@Component
@ConditionalOnProperty(name = "chat.calendar.reminders.enabled", havingValue = "true", matchIfMissing = true)
class ReminderJob {

    private static final Logger log = LoggerFactory.getLogger(ReminderJob.class);

    private final CalendarService calendar;

    ReminderJob(CalendarService calendar) {
        this.calendar = calendar;
    }

    @Scheduled(initialDelayString = "PT15S", fixedDelayString = "PT30S")
    void run() {
        try {
            int sent = calendar.remindDue();
            if (sent > 0) {
                log.info("calendar.reminders sent={}", sent);
            }
        } catch (RuntimeException e) {
            log.error("Calendar reminder job failed", e);
        }
    }
}
