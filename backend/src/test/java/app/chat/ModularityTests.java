package app.chat;

import org.junit.jupiter.api.Test;
import org.springframework.modulith.core.ApplicationModules;

/**
 * 守住模块边界：一个模块只能用其他模块公开的类。越界时这个测试失败，CI 不能合并。
 */
class ModularityTests {

    private final ApplicationModules modules = ApplicationModules.of(ChatApplication.class);

    @Test
    void modulesRespectTheirBoundaries() {
        modules.verify();
    }
}
