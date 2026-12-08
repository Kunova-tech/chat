package app.chat.activity.internal;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

/**
 * 每天清一次：删掉 30 天前的动态，每人只留最新 500 条。测试里直接调 ActivityService.cleanup()。
 * （定时任务本身由别的模块的 @EnableScheduling 打开。）
 */
@Component
@ConditionalOnProperty(name = "chat.activity.cleanup.enabled", havingValue = "true", matchIfMissing = true)
class ActivityCleanupJob {

    private static final Logger log = LoggerFactory.getLogger(ActivityCleanupJob.class);

    private final ActivityService activity;

    ActivityCleanupJob(ActivityService activity) {
        this.activity = activity;
    }

    @Scheduled(cron = "0 15 4 * * *")
    void run() {
        try {
            int removed = activity.cleanup();
            if (removed > 0) {
                log.info("activity.cleanup removed={}", removed);
            }
        } catch (RuntimeException e) {
            log.error("Activity cleanup job failed", e);
        }
    }
}
