package app.chat.identity.internal;

import static org.assertj.core.api.Assertions.assertThat;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;

/** 按真名建议用户名的规则（不连数据库）。 */
class UsernameSuggesterTests {

    /** 第二列是建议的用户名，空表示不给建议。 */
    @ParameterizedTest(name = "[{0}] -> [{1}]")
    @CsvSource(quoteCharacter = '"', textBlock = """
        "HONG MING SOON",   "hms"
        "Ali",              "ali"
        "Lee Wei-Jie",      "lwj"
        "O'Brien Sean",     "obs"
        "  hong   ming  ",  "hm"
        "陈晨",              ""
        "陈 Ming",           "ming"
        "A",                ""
        "José Ramos",       "jr"
        """)
    void base(String realName, String expected) {
        if (expected.isEmpty()) {
            assertThat(UsernameSuggester.base(realName)).isEmpty();
        } else {
            assertThat(UsernameSuggester.base(realName)).contains(expected);
        }
    }

    @Test
    void longNamesAreCutToTwentyLetters() {
        assertThat(UsernameSuggester.base("Wolfeschlegelsteinhausenbergerdorff")).contains("wolfeschlegelsteinha");
        assertThat(UsernameSuggester.base("a b c d e f g h i j k l m n o p q r s t u v")).contains("abcdefghijklmnopqrst");
    }

    @Test
    void valid() {
        assertThat(UsernameSuggester.valid("hms2")).isTrue();
        assertThat(UsernameSuggester.valid("h")).isFalse();
        assertThat(UsernameSuggester.valid("HMS")).isFalse();
        assertThat(UsernameSuggester.valid("h-s")).isFalse();
        assertThat(UsernameSuggester.valid("abcdefghijklmnopqrstu")).isFalse();
        assertThat(UsernameSuggester.valid(null)).isFalse();
    }
}
