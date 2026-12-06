package app.chat;

import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;
import org.springframework.boot.security.autoconfigure.UserDetailsServiceAutoConfiguration;

/**
 * 应用入口。app.chat 下面每个直接子包是一个模块，模块边界由 ModularityTests 检查。
 * 不要 Spring 自带的内存用户：登录是自己写的（AccountService），那个用户用不上，还会把随机密码打进日志。
 */
@SpringBootApplication(exclude = UserDetailsServiceAutoConfiguration.class)
public class ChatApplication {

    public static void main(String[] args) {
        SpringApplication.run(ChatApplication.class, args);
    }
}
