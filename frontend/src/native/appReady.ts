import { useEffect } from 'react'
import { native } from './bridge'

let told = false

/**
 * 告诉安卓外壳「第一屏画好了」：外壳一直留着启动画面（Chat 图标）等这句，不露出网页还在下载时的空白页。
 * 等两帧，确保真的画到屏幕上了再说；只说一次。旧外壳没有这个接口，什么也不做
 */
export function markAppReady() {
  if (told || !native) return
  told = true
  requestAnimationFrame(() => requestAnimationFrame(() => {
    native?.appReady?.().catch(() => {})
  }))
}

/** 放在第一屏的外框（聊天外框、登录页）里 */
export function useMarkAppReady() {
  useEffect(markAppReady, [])
}
