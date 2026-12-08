package app.chat.conversation.internal;

import java.text.BreakIterator;
import java.util.Locale;

/**
 * 表情回应可以用任意一个 emoji（前端的面板和 Teams 一样有全套）。这里只认「一个 emoji」：
 * 只占一个字（含国旗、键帽、肤色、ZWJ 组合），每个码点都是 emoji 或 emoji 的组成部分，
 * 而且确实是图形表情（单独的数字、# 号这种普通字符不算）。最长 16 个 UTF-16 字符，和数据库的列一样。
 */
final class ReactionEmoji {

    static final int MAX_LENGTH = 16;

    private ReactionEmoji() {
    }

    static boolean isValid(String s) {
        if (s == null || s.isEmpty() || s.length() > MAX_LENGTH) {
            return false;
        }
        var graphemes = BreakIterator.getCharacterInstance(Locale.ROOT);
        graphemes.setText(s);
        if (graphemes.next() != s.length()) {
            return false;
        }
        boolean pictographic = false;
        for (int cp : s.codePoints().toArray()) {
            if (cp == 0xFE0F || cp == 0x20E3) {
                // 变体选择符（要求按表情显示）、键帽外框：有它们就是表情
                pictographic = true;
            } else if (cp == 0x200D || (cp >= 0xE0020 && cp <= 0xE007F) || Character.isEmojiModifier(cp)) {
                // 零宽连接符、英格兰这类旗子的标签字符、肤色
                continue;
            } else if (cp >= 0x1F1E6 && cp <= 0x1F1FF) {
                // 两个地区字母组成国旗
                pictographic = true;
            } else if (Character.isEmoji(cp)) {
                pictographic |= Character.isEmojiPresentation(cp) || Character.isExtendedPictographic(cp);
            } else {
                return false;
            }
        }
        return pictographic;
    }
}
