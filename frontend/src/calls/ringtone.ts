// 来电铃声：循环播放用户选的铃声（设置 → 通知 → 声音）。
// 用固定的「ring」播放器放（notifications/audioUnlock.ts）：iPhone 上只有被点按解过锁的播放器才放得出声，每次新建的一定被拦。
// 页面一次都没被点过时浏览器会拦自动播放：这时告诉调用方（来电窗口里提示一句），等页面被点一下再响
import type { CallSound } from '../api/types'
import { GESTURES, markUnlocked, release, take } from '../notifications/audioUnlock'
import { soundUrl } from '../notifications/sounds'

let audio: HTMLAudioElement | null = null
let retry: (() => void) | null = null

function clearRetry() {
  if (retry) for (const type of GESTURES) document.removeEventListener(type, retry, true)
  retry = null
}

/** 开始响。sound 是 off 时不响；被浏览器拦住时调 onBlocked，页面被点一下后再试一次（再试成功调 onPlaying） */
export function startRingtone(sound: CallSound, handlers: { onBlocked?: () => void; onPlaying?: () => void } = {}) {
  if (audio || sound === 'off') return
  const player = take('ring', soundUrl('call', sound))
  if (!player) return
  player.loop = true
  audio = player
  const attempt = (first: boolean) => {
    try {
      void Promise.resolve(player.play()).then(
        () => {
          if (audio !== player) return
          markUnlocked('ring')
          if (!first) handlers.onPlaying?.()
        },
        (e: unknown) => {
          if (audio !== player || !first || (e as { name?: string } | null)?.name !== 'NotAllowedError') return
          handlers.onBlocked?.()
          retry = () => {
            clearRetry()
            if (audio === player) attempt(false)
          }
          // iPhone 上 pointerdown 不算点按，在它里面 play() 还是被拦
          for (const type of GESTURES) document.addEventListener(type, retry, { capture: true, passive: true })
        },
      )
    } catch {
      // 不支持播放：不响
    }
  }
  attempt(true)
}

export function stopRingtone() {
  clearRetry()
  clearRingCard()
  if (!audio) return
  audio = null
  release('ring')
}

/** 锁屏、控制中心里那张播放卡片上写什么：「某某 来电」、「部门 · 语音通话」、头像（没有照片用 App 图标） */
export interface RingCard {
  title: string
  subtitle: string
  avatarUrl?: string | null
}

/**
 * 铃声是 <audio> 放的，iPhone、安卓锁屏时把它当成「正在播放」，显示一张播放卡片，标题默认是网页标题。
 * 响铃时把卡片换成来电的样子，一眼看得出谁打来。不支持 Media Session 的浏览器什么都不做
 */
export function setRingCard(card: RingCard) {
  const session = typeof navigator === 'undefined' ? undefined : navigator.mediaSession
  if (!session || typeof MediaMetadata === 'undefined') return
  const src = new URL(card.avatarUrl || '/icons/icon-512.png', location.origin).href
  try {
    session.metadata = new MediaMetadata({
      title: card.title,
      artist: card.subtitle,
      album: 'Chat',
      artwork: [card.avatarUrl ? { src } : { src, sizes: '512x512', type: 'image/png' }],
    })
    // 铃声没有前进、后退可言：不要「快进 10 秒」那些按钮（浏览器不认的动作会抛错，忽略）
    for (const action of ['seekbackward', 'seekforward', 'seekto', 'previoustrack', 'nexttrack'] as const) {
      try {
        session.setActionHandler(action, null)
      } catch {
        // 这个浏览器没有这个动作
      }
    }
  } catch {
    // 设不上就还是网页标题
  }
}

function clearRingCard() {
  const session = typeof navigator === 'undefined' ? undefined : navigator.mediaSession
  if (!session) return
  try {
    session.metadata = null
  } catch {
    // 不管
  }
}
