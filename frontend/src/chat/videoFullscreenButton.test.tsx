import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Attachment } from '../api/types'
import i18n from '../i18n'
import type { ChatNativeBridge, NativeInfo } from '../native/bridge'

// 全屏键在 App 里要看外壳接不接得住全屏（0.12.0 起的 videoFullscreen）
const shell = vi.hoisted(() => ({ current: undefined as Partial<ChatNativeBridge> | undefined }))
vi.mock('../native/bridge', async (original) => ({
  ...(await original<typeof import('../native/bridge')>()),
  get native() {
    return shell.current
  },
  get isNativeApp() {
    return shell.current !== undefined
  },
}))

const { AttachmentList } = await import('./Attachments')

const clip: Attachment = { id: 'v', fileName: 'v.mp4', mimeType: 'video/mp4', size: 10, width: null, height: null, image: false, thumbnail: false }

function app(info: Partial<NativeInfo>) {
  shell.current = {
    getInfo: async () => ({ version: '9.9.9', versionCode: 90909, platform: 'android', pushProvider: 'none', dev: false, ...info }),
  }
}

function openVideo() {
  render(<AttachmentList attachments={[clip]} />)
  fireEvent.click(screen.getByRole('button', { name: 'Play video: v.mp4' }))
  return screen.getByRole('slider', { name: 'Playback position' })
}

beforeEach(async () => {
  await i18n.changeLanguage('en')
  shell.current = undefined
  HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) {
    this.setAttribute('open', '')
  }
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined)
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => undefined)
})

describe('the full screen button', () => {
  it('is there in a browser', () => {
    openVideo()
    expect(screen.getByRole('button', { name: 'Full screen' })).toBeInTheDocument()
  })

  it('is hidden in an older app, which turns full screen down right away', async () => {
    // 外壳的信息要过一下才到：到了以后也不出来
    let asked = false
    app({})
    const getInfo = shell.current!.getInfo!
    shell.current!.getInfo = () => {
      asked = true
      return getInfo()
    }
    openVideo()
    await waitFor(() => expect(asked).toBe(true))
    await new Promise((r) => setTimeout(r, 0))
    expect(screen.queryByRole('button', { name: 'Full screen' })).not.toBeInTheDocument()
  })

  it('shows in an app that can hold full screen', async () => {
    app({ videoFullscreen: true })
    openVideo()
    expect(await screen.findByRole('button', { name: 'Full screen' })).toBeInTheDocument()
  })
})
