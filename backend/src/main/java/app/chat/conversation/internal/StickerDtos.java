package app.chat.conversation.internal;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;
import java.util.List;
import java.util.UUID;

/** 贴纸接口的请求和响应，字段和 docs/api/openapi.yaml 一致。 */
final class StickerDtos {

    private StickerDtos() {
    }

    /** 一张贴纸。url 是图片地址（PNG，内容不变，可以一直缓存）；emoji 是配的表情，可以没有。 */
    record Sticker(UUID id, UUID packId, String url, String emoji, int width, int height) {

        static Sticker of(StickerRepository.StickerRow row) {
            return new Sticker(row.id(), row.packId(), StickerStorage.url(row.fileKey()), row.emoji(), row.width(),
                row.height());
        }
    }

    /** 贴纸包。added：在不在我的贴纸面板里；mine：是不是我建的（只有我能改）。图标就是第一张贴纸。 */
    record Pack(UUID id, String name, UUID ownerId, boolean mine, boolean added, List<Sticker> stickers) {
    }

    record PacksResponse(List<Pack> packs) {
    }

    /** 名字去掉首尾空格后 1–64 个字 */
    record PackNameRequest(@NotBlank @Size(max = 64) String name) {
    }

    /** 新顺序：全部 id，从前到后 */
    record OrderRequest(@NotNull @Size(max = 200) List<@NotNull UUID> ids) {
    }

    /** 收藏到哪个包：packId 是我自己的包；不给 packId 就用 packName 新建一个 */
    record SaveRequest(UUID packId, @Size(max = 64) String packName) {
    }

    /** 空或只有空格就是去掉 emoji */
    record EmojiRequest(@Size(max = 16) String emoji) {
    }

    /** stickers.changed 事件：这个包变了（改名、加删贴纸、排序、删包），或者我的面板变了（packId 为 null），重新拉一次 */
    record StickersChanged(UUID packId) {
    }
}
