package app.chat.identity.internal;

import app.chat.shared.security.CurrentUser;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import jakarta.servlet.http.HttpSession;
import java.util.List;
import java.util.UUID;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.security.web.context.SecurityContextRepository;
import org.springframework.session.FindByIndexNameSessionRepository;
import org.springframework.session.Session;
import org.springframework.stereotype.Component;

/** 建立登录会话，以及按用户退出设备。 */
@Component
class Sessions {

    /** 会话里记着「这次是用临时密码登录的，得先改密码」，改完就去掉。 */
    static final String MUST_CHANGE_PASSWORD = "chat.mustChangePassword";

    private final SecurityContextRepository contextRepository;
    private final FindByIndexNameSessionRepository<? extends Session> sessions;

    Sessions(SecurityContextRepository contextRepository,
             FindByIndexNameSessionRepository<? extends Session> sessions) {
        this.contextRepository = contextRepository;
        this.sessions = sessions;
    }

    /**
     * 让这个请求的浏览器以 userId 登录（密码登录、用设密码链接设好密码以后）。
     * mustChangePassword 为真表示用临时密码登录，这个会话改密码之前只能做改密码这类事（PasswordChangeGate）。
     */
    void signIn(HttpServletRequest request, HttpServletResponse response, UUID userId, boolean mustChangePassword) {
        // 登录时换一个新的会话 ID，防止会话固定攻击
        HttpSession session;
        if (request.getSession(false) != null) {
            request.changeSessionId();
            session = request.getSession(false);
        } else {
            session = request.getSession(true);
        }
        // 换 ID 会保留旧会话的属性，所以不管真假都要重新写
        if (mustChangePassword) {
            session.setAttribute(MUST_CHANGE_PASSWORD, Boolean.TRUE);
        } else {
            session.removeAttribute(MUST_CHANGE_PASSWORD);
        }
        var auth = UsernamePasswordAuthenticationToken.authenticated(
            new CurrentUser(userId), null, List.of(new SimpleGrantedAuthority("ROLE_USER")));
        var context = SecurityContextHolder.createEmptyContext();
        context.setAuthentication(auth);
        SecurityContextHolder.setContext(context);
        contextRepository.saveContext(context, request, response);
    }

    /** 这个会话是不是还得先改密码。没有会话算不用。 */
    static boolean mustChangePassword(HttpSession session) {
        return session != null && Boolean.TRUE.equals(session.getAttribute(MUST_CHANGE_PASSWORD));
    }

    /** 改好密码以后调用，这个会话恢复正常。 */
    static void passwordChanged(HttpSession session) {
        if (session != null) {
            session.removeAttribute(MUST_CHANGE_PASSWORD);
        }
    }

    /** 退出这个用户的所有设备，keepSessionId 不为空时保留当前这台。 */
    void signOutEverywhere(UUID userId, String keepSessionId) {
        sessions.findByPrincipalName(userId.toString()).keySet().stream()
            .filter(id -> !id.equals(keepSessionId))
            .forEach(sessions::deleteById);
    }
}
