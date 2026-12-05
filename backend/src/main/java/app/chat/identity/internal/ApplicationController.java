package app.chat.identity.internal;

import app.chat.identity.internal.Dtos.ApplyRequest;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.Valid;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

/** 申请页 /join 用的接口，没登录也能用。只有一家公司，申请不用填公司。 */
@RestController
class ApplicationController {

    private final ApplicationService applications;

    ApplicationController(ApplicationService applications) {
        this.applications = applications;
    }

    @PostMapping("/api/applications")
    @ResponseStatus(HttpStatus.ACCEPTED)
    void apply(@Valid @RequestBody ApplyRequest body, HttpServletRequest request) {
        applications.apply(body.displayName(), body.email(), body.locale(), body.policyVersion(),
            request.getRemoteAddr());
    }
}
