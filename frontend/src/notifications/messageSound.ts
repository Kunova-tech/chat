// 消息提示音：服务器发来 notification 事件（该提醒你的新消息，规则和推送一样，已经算过会话的通知级别、免打扰、专注时间）时响一声。
// 系统通知自己也会响，所以要避开重复：
// - 安卓 App：在后台时外壳弹通知、系统响；在前台时外壳不弹，由网页响。
// - 桌面版：窗口在前台时不弹系统通知，网页响；不在前台时弹通知，0.3.0 起的外壳让它不出声、网页响，旧外壳由 Windows 响。
// - 浏览器：在看这个页面时 service worker 不弹通知，网页响；没在看、这台设备又开了推送时由系统通知响。
import type { NotificationNotice } from '../api/types'
import type { ChatDesktopBridge } from '../desktop/bridge'
import { pushState } from './push'
import { markUnlocked, release, take } from './audioUnlock'
import { DEFAULT_MESSAGE_SOUND, soundUrl } from './sounds'

const LAST_KEY = 'chat:messageSound'
/** 两秒内来多条只响一次 */
export const SOUND_GAP_MS = 2000

/** 正在看的是不是这个会话（地址里有 /c/<会话 id>） */
export function viewing(conversationId: string, path = window.location.pathname) {
  return path.split('/').some((part, i, parts) => part === conversationId && parts[i - 1] === 'c')
}

/** 占用这次响铃：同一个浏览器的几个标签页、两秒内的几条消息只响一次 */
export function claimSound(messageId: string, now = Date.now()): boolean {
  try {
    const last = JSON.parse(localStorage.getItem(LAST_KEY) ?? 'null') as { id?: string; at?: number } | null
    if (last && (last.id === messageId || (typeof last.at === 'number' && now - last.at >= 0 && now - last.at < SOUND_GAP_MS))) {
      return false
    }
    localStorage.setItem(LAST_KEY, JSON.stringify({ id: messageId, at: now }))
  } catch {
    // 存不了（隐私模式）：照样响
  }
  return true
}

/**
 * 占用响铃时认哪一条。日历提醒没有 messageId，用 tag（calendar-事件 id）；
 * 编辑的提醒和原来那条是同一个 messageId，加上通知的号，不然刚响过的那条编辑了就不响
 */
export function soundKey(notice: NotificationNotice): string {
  const id = notice.messageId ?? notice.tag
  return notice.edited ? `${id}:${notice.noticeId ?? ''}` : id
}

export interface SoundContext {
  /** 这个窗口在前台、看得见 */
  watching: boolean
  /** 在安卓 App 里 */
  native: boolean
  desktop: ChatDesktopBridge | undefined
}

/** 这条提醒该不该由网页响（不管两秒内响过没有） */
export async function pageShouldSound(notice: NotificationNotice, ctx: SoundContext): Promise<boolean> {
  if ((notice.sound ?? DEFAULT_MESSAGE_SOUND) === 'off') return false
  if (ctx.watching && notice.conversationId && viewing(notice.conversationId)) return false
  if (ctx.native) return document.visibilityState === 'visible'
  if (ctx.desktop) return ctx.watching || ctx.desktop.pageSounds === true
  if (ctx.watching) return true
  // 浏览器里没在看：这台设备开了推送就由系统通知响
  return (await pushState().catch(() => 'off')) !== 'on'
}

export async function playMessageSound(notice: NotificationNotice, ctx: SoundContext) {
  if (!(await pageShouldSound(notice, ctx))) return
  if (!claimSound(soundKey(notice))) return
  // 用解过锁的固定播放器放（iPhone 上新建的播放器会被拦，见 audioUnlock.ts）
  const audio = take('message', soundUrl('message', notice.sound ?? DEFAULT_MESSAGE_SOUND))
  if (!audio) return
  const done = () => {
    audio.removeEventListener('ended', done)
    release('message')
  }
  audio.addEventListener('ended', done)
  try {
    void Promise.resolve(audio.play()).then(() => markUnlocked('message'), done)
  } catch {
    done()
  }
}
