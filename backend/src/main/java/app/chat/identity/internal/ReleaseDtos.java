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

    /**
     * 一篇更新：标题、列表小标题、正文、结束语，中文和英文各一份，空白存成 null。小标题、结束语没写时页面显示默认的那句。
     * 正文是编辑器写出来的 HTML，原样存；显示时前端只认几种标签（releases/richText.tsx），不会当网页执行。
     */
    record Content(
        @Size(max = 80) @Pattern(regexp = Dtos.NO_CONTROL_CHARS) String title,
        @Size(max = 80) @Pattern(regexp = Dtos.NO_CONTROL_CHARS) String section,
        @Size(max = 20_000) String body,
        @Size(max = 200) @Pattern(regexp = Dtos.NO_CONTROL_CHARS) String closing,
        @Size(max = 120) @Pattern(regexp = Dtos.NO_CONTROL_CHARS) String titleEn,
        @Size(max = 120) @Pattern(regexp = Dtos.NO_CONTROL_CHARS) String sectionEn,
        @Size(max = 20_000) String bodyEn,
        @Size(max = 300) @Pattern(regexp = Dtos.NO_CONTROL_CHARS) String closingEn) {

        Content {
            title = blankToNull(title);
            section = blankToNull(section);
            body = html(body);
            closing = blankToNull(closing);
            titleEn = blankToNull(titleEn);
            sectionEn = blankToNull(sectionEn);
            bodyEn = html(bodyEn);
            closingEn = blankToNull(closingEn);
        }

        private static String blankToNull(String value) {
            return value == null || value.isBlank() ? null : value.strip();
        }

        /** 只有标签、空格没有字的算没写；换行以外的控制字符去掉（数据库存不了 NUL）。 */
        private static String html(String value) {
            if (value == null) {
                return null;
            }
            var clean = value.replaceAll("[\\p{Cntrl}&&[^\\n\\t]]", "");
            return clean.replaceAll("<[^>]*>", "").replace("&nbsp;", " ").replace('\u00a0', ' ').isBlank() ? null : clean;
        }

        boolean empty() {
            return title == null && section == null && body == null && closing == null
                && titleEn == null && sectionEn == null && bodyEn == null && closingEn == null;
        }
    }

    /** 存草稿、改发布过的。草稿可以没写完。level：这一版的号加哪一段（发布过的不看）。 */
    record SaveRequest(@NotNull @Valid Content content, @NotNull @Pattern(regexp = "big|feature|fix") String level) {
    }

    /** version 是页面上显示的版本号：和服务器现在算出来的不一样（别人刚发过）就 409，不会发出没看过的号。 */
    record PublishRequest(@NotNull @Valid Content content, @NotNull @Pattern(regexp = "big|feature|fix") String level,
                          @NotNull String version) {
    }

    /** read：看的人读没读。publisher：谁发布的，只给写更新的页面，大家看的列表里是 null。 */
    record Release(UUID id, String version, Instant publishedAt, boolean read, String publisher, Content content) {
    }

    record Draft(Content content, String level, Instant updatedAt) {
    }

    /** 写更新的页面：草稿（没有是 null）和发布过的，新的在前。 */
    record Board(Draft draft, List<Release> published) {
    }
}
