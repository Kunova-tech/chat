/**
 * 动态：和我有关的事（被 @、被回复、消息被点表情、被邀请开会、被加进团队）的列表和未读数。
 * 只听别的模块的事件，不被别的模块依赖。设计见 docs/superpowers/specs/2026-12-08-activity-feed-design.md。
 */
@ApplicationModule(displayName = "动态")
package app.chat.activity;

import org.springframework.modulith.ApplicationModule;
