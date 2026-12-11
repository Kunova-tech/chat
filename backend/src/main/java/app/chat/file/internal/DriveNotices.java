package app.chat.file.internal;

import app.chat.conversation.FileNotices;
import app.chat.file.internal.DriveRepository.ItemRow;
import java.util.UUID;
import org.springframework.stereotype.Component;

/**
 * 频道文件库有新文件、新版本时在频道里说一声（ADR-0029）。频道在「文件更新提醒」里关掉了就不说。
 * 在传文件的事务里调用，提醒和文件一起提交或回滚。
 */
@Component
class DriveNotices {

    private final DriveVersionRepository settings;
    private final FileNotices notices;

    DriveNotices(DriveVersionRepository settings, FileNotices notices) {
        this.settings = settings;
        this.notices = notices;
    }

    /** 频道文件库里新传了一个文件 */
    void added(ItemRow row, UUID actorId) {
        if (row.channelId() != null && !row.folder() && settings.noticesOn(row.channelId())) {
            notices.post(row.channelId(), actorId,
                new FileNotices.FileUpdate(row.id(), row.name(), row.mimeType(), 1, null, true));
        }
    }

    /** 频道文件库里的 row 换上了新的一版（传了新版本，或者恢复了旧版本） */
    void newVersion(ItemRow row, String mimeType, int version, String note, UUID actorId) {
        if (row.channelId() != null && settings.noticesOn(row.channelId())) {
            notices.post(row.channelId(), actorId,
                new FileNotices.FileUpdate(row.id(), row.name(), mimeType, version, note, false));
        }
    }
}
