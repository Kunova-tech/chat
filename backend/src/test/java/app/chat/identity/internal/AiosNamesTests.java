package app.chat.identity.internal;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import app.chat.identity.internal.AiosClient.Department;
import app.chat.identity.internal.AiosProblem.AiosUnavailable;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.Set;
import org.junit.jupiter.api.Test;

/** AIOS 的部门在 chat 里叫什么，和读名单（ADR-0042） */
class AiosNamesTests {

    @Test
    void repeatedNamesGetTheirParentThenANumber() {
        var names = AiosNames.assign(List.of(
            new Department("a", null, "IT"), new Department("b", null, "HR"),
            new Department("c", "a", "Support"), new Department("d", "b", "support"),
            new Department("e", "a", "Support "), new Department("f", "a", "Network")), id -> Set.of());

        assertThat(names).containsEntry("a", "IT").containsEntry("f", "Network")
            .containsEntry("c", "Support (IT)").containsEntry("d", "support (HR)").containsEntry("e", "Support (AIOS)");
        assertThat(AiosNames.assign(List.of(new Department("x", null, "Ops")), id -> Set.of("ops", "ops (aios)")))
            .containsEntry("x", "Ops 2");
    }

    @Test
    void namesFitTheLimitAndLoseOddCharacters() {
        assertThat(AiosNames.clean("  Front\n of\u202E  House ")).isEqualTo("Front of House");
        assertThat(AiosNames.clean("\u0000")).isEqualTo("?");
        assertThat(AiosNames.clean("d".repeat(200))).hasSize(64);
        // 第 64 格正好是一个表情的前一半：整个表情不要
        assertThat(AiosNames.clean("d".repeat(63) + "🎨")).isEqualTo("d".repeat(63));

        var twins = List.of(new Department("p", null, "P".repeat(100)), new Department("a", "p", "S".repeat(100)),
            new Department("b", "p", "S".repeat(100)), new Department("c", null, "S".repeat(100)));
        var names = AiosNames.assign(twins, id -> Set.of());
        assertThat(names.values()).doesNotHaveDuplicates().allMatch(n -> n.length() <= 64);
    }

    @Test
    void anythingButAWholeListIsRefused() {
        assertThat(parse("""
            {"entities":[{"id":"g","type":"group","name":"G","departments":[{"id":"d","parentId":null,"name":"IT","more":1}]}]}
            """)).singleElement().satisfies(e -> assertThat(e.departments()).containsExactly(new Department("d", null, "IT")));
        for (var bad : List.of("", "<html>", "[]", "{}", "{\"entities\":[{\"id\":\"g\",\"type\":\"group\",\"name\":\"G\"}]}",
            "{\"entities\":[{\"id\":\"g\",\"type\":\"group\",\"name\":\"G\",\"departments\":[{\"id\":\"d\"}]}]}")) {
            assertThatThrownBy(() -> parse(bad)).as(bad).isInstanceOfSatisfying(AiosUnavailable.class,
                e -> assertThat(e.problem()).isEqualTo(AiosProblem.bad_answer));
        }
    }

    @Test
    void theKeyOnlyGoesOverHttpsOrToThisComputer() {
        assertThat(new AiosProperties("https://aios.example/", "k").configured()).isTrue();
        assertThat(new AiosProperties("https://aios.example/", "k").organizationPage())
            .isEqualTo("https://aios.example/system/core/organization");
        assertThat(new AiosProperties("http://localhost:18090", "k").configured()).isTrue();
        assertThat(new AiosProperties("http://aios.example", "k").configured()).isFalse();
        assertThat(new AiosProperties("https://aios.example", " ").configured()).isFalse();
        assertThat(new AiosProperties(null, null).configured()).isFalse();
        assertThat(new AiosProperties("https://aios.example", "secret-key").toString()).doesNotContain("secret-key");
    }

    private static List<AiosClient.Entity> parse(String json) {
        return AiosClient.parse(json.getBytes(StandardCharsets.UTF_8));
    }
}
