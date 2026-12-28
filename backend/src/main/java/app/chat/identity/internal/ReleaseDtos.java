package app.chat.identity.internal;

import jakarta.validation.Valid;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;
import java.time.Instant;
import java.util.List;
import java.util.UUID;

/** 更新内容接口的请求和响应，字段和 docs/api/openapi.yaml 一致。 */
final class ReleaseDtos {

    private ReleaseDtos() {
    }

    /** 一条：tag 是 new（新增）/ better（优化）/ fixed（修复）；说明、英文可以不写（空白存成 null）。 */
    record Item(
        @NotNull @Pattern(regexp = "new|better|fixed") String tag,
        @Size(max = 80) @Pattern(regexp = Dtos.NO_CONTROL_CHARS) String title,
        @Size(max = 200) @Pattern(regexp = Dtos.NO_CONTROL_CHARS) String detail,
        @Size(max = 120) @Pattern(regexp = Dtos.NO_CONTROL_CHARS) String titleEn,
        @Size(max = 300) @Pattern(regexp = Dtos.NO_CONTROL_CHARS) String detailEn) {

        Item {
            title = blankToNull(title);
            detail = blankToNull(detail);
            titleEn = blankToNull(titleEn);
            detailEn = blankToNull(detailEn);
        }

        private static String blankToNull(String value) {
            return value == null || value.isBlank() ? null : value.strip();
        }

        boolean empty() {
            return title == null && detail == null && titleEn == null && detailEn == null;
        }
    }

    /** 存草稿、改发布过的。草稿里标题可以还没写。big：这次是大改版（发布过的不看）。 */
    record SaveRequest(@NotNull @Size(max = 20) List<@NotNull @Valid Item> items, boolean big) {
    }

    /** version 是页面上显示的版本号：和服务器现在算出来的不一样（别人刚发过）就 409，不会发出没看过的号。 */
    record PublishRequest(@NotNull @Size(max = 20) List<@NotNull @Valid Item> items, boolean big,
                          @NotNull String version) {
    }

    record Release(UUID id, String version, Instant publishedAt, List<Item> items) {
    }

    record Draft(List<Item> items, boolean big, Instant updatedAt) {
    }

    /** 写更新的页面：草稿（没有是 null）和发布过的，新的在前。 */
    record Board(Draft draft, List<Release> published) {
    }
}
