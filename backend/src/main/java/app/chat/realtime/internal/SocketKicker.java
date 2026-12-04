package app.chat.realtime.internal;

import app.chat.identity.UserEvents.AccessRevoked;
import java.io.IOException;
import java.security.Principal;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.context.event.EventListener;
import org.springframework.stereotype.Component;
import org.springframework.web.socket.CloseStatus;
import org.springframework.web.socket.WebSocketHandler;
import org.springframework.web.socket.WebSocketSession;
import org.springframework.web.socket.handler.WebSocketHandlerDecorator;
import org.springframework.web.socket.handler.WebSocketHandlerDecoratorFactory;

/**
 * 访问被收回（账号停用、重发临时密码、公司停用）的人，马上关掉他开着的 WebSocket 连接，不再收到推送。
 * 登录会话在发事件之前已经删了，所以他的页面重连时握手就过不了（401）。
 * 按用户 id 记住每个打开的连接，连接关了就忘掉。在 WebSocketConfig 里注册到 WebSocket 传输层。
 */
@Component
class SocketKicker implements WebSocketHandlerDecoratorFactory {

    private static final Logger log = LoggerFactory.getLogger(SocketKicker.class);

    private final Map<UUID, Set<WebSocketSession>> sessions = new ConcurrentHashMap<>();

    @Override
    public WebSocketHandler decorate(WebSocketHandler handler) {
        return new WebSocketHandlerDecorator(handler) {
            @Override
            public void afterConnectionEstablished(WebSocketSession session) throws Exception {
                var userId = userId(session.getPrincipal());
                if (userId != null) {
                    sessions.computeIfAbsent(userId, id -> ConcurrentHashMap.newKeySet()).add(session);
                }
                super.afterConnectionEstablished(session);
            }

            @Override
            public void afterConnectionClosed(WebSocketSession session, CloseStatus status) throws Exception {
                var userId = userId(session.getPrincipal());
                if (userId != null) {
                    sessions.computeIfPresent(userId, (id, set) -> {
                        set.remove(session);
                        return set.isEmpty() ? null : set;
                    });
                }
                super.afterConnectionClosed(session, status);
            }
        };
    }

    @EventListener
    void on(AccessRevoked event) {
        // 关掉以后 afterConnectionClosed 会把它从表里去掉
        var open = sessions.get(event.userId());
        if (open == null) {
            return;
        }
        for (var session : Set.copyOf(open)) {
            try {
                session.close(CloseStatus.POLICY_VIOLATION);
            } catch (IOException | RuntimeException e) {
                // 连接可能已经自己断了；只记异常类型
                log.debug("Closing revoked socket failed: {}", e.getClass().getName());
            }
        }
    }

    private static UUID userId(Principal principal) {
        if (principal == null) {
            return null;
        }
        try {
            return UUID.fromString(principal.getName());
        } catch (IllegalArgumentException e) {
            return null;
        }
    }
}
