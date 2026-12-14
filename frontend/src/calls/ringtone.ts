// 来电铃声：循环播放用户选的铃声（设置 → 通知 → 声音）。
// 浏览器在页面一次都没被点过时会拦自动播放：这时告诉调用方（来电窗口里提示一句），等页面被点一下再响
import type { CallSound } from '../api/types'
import { soundUrl } from '../notifications/sounds'

let audio: HTMLAudioElement | null = null
let retry: (() => void) | null = null

function clearRetry() {
  if (retry) document.removeEventListener('pointerdown', retry, true)
  retry = null
}

/** 开始响。sound 是 off 时不响；被浏览器拦住时调 onBlocked，页面被点一下后再试一次（再试成功调 onPlaying） */
export function startRingtone(sound: CallSound, handlers: { onBlocked?: () => void; onPlaying?: () => void } = {}) {
  if (audio || sound === 'off' || typeof Audio === 'undefined') return
  const player = new Audio(soundUrl('call', sound))
  player.loop = true
  audio = player
  const attempt = (first: boolean) => {
    try {
      void Promise.resolve(player.play()).then(
        () => {
          if (!first) handlers.onPlaying?.()
        },
        (e: unknown) => {
          if (audio !== player || !first || (e as { name?: string } | null)?.name !== 'NotAllowedError') return
          handlers.onBlocked?.()
          retry = () => {
            clearRetry()
            if (audio === player) attempt(false)
          }
          document.addEventListener('pointerdown', retry, true)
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
  if (!audio) return
  audio.pause()
  audio = null
}
