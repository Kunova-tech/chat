package app.chat.identity.internal;

import app.chat.identity.internal.Dtos.ApplyRequest;
import app.chat.identity.internal.Dtos.CompanyInfo;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.Valid;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

/** 申请页 /join/{公司ID} 用的两个接口，没登录也能用。 */
@RestController
class CompanyController {

    private final ApplicationService applications;

    CompanyController(ApplicationService applications) {
        this.applications = applications;
    }

    @GetMapping("/api/companies/{code}")
    CompanyInfo company(@PathVariable String code) {
        return applications.company(code);
    }

    @PostMapping("/api/companies/{code}/applications")
    @ResponseStatus(HttpStatus.ACCEPTED)
    void apply(@PathVariable String code, @Valid @RequestBody ApplyRequest body, HttpServletRequest request) {
        applications.apply(code, body.displayName(), body.email(), body.locale(), body.policyVersion(),
            request.getRemoteAddr());
    }
}
