package app.chat.identity;

import java.util.UUID;

/**
 * 员工所在的部门（ADR-0026）：每家公司自己的部门，中文名、英文名至少有一个，没填的是 null。
 * 页面按界面语言挑一个显示：中文界面用中文名，英文界面用英文名，缺的那个用另一个顶上。
 */
public record Department(UUID id, String nameZh, String nameEn) {
}
