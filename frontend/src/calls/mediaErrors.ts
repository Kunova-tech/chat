// 麦克风、摄像头打不开时给用户看的话：说清楚是什么问题、在哪里改
import { desktop, isDesktopApp } from '../desktop/bridge'
import i18n from '../i18n'
import { isNativeApp } from '../native/bridge'
import { isIOS } from '../lib/ios'

export type MediaPlatform = 'browser' | 'desktop' | 'mac' | 'android' | 'ios'

/**
 * 现在在哪里打开的：安卓 App、桌面版（Windows 是 desktop，Mac 是 mac）、iPhone 还是普通浏览器（权限在不同的地方改）。
 * Mac 上用浏览器打开的还是 browser，权限在地址栏那里；没有 platform 的旧外壳都是 Windows
 */
export function currentPlatform(): MediaPlatform {
  if (isNativeApp) return 'android'
  if (isDesktopApp) return desktop?.platform === 'mac' ? 'mac' : 'desktop'
  return isIOS() ? 'ios' : 'browser'
}

/**
 * 局域网 IP 这类不安全的地址上浏览器根本不给麦克风（没有 navigator.mediaDevices），这时不管什么错都说这个。
 * jsdom 等环境没有 isSecureContext，当成安全的
 */
export function isSecureAddress(): boolean {
  return (globalThis as { isSecureContext?: boolean }).isSecureContext !== false
}

export function mediaErrorMessage(error: unknown, platform: MediaPlatform, secure: boolean): string {
  const t = i18n.t.bind(i18n)
  if (!secure) return t('calls.insecure')
  const name = typeof error === 'object' && error !== null ? (error as { name?: unknown }).name : undefined
  switch (name) {
    case 'NotAllowedError':
    case 'SecurityError':
      return t(`calls.denied.${platform}`)
    case 'NotFoundError':
    case 'OverconstrainedError':
      return t('calls.noDevice')
    case 'NotReadableError':
    case 'AbortError':
      return t('calls.deviceBusy')
    default:
      return t('calls.mediaFailed')
  }
}
