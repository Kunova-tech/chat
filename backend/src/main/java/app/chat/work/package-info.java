/**
 * 工作：在 chat 里看和做 AIOS 派的工作（ADR-0044）。工作存在 AIOS，这里只转接，并记着哪几项有新变化。
 * 弹通知和早上的提醒由通知模块听 WorkEvents、问 WorkMornings 去发。
 */
@ApplicationModule(displayName = "工作")
package app.chat.work;

import org.springframework.modulith.ApplicationModule;
