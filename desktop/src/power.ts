// 节能模式下不让 Windows 给 Chat 降速（power.exe，native/power.cs）。不依赖 Electron，方便单元测试；main.ts 接进来。
//
// 为什么要：Windows 11 开了节能模式（以前叫省电模式），没在前台的程序会被放进「效率模式」，CPU 放慢、定时器攒着跑。
// Chat 关到托盘以后整个都在后台，收消息的连接跟着慢下来甚至断掉，同事反映节能模式下消息通知弹不出来。
// Electron 每个网页、网络服务、GPU 都是单独的进程，网页崩了会重开，所以隔一会儿看一次有没有新进程，只给新的设。

/** 新冒出来的进程号（没设过的）。pids 是 app.getAppMetrics() 里的；done 是已经交给 power.exe 的 */
export function newPids(pids: readonly number[], done: ReadonlySet<number>): number[] {
  return [...new Set(pids)].filter((pid) => Number.isInteger(pid) && pid > 0 && !done.has(pid))
}

/** power.exe 的输出：每行「进程号 ok」或「进程号 fail」，返回设成了的进程号 */
export function parseUnthrottled(stdout: string): number[] {
  const ok: number[] = []
  for (const line of stdout.split(/\r?\n/)) {
    const match = /^(\d+) ok$/.exec(line.trim())
    if (match) ok.push(Number(match[1]))
  }
  return ok
}

/**
 * Chromium 自己的「后台降速」也关掉（启动前加的命令行开关）：
 * - disable-renderer-backgrounding：窗口藏到托盘时不把网页进程降成低优先级（Windows 上低优先级 = 效率模式）；
 * - disable-background-timer-throttling：后台网页的定时器不放慢（心跳靠它）；
 * - UseEcoQoSForBackgroundProcess：Chromium 给后台进程打 EcoQoS 的开关，关掉。
 * BrowserWindow 的 backgroundThrottling: false 只管网页里的定时器和动画，管不到进程优先级，所以两样都要。
 */
export const CHROMIUM_SWITCHES: readonly (readonly [string, string?])[] = [
  ['disable-renderer-backgrounding'],
  ['disable-background-timer-throttling'],
  ['disable-features', 'UseEcoQoSForBackgroundProcess'],
]
