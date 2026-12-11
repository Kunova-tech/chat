package app.chat.conversation;

import java.util.UUID;

/**
 * 频道里的文件更新提醒（ADR-0029）：有人往频道文件库传了新文件或新版本，频道里留一条系统消息，点了直接打开。
 * 文件模块在传文件的事务里调用（频道关了提醒就不调）。不算未读、不推通知。
 */
public interface FileNotices {

    /**
     * 一次更新：added 是新传的文件（version 是 1），不然是传了新版本或恢复了旧版本。note 是这一版写的说明（可以为空）
     */
    record FileUpdate(UUID itemId, String name, String mimeType, int version, String note, boolean added) {
    }

    /**
     * 在频道里留一条提醒，发送人是传文件的人。同一个人一小时内又给同一个文件传了新版本，改原来那条（记改了几次）；
     * 同一个人接着传了好几个新文件（中间没有别的消息，10 分钟内），也合成一条（记一共几个）。频道里没人了什么都不做
     */
    void post(UUID channelId, UUID actorId, FileUpdate update);
}
