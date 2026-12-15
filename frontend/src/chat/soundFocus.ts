/**
 * 同一时间只有一个带声音在放：语音消息、圆形视频消息共用。新的开始放时，正在放的那个暂停（像 WhatsApp）。
 * 静音循环的圆形视频不算，不进这里
 */
let current: HTMLMediaElement | null = null

/** el 要带声音开始放了：别的先停 */
export function takeSound(el: HTMLMediaElement) {
  if (current && current !== el) current.pause()
  current = el
}

/** el 不放了（放完、暂停、组件没了） */
export function releaseSound(el: HTMLMediaElement | null) {
  if (el && current === el) current = null
}
