; 卸载时顺便清掉 Chat 自己写进系统的东西（electron-builder 的 nsis.include 引入）。
; 自动更新时也会先跑旧版的卸载程序，那时 ${isUpdated} 为真，不能删：删了开机自启就没了。
;   开机自启：Chat 运行时写的启动项（名字是 appId，见 src/main.ts 的 setAutostart）
;   chatapp:// 邀请链接：Chat 运行时注册的协议
!macro customUnInstall
  ${ifNot} ${isUpdated}
    DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "app.chat.desktop"
    DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run" "app.chat.desktop"
    DeleteRegKey HKCU "Software\Classes\chatapp"
  ${endIf}
!macroend
