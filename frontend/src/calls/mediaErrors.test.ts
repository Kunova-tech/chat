import { afterEach, describe, expect, it, vi } from 'vitest'

// 在哪里打开的：桌面版外壳（Windows、Mac），没有就是浏览器
const shell = vi.hoisted(() => ({ desktop: undefined as undefined | { platform?: 'windows' | 'mac' } }))
vi.mock('../desktop/bridge', () => ({
  get desktop() {
    return shell.desktop
  },
  get isDesktopApp() {
    return shell.desktop !== undefined
  },
}))

// 安卓 App 外壳
const native = vi.hoisted(() => ({ isNativeApp: false }))
vi.mock('../native/bridge', () => ({
  get isNativeApp() {
    return native.isNativeApp
  },
  native: undefined,
}))

import { currentPlatform, mediaErrorMessage } from './mediaErrors'

const denied = Object.assign(new Error('Permission denied'), { name: 'NotAllowedError' })

afterEach(() => {
  shell.desktop = undefined
  native.isNativeApp = false
  vi.restoreAllMocks()
})

describe('currentPlatform', () => {
  it('tells the Mac desktop app from the Windows one', () => {
    shell.desktop = { platform: 'mac' }
    expect(currentPlatform()).toBe('mac')
    shell.desktop = { platform: 'windows' }
    expect(currentPlatform()).toBe('desktop')
    // 有 Mac 版以前的外壳不说自己在哪种电脑上，都是 Windows
    shell.desktop = {}
    expect(currentPlatform()).toBe('desktop')
  })

  it('a browser on a Mac is still a browser: the permission is in the address bar', () => {
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Chrome/140.0.0.0 Safari/537.36')
    expect(currentPlatform()).toBe('browser')
  })

  it('knows the Android app and an iPhone', () => {
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Version/18.0 Mobile/15E148 Safari/604.1')
    expect(currentPlatform()).toBe('ios')
    native.isNativeApp = true
    expect(currentPlatform()).toBe('android')
  })
})

describe('mediaErrorMessage', () => {
  it('says how to allow the microphone on each platform', () => {
    const browser = mediaErrorMessage(denied, 'browser', true)
    const desktop = mediaErrorMessage(denied, 'desktop', true)
    const mac = mediaErrorMessage(denied, 'mac', true)
    const android = mediaErrorMessage(denied, 'android', true)
    const ios = mediaErrorMessage(denied, 'ios', true)
    expect(browser).toMatch(/address bar/)
    expect(desktop).toMatch(/Windows Settings/)
    expect(mac).toMatch(/System Settings → Privacy & Security → Microphone/)
    // Mac 上改了权限，App 要退出再打开才生效
    expect(mac).toMatch(/quit Chat \(⌘Q\)/)
    expect(mac).not.toMatch(/Windows/)
    expect(android).toMatch(/phone Settings/)
    expect(ios).toMatch(/iPhone Settings → Safari/)
    expect(new Set([browser, desktop, mac, android, ios]).size).toBe(5)
  })

  it('on an insecure address says to use https or localhost, whatever the error', () => {
    const text = "This address can't use the microphone. Use https or localhost."
    expect(mediaErrorMessage(denied, 'browser', false)).toBe(text)
    expect(mediaErrorMessage(new TypeError('x'), 'browser', false)).toBe(text)
  })

  it('names a missing device and falls back to a general message', () => {
    expect(mediaErrorMessage(Object.assign(new Error(), { name: 'NotFoundError' }), 'browser', true)).toMatch(/No microphone/)
    expect(mediaErrorMessage(new Error('boom'), 'browser', true)).toMatch(/Couldn't turn on/)
  })
})
