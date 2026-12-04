package app.chat.support;

import app.chat.shared.mail.MailMessage;
import app.chat.shared.mail.Mailer;
import java.util.List;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.regex.Pattern;

/** 测试里代替 SMTP：把邮件记下来，测试从里面取验证链接、用户名和临时密码。 */
public class RecordingMailer implements Mailer {

    private static final Pattern TOKEN = Pattern.compile("token=([A-Za-z0-9_-]+)");
    private static final Pattern USERNAME = Pattern.compile("(?:用户名|Username)[:：]\\s*(\\S+)");
    private static final Pattern TEMP_PASSWORD = Pattern.compile("(?:临时密码|Temporary password)[:：]\\s*(\\S+)");

    private final List<MailMessage> sent = new CopyOnWriteArrayList<>();
    /** 发给这些邮箱的邮件当作发送失败：不记下来，deliver 返回 false。 */
    private final Set<String> failing = ConcurrentHashMap.newKeySet();

    /** 发给这些邮箱的邮件直接抛异常（像邮件服务器的客户端出了意外错误）。 */
    private final Set<String> throwing = ConcurrentHashMap.newKeySet();

    @Override
    public boolean deliver(MailMessage message) {
        if (throwing.contains(message.to())) {
            throw new IllegalStateException("simulated mailer crash");
        }
        if (failing.contains(message.to())) {
            return false;
        }
        sent.add(message);
        return true;
    }

    /** 以后发给这个邮箱的邮件都发送失败。 */
    public void failFor(String email) {
        failing.add(email);
    }

    /** 发给这个邮箱的邮件恢复正常（撤销 failFor）。 */
    public void recover(String email) {
        failing.remove(email);
    }

    /** 以后发给这个邮箱的邮件，deliver 都抛异常。 */
    public void throwFor(String email) {
        throwing.add(email);
    }

    public List<MailMessage> to(String email) {
        return sent.stream().filter(m -> m.to().equals(email)).toList();
    }

    public MailMessage last(String email) {
        var mails = to(email);
        if (mails.isEmpty()) {
            throw new AssertionError("No mail sent to " + email);
        }
        return mails.getLast();
    }

    public String lastToken(String email) {
        return find(TOKEN, email, "token");
    }

    /** 最近一封发给这个邮箱的邮件里写的用户名（hms@kunzz）。 */
    public String username(String email) {
        return find(USERNAME, email, "username");
    }

    /** 最近一封发给这个邮箱的邮件里写的临时密码。 */
    public String tempPassword(String email) {
        return find(TEMP_PASSWORD, email, "temporary password");
    }

    public void clear() {
        sent.clear();
        failing.clear();
        throwing.clear();
    }

    private String find(Pattern pattern, String email, String what) {
        var matcher = pattern.matcher(last(email).text());
        if (!matcher.find()) {
            throw new AssertionError("No " + what + " in last mail to " + email);
        }
        return matcher.group(1);
    }
}
