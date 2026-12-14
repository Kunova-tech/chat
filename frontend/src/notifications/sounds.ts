// 消息提示音和来电铃声：有哪些、文件在哪、试听。设置跟着账号走，存在服务器的通知设置里（和免打扰一起）
import { useQuery } from '@tanstack/react-query'
import { api } from '../api/client'
import type { CallSound, MessageSound, NotificationSettings } from '../api/types'

export const MESSAGE_SOUNDS: MessageSound[] = ['chime', 'drop', 'tap', 'off']
export const CALL_SOUNDS: CallSound[] = ['classic', 'soft', 'bright', 'off']
export const DEFAULT_MESSAGE_SOUND: MessageSound = 'chime'
export const DEFAULT_CALL_SOUND: CallSound = 'classic'

export const settingsKey = ['notifications', 'settings'] as const
export const fetchNotificationSettings = () => api<NotificationSettings>('/api/notifications/settings')

/** 通知设置（免打扰和声音）。设置页和来电窗口共用一份 */
export function useNotificationSettings() {
  return useQuery({ queryKey: settingsKey, queryFn: fetchNotificationSettings, staleTime: 60_000 })
}

/** 声音文件（scripts/make-sounds.mjs 生成）。off 没有文件 */
export const soundUrl = (kind: 'message' | 'call', name: string) => `/sounds/${kind}-${name}.wav`

/** 放一遍。浏览器拦了自动播放（页面一次都没被点过）时 Promise 是 false */
export function playOnce(url: string): { audio: HTMLAudioElement | null; played: Promise<boolean> } {
  if (typeof Audio === 'undefined') return { audio: null, played: Promise.resolve(false) }
  const audio = new Audio(url)
  try {
    return { audio, played: Promise.resolve(audio.play()).then(() => true, () => false) }
  } catch {
    return { audio, played: Promise.resolve(false) }
  }
}

// 试听：同一时间只放一个，点别的或再点一次就停
let preview: { audio: HTMLAudioElement; done: () => void } | null = null

export function stopPreview() {
  if (!preview) return
  preview.audio.pause()
  const { done } = preview
  preview = null
  done()
}

/** 试听一个声音（来电铃声也只放一圈）。放完或被停掉时调 done */
export function playPreview(kind: 'message' | 'call', name: string, done: () => void) {
  stopPreview()
  const { audio, played } = playOnce(soundUrl(kind, name))
  if (!audio) {
    done()
    return
  }
  const current = { audio, done }
  preview = current
  const finish = () => {
    if (preview === current) {
      preview = null
      done()
    }
  }
  audio.addEventListener('ended', finish)
  void played.then((ok) => {
    if (!ok) finish()
  })
}
