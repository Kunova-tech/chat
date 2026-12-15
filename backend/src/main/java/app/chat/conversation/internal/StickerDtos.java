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

    /** 一张贴纸。url 是图片地址（PNG 或 GIF，内容不变，可以一直缓存）；emoji 是配的表情，可以没有。 */
    record Sticker(UUID id, UUID packId, String url, String emoji, int width, int height) {

        static Sticker of(StickerRepository.StickerRow row) {
            return new Sticker(row.id(), row.packId(), StickerStorage.url(row.fileKey()), row.emoji(), row.width(),
                row.height());
        }
    }

    /**
     * 公司贴纸包。published 为 false 是草稿（只有编辑和管理员拿得到）；hidden 是我在自己的面板里隐藏了它。
     * everyone：全公司都能用；false 时只有 audience 里选的人、部门、团队（audience 只给编辑和管理员，别人是 null）。
     * 图标就是第一张贴纸。
     */
    record CompanyPack(UUID id, String name, boolean published, boolean hidden, boolean everyone, AudienceView audience,
                       List<Sticker> stickers) {
    }

    /** 选给的人、部门、团队 */
    record AudienceView(List<UUID> userIds, List<UUID> departmentIds, List<UUID> teamIds) {
    }

    /** 编辑选「谁能用」时的名单：公司里在职的人、有人的部门、所有团队 */
    record AudienceOptions(List<Person> people, List<DepartmentOption> departments, List<TeamOption> teams) {
    }

    record Person(UUID id, String displayName, String avatarUrl, UUID departmentId) {
    }

    record DepartmentOption(UUID id, String nameZh, String nameEn) {
    }

    record TeamOption(UUID id, String name) {
    }

    /**
     * 我的贴纸：favorites 是我的收藏（新加的在前），company 是公司贴纸包（按编辑排的顺序，隐藏了的也在，带 hidden）。
     * canEdit：我能管公司贴纸（贴纸编辑或公司管理员）。
     */
    record StickersResponse(List<Sticker> favorites, List<CompanyPack> company, boolean canEdit) {
    }

    /** 名字去掉首尾空格后 1–64 个字 */
    record PackNameRequest(@NotBlank @Size(max = 64) String name) {
    }

    /**
     * 改公司包：name 改名，published 发布或改回草稿；everyone 全公司或只给选的人，选 everyone = false 时 audience 是选给谁。
     * 不给的不改
     */
    record CompanyPackPatch(@Size(max = 64) String name, Boolean published, Boolean everyone, AudienceView audience) {
    }

    /** 新顺序：全部 id，从前到后 */
    record OrderRequest(@NotNull @Size(max = 500) List<@NotNull UUID> ids) {
    }

    /** 选中的贴纸（批量删除） */
    record IdsRequest(@NotNull @Size(min = 1, max = 500) List<@NotNull UUID> ids) {
    }

    /** 我在面板里隐藏（true）或重新显示（false）这个公司包 */
    record HiddenRequest(boolean hidden) {
    }

    /** 公司的贴纸编辑（管理员看） */
    record EditorsResponse(List<UUID> userIds) {
    }

    /**
     * stickers.changed 事件：这个包变了（改名、发布、加删贴纸、排序、删包），或者公司包的顺序、我的编辑权限变了
     * （packId 为 null），重新拉一次
     */
    record StickersChanged(UUID packId) {
    }
}
