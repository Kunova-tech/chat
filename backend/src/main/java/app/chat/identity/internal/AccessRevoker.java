package app.chat.identity.internal;

import app.chat.identity.UserEvents.AccessRevoked;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.stereotype.Component;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;

/**
 * 收回一个人的访问：退出他所有的登录会话（Sessions.signOutEverywhere），发布 UserEvents.AccessRevoked，
 * 实时推送收到后关掉他开着的 WebSocket。停用账号、重发临时密码、停用公司（平台后台）都用这里。
 * 在事务里调时，等事务提交以后才退出和发事件：事务回滚了就什么都不做，提交前也不会有人拿旧状态重新连上来。
 * 提交以后出的错（比如 Redis 连不上，删不了会话）只记异常类型，不往外抛：数据库已经改好了，
 * 管理员的操作要照样成功（重发的邮件照样发），事件也照样发，WebSocket 照样断开、推送订阅照样删。
 */
@Component
class AccessRevoker {

    private static final Logger log = LoggerFactory.getLogger(AccessRevoker.class);

    private final TempPasswords tempPasswords;
    private final Sessions sessions;
    private final ApplicationEventPublisher events;

    AccessRevoker(TempPasswords tempPasswords, Sessions sessions, ApplicationEventPublisher events) {
        this.tempPasswords = tempPasswords;
        this.sessions = sessions;
        this.events = events;
    }

    /**
     * 换一个新的临时密码（旧密码作废、必须改密码、72 小时过期，见 TempPasswords.issue），并收回访问：
     * 拿旧密码登录着的设备全部退出、WebSocket 断开。要在调用方的事务里调；邮件等事务提交以后再发。
     */
    TempPasswords.Issued reissueTempPassword(UUID userId) {
        var issued = tempPasswords.issue(userId);
        revoke(userId);
        return issued;
    }

    /** 收回访问。在事务里调的话等提交以后才做，不在事务里就马上做。 */
    void revoke(UUID userId) {
        if (TransactionSynchronizationManager.isSynchronizationActive()) {
            TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
                @Override
                public void afterCommit() {
                    revokeNow(userId);
                }
            });
        } else {
            revokeNow(userId);
        }
    }

    private void revokeNow(UUID userId) {
        try {
            sessions.signOutEverywhere(userId, null);
        } catch (RuntimeException e) {
            // 记下是谁（用户 id 不是消息内容，ADR-0011 允许），停用公司时一次收很多人，好知道哪几个没退出成功
            log.warn("Signing out revoked user {} failed: {}", userId, e.getClass().getName());
        } finally {
            try {
                events.publishEvent(new AccessRevoked(userId));
            } catch (RuntimeException e) {
                log.warn("AccessRevoked listener failed for user {}: {}", userId, e.getClass().getName());
            }
        }
    }
}
