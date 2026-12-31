package app.chat.work.internal;

import app.chat.shared.web.ApiException;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

/**
 * 每 10 秒问 AIOS 有什么变化，每 5 分钟对一次有哪些人。没填密钥时什么都不做。AIOS 连不上时接着用上一次的，恢复后自己接上。
 * 测试里把 chat.work.sync.enabled 设成 false，直接调 WorkService。（定时任务本身由别的模块的 @EnableScheduling 打开。）
 */
@Component
@ConditionalOnProperty(name = "chat.work.sync.enabled", havingValue = "true", matchIfMissing = true)
class WorkSyncJob {

    private static final Logger log = LoggerFactory.getLogger(WorkSyncJob.class);
    private static final int PEOPLE_EVERY = 30;

    private final WorkService work;
    private int turn;
    private boolean down;

    WorkSyncJob(WorkService work) {
        this.work = work;
    }

    @Scheduled(initialDelayString = "PT10S", fixedDelayString = "PT10S")
    void run() {
        if (!work.configured()) {
            return;
        }
        try {
            if (turn == 0) {
                work.syncPeople();
            }
            turn = (turn + 1) % PEOPLE_EVERY;
            int told = work.syncChanges();
            if (told > 0) {
                log.info("work.notices sent={}", told);
            }
            if (down) {
                log.info("work.aios_back");
                down = false;
            }
        } catch (ApiException e) {
            // 连不上：只在刚开始的时候记一次
            if (!down) {
                log.warn("work.aios_unavailable");
                down = true;
            }
        } catch (RuntimeException e) {
            log.error("Work sync failed", e);
        }
    }
}
