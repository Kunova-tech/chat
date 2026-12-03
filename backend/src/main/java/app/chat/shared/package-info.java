/**
 * 所有模块都能用的公共代码：权限策略、错误码、安全配置。
 * 只放真正通用的东西；业务逻辑放进各自的模块。
 */
@ApplicationModule(displayName = "公共", type = ApplicationModule.Type.OPEN)
package app.chat.shared;

import org.springframework.modulith.ApplicationModule;
