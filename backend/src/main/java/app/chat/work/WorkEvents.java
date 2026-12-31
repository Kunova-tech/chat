package app.chat.work;

import java.util.List;
import java.util.Map;
import java.util.UUID;

/** 工作有了新变化，通知模块听它弹通知。 */
public final class WorkEvents {

    private WorkEvents() {
    }

    /**
     * 该告诉一个人的一件事。kind：assigned 新工作、handed 交接来的、share 交给部门等你分、told 别人越过你派给你的人、
     * edited 改了、removed 不用做了、submitted 交了结果、asked 想延期、accepted 通过、returned 退回、extended 可以延期、refused 不能延期。
     * actor 是谁做的（系统做的是 null）；detail 是 AIOS 记的细节（日期、原因），内容只进推送，不写日志（ADR-0011）。
     */
    public record Told(UUID userId, String kind, UUID itemId, String title, String due, String actor, Map<String, Object> detail) {
    }

    /** 一次同步里要告诉的所有人；同一个人一次收到几项的合成一条。 */
    public record Happened(List<Told> told) {
    }
}
