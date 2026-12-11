package app.chat.file;

import java.util.Collection;
import java.util.Map;
import java.util.UUID;

/** 别的模块（动态）按 id 现查网盘里一项的名字。 */
public interface DriveLookup {

    /** 这些 id 里 viewer 现在还能打开的（没删、没进回收站、还分享给他）：id → 名字和是不是文件夹 */
    Map<UUID, Item> visible(UUID viewer, Collection<UUID> itemIds);

    record Item(UUID id, String name, boolean folder) {
    }
}
