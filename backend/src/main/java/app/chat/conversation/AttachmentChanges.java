package app.chat.conversation;

import java.util.UUID;
import java.util.function.BooleanSupplier;

/**
 * 消息上的附件换了一版（ADR-0039）：文件模块存新版本时调用，会话模块让这条消息占一个新号、推给大家，
 * 断线的设备补拉时也能拿到。不算编辑消息、不算未读、不推通知。
 */
public interface AttachmentChanges {

    /**
     * 先锁住会话再做 work（和撤回消息的顺序一样，不会互相等），同一个事务。work 返回 true 才推。
     * 消息没了、撤回了就不做，返回 false。
     */
    boolean change(UUID messageId, BooleanSupplier work);
}
