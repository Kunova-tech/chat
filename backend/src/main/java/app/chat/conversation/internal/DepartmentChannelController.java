package app.chat.conversation.internal;

import app.chat.shared.security.CurrentUser;
import java.util.UUID;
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

    /** 选好以后现在连着的频道；取消是 null。 */
    record LinkResponse(DepartmentChannels.Link link) {
    }

    /** 日报开还是关；at 是提醒时间 "HH:mm"（不传是不改）。 */
    record DailyReportRequest(boolean on, String at) {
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
    LinkResponse link(@AuthenticationPrincipal CurrentUser user, @PathVariable UUID departmentId, @RequestBody LinkRequest body) {
        return new LinkResponse(channels.link(user.id(), departmentId, body.channelId()));
    }

    @PutMapping("/api/admin/departments/{departmentId}/daily-report")
    DepartmentChannels.Link dailyReport(@AuthenticationPrincipal CurrentUser user, @PathVariable UUID departmentId,
                                        @RequestBody DailyReportRequest body) {
        return channels.dailyReport(user.id(), departmentId, body.on(), body.at());
    }
}
