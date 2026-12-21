package app.chat.conversation.internal;

import app.chat.shared.security.CurrentUser;
import java.util.UUID;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RestController;

/** 管理后台「部门」页的部门频道（DepartmentChannels）。 */
@RestController
class DepartmentChannelController {

    /** 要连的频道；null 是取消连接。 */
    record LinkRequest(UUID channelId) {
    }

    /** 日报开还是关。 */
    record DailyReportRequest(boolean on) {
    }

    private final DepartmentChannels channels;

    DepartmentChannelController(DepartmentChannels channels) {
        this.channels = channels;
    }

    @GetMapping("/api/admin/department-channels")
    DepartmentChannels.Overview overview(@AuthenticationPrincipal CurrentUser user) {
        return channels.overview(user.id());
    }

    @PutMapping("/api/admin/departments/{departmentId}/channel")
    ResponseEntity<DepartmentChannels.Linked> link(@AuthenticationPrincipal CurrentUser user,
                                                   @PathVariable UUID departmentId, @RequestBody LinkRequest body) {
        return ResponseEntity.ok(channels.link(user.id(), departmentId, body.channelId()));
    }

    @PutMapping("/api/admin/departments/{departmentId}/daily-report")
    DepartmentChannels.Link dailyReport(@AuthenticationPrincipal CurrentUser user, @PathVariable UUID departmentId,
                                        @RequestBody DailyReportRequest body) {
        return channels.dailyReport(user.id(), departmentId, body.on());
    }
}
