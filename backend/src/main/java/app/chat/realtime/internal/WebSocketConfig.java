package app.chat.realtime.internal;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.Configuration;
import org.springframework.core.task.SyncTaskExecutor;
import org.springframework.messaging.Message;
import org.springframework.messaging.MessageChannel;
import org.springframework.messaging.MessageDeliveryException;
import org.springframework.messaging.simp.config.ChannelRegistration;
import org.springframework.messaging.simp.config.MessageBrokerRegistry;
import org.springframework.messaging.simp.stomp.StompCommand;
import org.springframework.messaging.simp.stomp.StompHeaderAccessor;
import org.springframework.messaging.support.ChannelInterceptor;
import org.springframework.messaging.support.MessageHeaderAccessor;
import org.springframework.scheduling.concurrent.ThreadPoolTaskScheduler;
import org.springframework.web.socket.config.annotation.EnableWebSocketMessageBroker;
import org.springframework.web.socket.config.annotation.StompEndpointRegistry;
import org.springframework.web.socket.config.annotation.WebSocketMessageBrokerConfigurer;
import org.springframework.web.socket.config.annotation.WebSocketTransportRegistration;

/**
 * STOMP over WebSocket，只用来推送（ADR-0003、ADR-0007）。
 * - 握手走 HTTP，所以要先登录（Spring Security 用 Cookie 认证），身份就是用户 ID。
 * - 只接受同源的 Origin；需要额外放行的来源写在 chat.ws.allowed-origins。
 * - 客户端只能订阅自己的 /user/queue/events；唯一能 SEND 的是 /app/presence（报这个连接有没有人在用，见 PresenceReports）。
 * - 账号停用时 SocketKicker 马上关掉这个人的连接。
 */
@Configuration
@EnableWebSocketMessageBroker
class WebSocketConfig implements WebSocketMessageBrokerConfigurer {

    static final String EVENTS = "/user/queue/events";
    static final String PRESENCE_REPORT = "/app/presence";

    private final String[] allowedOrigins;
    private final SocketKicker kicker;

    WebSocketConfig(@Value("${chat.ws.allowed-origins:}") String[] allowedOrigins, SocketKicker kicker) {
        this.allowedOrigins = allowedOrigins;
        this.kicker = kicker;
    }

    @Override
    public void registerStompEndpoints(StompEndpointRegistry registry) {
        registry.addEndpoint("/ws").setAllowedOriginPatterns(allowedOrigins);
        // 不要开 setPreserveReceiveOrder(true)：开了以后 Spring（7.1.0）给同一个人的多个连接推送时，
        // 只有第一个连接收得到，其余的报「Expected mutable SimpMessageHeaderAccessor」丢掉（手机和电脑同时登录就会漏消息）。
        // 收帧的顺序改由 configureClientInboundChannel 里的同步执行保证。
    }

    /** 记住每个人打开的连接，访问被收回时能找到并关掉。 */
    @Override
    public void configureWebSocketTransport(WebSocketTransportRegistration registration) {
        registration.addDecoratorFactory(kicker);
    }

    @Override
    public void configureMessageBroker(MessageBrokerRegistry registry) {
        var heartbeat = new ThreadPoolTaskScheduler();
        heartbeat.setPoolSize(1);
        heartbeat.setThreadNamePrefix("ws-heartbeat-");
        heartbeat.initialize();
        registry.enableSimpleBroker("/queue")
            .setHeartbeatValue(new long[] {10_000, 10_000})
            .setTaskScheduler(heartbeat);
        registry.setUserDestinationPrefix("/user");
        registry.setApplicationDestinationPrefixes("/app");
        // 同一个连接上的推送按发出的顺序送达（新回复先于它的原消息更新）
        registry.setPreservePublishOrder(true);
    }

    @Override
    public void configureClientInboundChannel(ChannelRegistration registration) {
        // 客户端发来的帧就在收帧的线程上处理，不丢进线程池：同一个连接的帧按收到的顺序处理，
        // 快速连报「离开」「回来」时后一条不会被前一条盖掉。能发的只有连接、订阅、报状态，都很快，不会卡住收帧。
        registration.executor(new SyncTaskExecutor());
        registration.interceptors(new InboundGuard());
    }

    /** 客户端发来的帧只放行连接、断开、订阅自己的事件队列，以及往 /app/presence 报状态。 */
    static class InboundGuard implements ChannelInterceptor {

        @Override
        public Message<?> preSend(Message<?> message, MessageChannel channel) {
            var accessor = MessageHeaderAccessor.getAccessor(message, StompHeaderAccessor.class);
            if (accessor == null || accessor.getCommand() == null) {
                return message; // 心跳
            }
            StompCommand command = accessor.getCommand();
            switch (command) {
                case CONNECT, STOMP -> {
                    if (accessor.getUser() == null) {
                        throw new MessageDeliveryException("Sign in first");
                    }
                }
                case SUBSCRIBE -> {
                    if (!EVENTS.equals(accessor.getDestination())) {
                        throw new MessageDeliveryException("Only " + EVENTS + " can be subscribed");
                    }
                }
                case SEND -> {
                    if (!PRESENCE_REPORT.equals(accessor.getDestination())) {
                        throw new MessageDeliveryException("Writes go over HTTP");
                    }
                }
                case DISCONNECT, UNSUBSCRIBE -> {
                }
                default -> throw new MessageDeliveryException("Writes go over HTTP");
            }
            return message;
        }
    }
}
