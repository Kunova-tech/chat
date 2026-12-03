/**
 * 消息搜索（PostgreSQL pg_trgm）。
 *
 * <p>只读：直接查 messages、attachments、conversation_members 这几张表，从不写。权限写在 SQL 里——
 * 只搜自己是成员的会话（ADR-0010），撤回的消息不出现。第一版够用；以后换 Meilisearch 只改这个模块。
 */
@ApplicationModule(displayName = "搜索")
package app.chat.search;

import org.springframework.modulith.ApplicationModule;
