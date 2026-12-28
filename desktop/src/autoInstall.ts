// 新版本下载好以后，什么时候自己装上（不用人点）。装的时候 Chat 会关半分钟左右再打开，所以只挑没人在用的时候。
// 这里只判断，拿状态、问网页忙不忙、真的去装在 main.ts

/** 刚打开这么久以内、人还没碰过窗口：马上装（多半是开机自己启动的，上次下载好了还没装） */
export const FRESH_MS = 2 * 60_000
/** 窗口收在托盘或最小化这么久了 */
export const HIDDEN_MS = 2 * 60_000
/** 窗口开着，整台电脑这么久没人动 */
export const IDLE_SECONDS = 10 * 60

export interface InstallMoment {
  sinceStartMs: number
  /** 打开以后点过、打过字、从托盘叫出来过 */
  used: boolean
  /** 窗口看不见多久了；看得见是 null */
  hiddenMs: number | null
  idleSeconds: number
  /** 正在截图、贴着图、选共享内容、下载文件：一关就断 */
  shellBusy: boolean
}

export function isGoodMoment(m: InstallMoment): boolean {
  if (m.shellBusy) return false
  if (m.sinceStartMs < FRESH_MS && !m.used) return true
  if (m.hiddenMs !== null && m.hiddenMs >= HIDDEN_MS) return true
  return m.idleSeconds >= IDLE_SECONDS
}

export type WindowState = 'tray' | 'minimized' | 'shown'

/** 自己装过哪个版本、装之前窗口什么样（存在 userData 里） */
export interface InstallAttempt {
  version: string
  window: WindowState
  at: number
}

export function parseAttempt(saved: string | null): InstallAttempt | null {
  try {
    const v = JSON.parse(saved ?? '') as Partial<InstallAttempt> | null
    if (typeof v?.version !== 'string' || typeof v.at !== 'number') return null
    if (v.window !== 'tray' && v.window !== 'minimized' && v.window !== 'shown') return null
    return { version: v.version, window: v.window, at: v.at }
  } catch {
    return null
  }
}

/** 装完重新打开后，窗口恢复成装之前的样子，不弹到人面前。不是刚装完的（或没装成）是 null，照平常打开 */
export function windowAfterInstall(attempt: InstallAttempt | null, runningVersion: string, now: number): WindowState | null {
  if (!attempt || attempt.version !== runningVersion) return null
  const age = now - attempt.at
  return age >= 0 && age < 10 * 60_000 ? attempt.window : null
}
