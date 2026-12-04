package app.chat.notification.internal;

import app.chat.identity.UserEvents.AccessRevoked;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.context.event.EventListener;
import org.springframework.stereotype.Component;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.TransactionDefinition;
import org.springframework.transaction.support.TransactionTemplate;

/**
 * 访问被收回的人（账号停用、重发临时密码、公司停用）：删掉他所有设备的浏览器推送订阅，
 * 不然没登录也照样收到私聊和 @ 的推送（推送里有消息开头一段）。重新登录后页面会再订阅。
 */
@Component
class RevokedSubscriptions {

    private static final Logger log = LoggerFactory.getLogger(RevokedSubscriptions.class);

    private final NotificationRepository repository;
    /**
     * AccessRevoked 是在管理员操作的事务提交以后（afterCommit）发的，那时原来事务的连接还挂在线程上，
     * 直接删会跑进一个已经提交了的事务里。所以单独开一个新事务（REQUIRES_NEW）删，删完马上提交。
     */
    private final TransactionTemplate ownTx;

    RevokedSubscriptions(NotificationRepository repository, PlatformTransactionManager transactions) {
        this.repository = repository;
        this.ownTx = new TransactionTemplate(transactions);
        this.ownTx.setPropagationBehavior(TransactionDefinition.PROPAGATION_REQUIRES_NEW);
    }

    /** 删不掉（数据库出错）也不往外抛，免得挡住别的监听者（比如断开 WebSocket）；推送时还会再按账号状态过滤一次。 */
    @EventListener
    void on(AccessRevoked event) {
        try {
            ownTx.executeWithoutResult(status -> repository.deleteAllFor(event.userId()));
        } catch (RuntimeException e) {
            log.warn("Deleting push subscriptions of revoked user {} failed: {}", event.userId(),
                e.getClass().getName());
        }
    }
}
