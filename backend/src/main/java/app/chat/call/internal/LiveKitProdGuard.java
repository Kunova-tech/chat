package app.chat.call.internal;

import org.springframework.beans.factory.InitializingBean;
import org.springframework.context.annotation.Profile;
import org.springframework.stereotype.Component;

/**
 * 正式环境（prod）不许用开发用的 LiveKit 密钥（application.yml 里没设环境变量时的默认值）：
 * 谁都知道这对密钥，等于任何人都能给自己发入场券。空着是允许的（还没配 LiveKit，通话用不了）。
 * 报错只写是哪一项，不写值。
 */
@Component
@Profile("prod")
class LiveKitProdGuard implements InitializingBean {

    private static final String DEV_KEY = "devkey";
    private static final String DEV_SECRET = "secret";

    private final LiveKitProperties props;

    LiveKitProdGuard(LiveKitProperties props) {
        this.props = props;
    }

    @Override
    public void afterPropertiesSet() {
        check(props);
    }

    static void check(LiveKitProperties props) {
        if (DEV_KEY.equals(props.apiKey())) {
            throw new IllegalStateException(
                "LIVEKIT_API_KEY 还是开发用的默认值，正式环境要换成自己生成的（docs/runbook.md「通话（LiveKit）」）");
        }
        if (DEV_SECRET.equals(props.apiSecret())) {
            throw new IllegalStateException(
                "LIVEKIT_API_SECRET 还是开发用的默认值，正式环境要换成自己生成的（docs/runbook.md「通话（LiveKit）」）");
        }
    }
}
