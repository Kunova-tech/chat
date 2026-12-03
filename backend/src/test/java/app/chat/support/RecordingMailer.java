package app.chat.support;

import app.chat.shared.mail.MailMessage;
import app.chat.shared.mail.Mailer;
import java.util.List;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.regex.Pattern;

/** 测试里代替 SMTP：把邮件记下来，测试从里面取验证链接。 */
public class RecordingMailer implements Mailer {

    private static final Pattern TOKEN = Pattern.compile("token=([A-Za-z0-9_-]+)");

    private final List<MailMessage> sent = new CopyOnWriteArrayList<>();

    @Override
    public void send(MailMessage message) {
        sent.add(message);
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
        var matcher = TOKEN.matcher(last(email).text());
        if (!matcher.find()) {
            throw new AssertionError("No token in last mail to " + email);
        }
        return matcher.group(1);
    }

    public void clear() {
        sent.clear();
    }
}
