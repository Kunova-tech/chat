package app.chat.identity.internal;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

/**
 * 每分钟去 AIOS 拿一次部门名单（ADR-0042）。没有公司跟着 AIOS 时什么都不做。
 * 测试里把 chat.aios.sync.enabled 设成 false，直接调 AiosLinks.syncAll()。
 * （定时任务本身由别的模块的 @EnableScheduling 打开。）
 */
@Component
@ConditionalOnProperty(name = "chat.aios.sync.enabled", havingValue = "true", matchIfMissing = true)
class AiosSyncJob {

    private static final Logger log = LoggerFactory.getLogger(AiosSyncJob.class);

    private final AiosLinks links;

    AiosSyncJob(AiosLinks links) {
        this.links = links;
    }

    @Scheduled(initialDelayString = "PT20S", fixedDelayString = "PT60S")
    void run() {
        try {
            links.syncAll();
        } catch (RuntimeException e) {
            log.error("AIOS department sync failed", e);
        }
    }
}
