; 安装和卸载时补做的事（electron-builder 的 nsis.include 引入）。卸载：清掉 Chat 自己写进系统的东西。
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

; 安装、自动更新时：桌面上已经有 Chat 快捷方式就重写一遍。
; electron-builder 更新时不重建已存在的桌面快捷方式，0.4.0 以前装的人鼠标停上去还是旧说明
; 「Chat Windows 桌面版：Electron 外壳……」。重写后补回 AppUserModelID，不然任务栏和通知认不出是 Chat。
!macro customInstall
  ${if} ${FileExists} "$DESKTOP\${SHORTCUT_NAME}.lnk"
    CreateShortCut "$DESKTOP\${SHORTCUT_NAME}.lnk" "$INSTDIR\${APP_EXECUTABLE_FILENAME}" "" "$INSTDIR\${APP_EXECUTABLE_FILENAME}" 0 "" "" "${APP_DESCRIPTION}"
    WinShell::SetLnkAUMI "$DESKTOP\${SHORTCUT_NAME}.lnk" "${APP_ID}"
  ${endIf}
!macroend
