package app.chat.conversation.internal;

import app.chat.conversation.ChannelEvents.ChatDeleted;
import app.chat.identity.UserEvents.CompanyDeleting;
import java.io.IOException;
import java.util.List;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.context.event.EventListener;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Component;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;

/**
 * 超级管理员永久删除一家公司时（ADR-0025），收拾会话模块里这家公司的东西。频道跟着团队走（团队模块删团队），
 * 这里管团队外的：私聊、小群（每个先发 ChatDeleted，群图标和里面的文件跟着删），还有他们做的贴纸文件。
 * 公司之间本来不能聊天，正常不会有别家公司的人在这些会话里；万一有（很早以前的测试数据），会话照样整个删掉。
 */
@Component
class CompanyConversationCleanup {

    private static final Logger log = LoggerFactory.getLogger(CompanyConversationCleanup.class);

    private final JdbcClient jdbc;
    private final ApplicationEventPublisher events;
    private final StickerStorage stickers;

    CompanyConversationCleanup(JdbcClient jdbc, ApplicationEventPublisher events, StickerStorage stickers) {
        this.jdbc = jdbc;
        this.events = events;
        this.stickers = stickers;
    }

    @EventListener
    void on(CompanyDeleting event) {
        var users = event.userIds().toArray(UUID[]::new);
        if (users.length == 0) {
            return;
        }
        // 团队外的会话：这些人建的、是群主的、或者在里面的私聊和小群（话题跟着上级会话级联删）
        List<UUID> chats = jdbc.sql("""
                SELECT c.id FROM conversations c
                WHERE c.team_id IS NULL AND c.parent_id IS NULL
                  AND (c.created_by = ANY(:users) OR c.owner_id = ANY(:users)
                       OR EXISTS (SELECT 1 FROM conversation_members m
                                  WHERE m.conversation_id = c.id AND m.user_id = ANY(:users)))
                """)
            .param("users", users)
            .query(UUID.class)
            .list();
        for (var id : chats) {
            events.publishEvent(new ChatDeleted(id));
        }
        if (!chats.isEmpty()) {
            jdbc.sql("DELETE FROM conversations WHERE id = ANY(:ids)").param("ids", chats.toArray(UUID[]::new)).update();
        }
        // 别处（正常没有）还留着他们发的消息：先把引用它们的回复断开，再删掉，账号才删得掉
        jdbc.sql("""
                UPDATE messages SET reply_to_id = NULL
                WHERE reply_to_id IN (SELECT id FROM messages WHERE sender_id = ANY(:users))
                  AND sender_id <> ALL(:users)
                """)
            .param("users", users)
            .update();
        jdbc.sql("DELETE FROM messages WHERE sender_id = ANY(:users)").param("users", users).update();

        // 收藏跟着账号级联删掉；公司贴纸包和贴纸编辑名单在这里删（它们挂在公司上）。图片文件事务提交后删
        List<String> keys = jdbc.sql("""
                SELECT s.file_key FROM stickers s JOIN sticker_packs p ON p.id = s.pack_id
                WHERE p.owner_id = ANY(:users) OR p.company_id = :company
                """)
            .param("users", users)
            .param("company", event.companyId())
            .query(String.class)
            .list();
        jdbc.sql("DELETE FROM sticker_packs WHERE company_id = :company").param("company", event.companyId()).update();
        jdbc.sql("DELETE FROM company_sticker_editors WHERE company_id = :company")
            .param("company", event.companyId()).update();
        afterCommit(() -> keys.forEach(this::deleteSticker));
    }

    private void deleteSticker(String key) {
        try {
            stickers.delete(key);
        } catch (IOException | RuntimeException e) {
            log.warn("sticker.delete_failed key={}", key);
        }
    }

    private static void afterCommit(Runnable work) {
        if (TransactionSynchronizationManager.isSynchronizationActive()) {
            TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
                @Override
                public void afterCommit() {
                    work.run();
                }
            });
        } else {
            work.run();
        }
    }
}
