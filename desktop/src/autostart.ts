// 开机自启（像 Teams）：默认登录 Windows 后打开 Chat 的窗口；选了「开机时在后台运行」的只待在托盘里。
// 用户的选择记在 userData 里的两个小文件，这里只管读懂文件内容、算出启动项的参数，读写文件和系统在 main.ts

/** 开机自启时带上它，启动后不显示窗口，直接待在托盘 */
export const HIDDEN_FLAG = '--hidden'

/** 开机自启的文件：写着 off 是用户关掉了；没有这个文件（第一次运行）或者别的内容都算开着 */
export function wantsAutostart(saved: string | null): boolean {
  return saved?.trim() !== 'off'
}

/**
 * 开机时在后台运行的文件：只有写着 on 才是。没有这个文件算不是：0.2.0 以前的版本开机都只在托盘，
 * 升级后第一次运行按新的默认把启动项改成打开窗口
 */
export function wantsBackground(saved: string | null): boolean {
  return saved?.trim() === 'on'
}

/** 启动项的参数：在后台运行的带 --hidden，打开窗口的什么都不带 */
export function autostartArgs(background: boolean): string[] {
  return background ? [HIDDEN_FLAG] : []
}
