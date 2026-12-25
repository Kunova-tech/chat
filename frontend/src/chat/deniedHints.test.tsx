import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { meKey } from '../api/account'
import type { Conversation } from '../api/types'
import i18n from '../i18n'
import { stubViewport } from '../test/media'
import { useAttachmentDrafts } from './attachmentDrafts'
import type { MemberMap } from './names'
import { VoiceRecorder } from './voice'

// 录语音、拍照录像被拒绝时，按在哪里打开的说去哪里改：App 里没有地址栏，不能叫人去点。
// 在哪里打开的由 calls/mediaErrors.ts 判断，那边有自己的测试，这里直接给答案

const where = vi.hoisted(() => ({ platform: 'browser' }))
vi.mock('../calls/mediaErrors', async (original) => ({
  ...(await original<typeof import('../calls/mediaErrors')>()),
  currentPlatform: () => where.platform,
}))

const { Composer } = await import('./Composer')
const { CameraDialog } = await import('./CameraDialog')

const places = [
  { platform: 'browser', en: /address bar/, zh: /地址栏/ },
  { platform: 'desktop', en: /Windows Settings/, zh: /Windows 设置/ },
  { platform: 'mac', en: /System Settings → Privacy & Security.*quit Chat \(⌘Q\)/, zh: /系统设置 → 隐私与安全性.*⌘Q/ },
  { platform: 'android', en: /phone Settings → Apps → Chat/, zh: /手机设置 → 应用 → Chat/ },
  { platform: 'ios', en: /iPhone Settings → Safari/, zh: /iPhone 的「设置 → Safari」/ },
]
const cases = places.flatMap(({ platform, en, zh }) => [
  { platform, language: 'en', says: en, addressBar: /address bar/ },
  { platform, language: 'zh', says: zh, addressBar: /地址栏/ },
])

function check(text: string, { platform, says, addressBar }: (typeof cases)[number]) {
  expect(text).toMatch(says)
  if (platform !== 'browser' && platform !== 'ios') expect(text).not.toMatch(addressBar)
}

beforeEach(() => {
  stubViewport(false)
  useAttachmentDrafts.setState({ byConversation: {}, queued: {} })
  HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) {
    this.setAttribute('open', '')
  }
  HTMLDialogElement.prototype.close = function (this: HTMLDialogElement) {
    this.removeAttribute('open')
  }
  vi.stubGlobal('isSecureContext', true)
  vi.stubGlobal('MediaRecorder', class {})
  Object.defineProperty(navigator, 'mediaDevices', {
    configurable: true,
    value: {
      getUserMedia: vi.fn().mockRejectedValue(new DOMException('no', 'NotAllowedError')),
      enumerateDevices: async () => [],
    },
  })
})

afterEach(async () => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  await i18n.changeLanguage('en')
})

describe('microphone blocked while recording a voice message', () => {
  const members: MemberMap = new Map([['u1', { displayName: 'Ana', avatarUrl: null }]])
  const conversation = { id: 'c1', teamId: null, type: 'dm', memberIds: ['u1', 'u2'], postPolicy: 'everyone' } as unknown as Conversation

  it.each(cases)('$platform, $language', async (c) => {
    where.platform = c.platform
    await i18n.changeLanguage(c.language)
    vi.spyOn(VoiceRecorder, 'open').mockRejectedValue(new DOMException('no', 'NotAllowedError'))
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    client.setQueryData(meKey, { id: 'u1', email: 'a@k.example', displayName: 'Ana', role: 'employee', locale: 'en', theme: 'system' })
    const { container } = render(
      <QueryClientProvider client={client}>
        <Composer conversation={conversation} members={members} placeholder="Message" autoFocus={false} />
      </QueryClientProvider>,
    )
    fireEvent.click(container.querySelector('.composer-mic')!)
    const notice = await vi.waitFor(() => {
      const found = container.querySelector('.voice-notice')
      expect(found).not.toBeNull()
      return found!
    })
    check(notice.textContent, c)
  })
})

describe('camera blocked', () => {
  it.each(cases)('$platform, $language', async (c) => {
    where.platform = c.platform
    await i18n.changeLanguage(c.language)
    render(<CameraDialog open onClose={vi.fn()} onUse={vi.fn()} />)
    check((await screen.findByRole('alert')).textContent, c)
  })
})
