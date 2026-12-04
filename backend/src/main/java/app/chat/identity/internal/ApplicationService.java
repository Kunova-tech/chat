package app.chat.identity.internal;

import app.chat.identity.internal.CompanyRepository.CompanyRow;
import app.chat.identity.internal.Dtos.CompanyInfo;
import app.chat.shared.web.ApiException;
import java.util.Locale;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.support.TransactionTemplate;

/**
 * 新人申请加入公司：只填真名、邮箱、语言，不填密码，等超级管理员审核。
 * 不告诉别人这个邮箱有没有申请过、是不是已经是员工：这些情况都照样返回成功，只是什么都不建。
 * 申请时不发邮件（邮箱写错了，超级管理员批准前可以改）。
 */
@Service
class ApplicationService {

    private final CompanyRepository companies;
    private final UserRepository users;
    private final ConsentRepository consents;
    private final LoginThrottle throttle;
    private final TransactionTemplate tx;
    private final String policyVersion;

    ApplicationService(CompanyRepository companies, UserRepository users, ConsentRepository consents,
                       LoginThrottle throttle, TransactionTemplate tx,
                       @Value("${chat.privacy.policy-version}") String policyVersion) {
        this.companies = companies;
        this.users = users;
        this.consents = consents;
        this.throttle = throttle;
        this.tx = tx;
        this.policyVersion = policyVersion;
    }

    /** 申请页上显示的公司。不存在或停用了都是 404。 */
    CompanyInfo company(String code) {
        var company = activeCompany(code);
        return new CompanyInfo(company.code(), company.name());
    }

    void apply(String code, String displayName, String email, String locale, String acceptedPolicy, String ip) {
        throttle.checkApply(ip);
        var company = activeCompany(code);
        if (!policyVersion.equals(acceptedPolicy)) {
            throw new ApiException(HttpStatus.CONFLICT, "policy_outdated", "Privacy policy has changed");
        }
        var normalized = AccountService.normalizeEmail(email);
        var name = displayName.trim();
        var lang = locale == null ? "zh-CN" : locale;
        try {
            tx.executeWithoutResult(status -> {
                if (users.findInCompanyByEmail(company.id(), normalized).isPresent()) {
                    return;
                }
                var id = users.insertApplicant(company.id(), normalized, name, lang);
                consents.accept(id, policyVersion);
            });
        } catch (DuplicateKeyException e) {
            // 同一个邮箱几乎同时提交了两次：另一次已经建好了，这次当作成功
        }
    }

    private CompanyRow activeCompany(String code) {
        return companies.findByCode(code.toLowerCase(Locale.ROOT))
            .filter(company -> company.disabledAt() == null)
            .orElseThrow(() -> new ApiException(HttpStatus.NOT_FOUND, "company_not_found", "No such company"));
    }
}
