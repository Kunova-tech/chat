package app.chat.call.internal;

import java.time.Clock;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.scheduling.annotation.EnableScheduling;

/** 通话模块用的时钟（测试里换成能拨快的）和后台清理的定时任务。 */
@Configuration
@EnableScheduling
class CallConfig {

    @Bean
    Clock clock() {
        return Clock.systemUTC();
    }
}
