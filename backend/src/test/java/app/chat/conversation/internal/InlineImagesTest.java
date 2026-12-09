package app.chat.conversation.internal;

import static org.assertj.core.api.Assertions.assertThat;

import org.junit.jupiter.api.Test;

class InlineImagesTest {

    @Test
    void previewsShowOnlyTheWords() {
        // 图文穿插的消息：图片位置在推送、动态的预览里换成空格
        assertThat(MessageLookupRepository.preview("看这个￼还有这个￼")).isEqualTo("看这个 还有这个");
        assertThat(MessageLookupRepository.preview("￼")).isEmpty();
        assertThat(InlineImages.plain(null)).isEmpty();
    }
}
