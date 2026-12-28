package app.chat.file.internal;

import org.springframework.beans.factory.InitializingBean;
import org.springframework.context.annotation.Profile;
import org.springframework.stereotype.Component;

/** 正式环境开了在线编辑，就不许用开发的密钥或太短的密钥：拿到密钥的人能读、能改所有能编辑的文件。报错不写值 */
@Component
@Profile("prod")
class OfficeProdGuard implements InitializingBean {

    static final String DEV_SECRET = "dev-only-office-secret-not-for-production";

    private final OfficeProperties props;

    OfficeProdGuard(OfficeProperties props) {
        this.props = props;
    }

    @Override
    public void afterPropertiesSet() {
        check(props);
    }

    static void check(OfficeProperties props) {
        if (props.configured() && (DEV_SECRET.equals(props.secret()) || props.secret().length() < 32)) {
            throw new IllegalStateException(
                "OFFICE_JWT_SECRET 是开发用的默认值或者不到 32 个字符，正式环境要自己生成（docs/runbook.md「在线编辑（Euro-Office）」）");
        }
    }
}
