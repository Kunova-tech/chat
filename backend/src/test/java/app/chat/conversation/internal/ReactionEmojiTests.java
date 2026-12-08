package app.chat.conversation.internal;

import static org.assertj.core.api.Assertions.assertThat;

import org.junit.jupiter.api.Test;

class ReactionEmojiTests {

    @Test
    void acceptsSingleEmojiOfEveryShape() {
        assertThat(ReactionEmoji.isValid("👍")).isTrue();
        assertThat(ReactionEmoji.isValid("❤️")).isTrue();
        // 没有变体选择符的老写法也算
        assertThat(ReactionEmoji.isValid("❤")).isTrue();
        assertThat(ReactionEmoji.isValid("🥲")).isTrue();
        assertThat(ReactionEmoji.isValid("👍🏽")).isTrue();
        assertThat(ReactionEmoji.isValid("👩‍💻")).isTrue();
        assertThat(ReactionEmoji.isValid("👨‍👩‍👧‍👦")).isTrue();
        assertThat(ReactionEmoji.isValid("🇨🇳")).isTrue();
        assertThat(ReactionEmoji.isValid("🏴󠁧󠁢󠁥󠁮󠁧󠁿")).isTrue();
        assertThat(ReactionEmoji.isValid("#️⃣")).isTrue();
        assertThat(ReactionEmoji.isValid("🏳️‍🌈")).isTrue();
    }

    @Test
    void rejectsTextAndMoreThanOneEmoji() {
        assertThat(ReactionEmoji.isValid(null)).isFalse();
        assertThat(ReactionEmoji.isValid("")).isFalse();
        assertThat(ReactionEmoji.isValid("a")).isFalse();
        assertThat(ReactionEmoji.isValid("1")).isFalse();
        assertThat(ReactionEmoji.isValid("#")).isFalse();
        assertThat(ReactionEmoji.isValid("好")).isFalse();
        assertThat(ReactionEmoji.isValid("<b>")).isFalse();
        assertThat(ReactionEmoji.isValid("👍👍")).isFalse();
        assertThat(ReactionEmoji.isValid("👍 ")).isFalse();
        assertThat(ReactionEmoji.isValid("‍")).isFalse();
        assertThat(ReactionEmoji.isValid("🏽")).isFalse();
    }
}
