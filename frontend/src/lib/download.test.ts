import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ChatNativeBridge, NativeInfo } from '../native/bridge'

const shell = vi.hoisted(() => ({ native: undefined as unknown }))

vi.mock('../native/bridge', async (original) => ({
  ...(await original<typeof import('../native/bridge')>()),
  get native() {
    return shell.native
  },
  get isNativeApp() {
    return shell.native !== undefined
  },
}))

import { nativeInfo } from '../native/nativeInfo'
import { canDownload } from './download'

/** 装着某个版本的安卓 App（0.13.7 → 1307） */
async function inApp(versionCode: number) {
  shell.native = { getInfo: () => Promise.resolve({ versionCode } as NativeInfo) } as ChatNativeBridge
  await nativeInfo()
}

beforeEach(() => {
  shell.native = undefined
})

describe('canDownload', () => {
  it('browsers and the desktop app always can', () => {
    expect(canDownload()).toBe(true)
  })

  it('the Android app saves files from 0.13.7 on; older ones do nothing when you tap Download, so it is not offered', async () => {
    await inApp(1306)
    expect(canDownload()).toBe(false)
    await inApp(1307)
    expect(canDownload()).toBe(true)
  })

  it('not offered until the app has said which version it is', async () => {
    shell.native = { getInfo: () => Promise.resolve({ versionCode: 1311 } as NativeInfo) } as ChatNativeBridge
    expect(canDownload()).toBe(false)
    await nativeInfo()
    expect(canDownload()).toBe(true)
  })
})
