package app.chat.identity.internal;

import app.chat.shared.web.ApiException;
import org.springframework.http.HttpStatus;

/** 拿不到 AIOS 的部门名单的几种原因。名字存进 aios_links.problem，也是接口的错误码（前面加 aios_）。 */
enum AiosProblem {
    /** 这台服务器没填 AIOS 的地址或密钥 */
    not_configured("AIOS address or key is not set on this server"),
    /** 连不上、超时，或者 AIOS 自己出错 */
    unreachable("AIOS did not answer"),
    /** 密钥和 AIOS 那边的不一样 */
    key_rejected("AIOS did not accept the key"),
    /** AIOS 那边还没有这个接口，或者还没填密钥 */
    not_ready("AIOS does not share its departments yet"),
    /** 回来的不是部门名单 */
    bad_answer("AIOS sent something that is not a department list"),
    /** 跟着的那个集团或公司在 AIOS 里找不到了 */
    entity_missing("The linked company is no longer in AIOS"),
    /** 对上过的部门名单里一个都没有了：多半是那边出了错，不照着清空 */
    empty_list("AIOS sent no departments"),
    /** 这个商户在 AIOS 停用了：部门不动，由超级管理员决定 chat 要不要也停 */
    merchant_disabled("The merchant is disabled in AIOS");

    private final String message;

    AiosProblem(String message) {
        this.message = message;
    }

    ApiException asError() {
        return new ApiException(HttpStatus.SERVICE_UNAVAILABLE, "aios_" + name(), message);
    }

    /** AiosClient 拿不到名单时抛这个。everywhere：别家的也一样拿不到（连不上、密钥不对），不用接着一家家问。 */
    static class AiosUnavailable extends RuntimeException {

        private final transient AiosProblem problem;
        private final boolean everywhere;

        AiosUnavailable(AiosProblem problem) {
            this(problem, false);
        }

        AiosUnavailable(AiosProblem problem, boolean everywhere) {
            super(problem.message);
            this.problem = problem;
            this.everywhere = everywhere;
        }

        boolean everywhere() {
            return everywhere;
        }

        AiosProblem problem() {
            return problem;
        }
    }
}
