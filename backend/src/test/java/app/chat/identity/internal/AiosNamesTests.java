package app.chat.identity.internal;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import app.chat.identity.internal.AiosClient.Department;
import app.chat.identity.internal.AiosProblem.AiosUnavailable;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.Set;
import org.assertj.core.api.ThrowableAssert.ThrowingCallable;
import org.junit.jupiter.api.Test;

/** AIOS 的部门在 chat 里叫什么，和读名单（ADR-0042） */
class AiosNamesTests {

    @Test
    void repeatedNamesGetTheirParentThenANumber() {
        var names = AiosNames.assign(List.of(
            new Department("a", null, "IT", null), new Department("b", null, "HR", null),
            new Department("c", "a", "Support", null), new Department("d", "b", "support", null),
            new Department("e", "a", "Support ", null), new Department("f", "a", "Network", null)), id -> Set.of());

        assertThat(names).containsEntry("a", "IT").containsEntry("f", "Network")
            .containsEntry("c", "Support (IT)").containsEntry("d", "support (HR)").containsEntry("e", "Support (AIOS)");
        assertThat(AiosNames.assign(List.of(new Department("x", null, "Ops", null)), id -> Set.of("ops", "ops (aios)")))
            .containsEntry("x", "Ops 2");
    }

    @Test
    void namesFitTheLimitAndLoseOddCharacters() {
        assertThat(AiosNames.clean("  Front\n of\u202E  House ")).isEqualTo("Front of House");
        assertThat(AiosNames.clean("\u0000")).isEqualTo("?");
        assertThat(AiosNames.clean("d".repeat(200))).hasSize(64);
        // 第 64 格正好是一个表情的前一半：整个表情不要
        assertThat(AiosNames.clean("d".repeat(63) + "🎨")).isEqualTo("d".repeat(63));

        var twins = List.of(new Department("p", null, "P".repeat(100), null), new Department("a", "p", "S".repeat(100), null),
            new Department("b", "p", "S".repeat(100), null), new Department("c", null, "S".repeat(100), null));
        var names = AiosNames.assign(twins, id -> Set.of());
        assertThat(names.values()).doesNotHaveDuplicates().allMatch(n -> n.length() <= 64);
    }

    @Test
    void anythingButAWholeListIsRefused() {
        var owner = "\"merchant\":{\"id\":\"m\",\"name\":\"M\",\"status\":\"active\",\"work\":true}";
        var entity = parse("{\"entity\":{\"id\":\"g\",\"type\":\"group\",\"name\":\"G\"," + owner + """
            ,"departments":[{"id":"d","parentId":null,"name":"IT","company":null,"more":1},{"id":"k","name":"Kitchen","company":"Lake"}]}}
            """);
        assertThat(entity.departments()).containsExactly(new Department("d", null, "IT", null), new Department("k", null, "Kitchen", "Lake"));
        assertThat(entity.merchant().work()).isTrue();
        for (var bad : List.of("", "<html>", "[]", "{}", "{\"entity\":{\"id\":\"g\",\"type\":\"group\",\"name\":\"G\"," + owner + "}}",
            "{\"entity\":{\"id\":\"g\",\"type\":\"group\",\"name\":\"G\",\"departments\":[]}}",
            "{\"entity\":{\"id\":\"g\",\"type\":\"group\",\"name\":\"G\"," + owner + ",\"departments\":[{\"id\":\"d\"}]}}")) {
            refused(() -> parse(bad), AiosProblem.bad_answer, bad);
        }
        refused(() -> parse("{\"entity\":null}"), AiosProblem.entity_missing, "没有这个编号");
        for (var bad : List.of("{}", "{\"merchants\":[{\"id\":\"m\",\"name\":\"M\",\"status\":\"active\"}]}")) {
            refused(() -> AiosClient.parseMerchants(bad.getBytes(StandardCharsets.UTF_8)), AiosProblem.bad_answer, bad);
        }
    }

    private static void refused(ThrowingCallable call, AiosProblem problem, String why) {
        assertThatThrownBy(call).as(why).isInstanceOfSatisfying(AiosUnavailable.class, e -> assertThat(e.problem()).isEqualTo(problem));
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

    private static AiosClient.Entity parse(String json) {
        return AiosClient.parseEntity(json.getBytes(StandardCharsets.UTF_8));
    }
}
