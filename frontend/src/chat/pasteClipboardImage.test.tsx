import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { meKey } from '../api/account'
import type { Conversation } from '../api/types'
import i18n from '../i18n'
import type { ChatNativeBridge } from '../native/bridge'
import { stubViewport } from '../test/media'
import { useAttachmentDrafts } from './attachmentDrafts'
import { useCopiedImage } from './copiedImage'
import type { MemberMap } from './names'

// 安卓输入框剪贴板里只有图片时长按不给「粘贴」：App 里输入框上方给「粘贴剪贴板里的图片」，手机浏览器「+」里有「粘贴图片」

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
vi.mock('../api/files', async (original) => ({
  ...(await original<typeof import('../api/files')>()),
  uploadFile: vi.fn(() => new Promise(() => {})),
}))

const { Composer } = await import('./Composer')

const me = { id: 'u1', email: 'a@k.example', displayName: 'Ana', role: 'employee', locale: 'en', theme: 'system' }
const members: MemberMap = new Map([
  ['u1', { displayName: 'Ana', avatarUrl: null }],
  ['u2', { displayName: 'Wang', avatarUrl: null }],
])
const conversation = { id: 'c1', teamId: null, type: 'dm', memberIds: ['u1', 'u2'], postPolicy: 'everyone' } as unknown as Conversation

function setup() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  client.setQueryData(meKey, me)
  return render(
    <QueryClientProvider client={client}>
      <Composer conversation={conversation} members={members} placeholder="Message Wang" autoFocus={false} />
    </QueryClientProvider>,
  )
}

/** 0.13.0 起的外壳：剪贴板里有一张 stamp 时复制的图（内容是 "abc"） */
function app(clip: { image: boolean; stamp: number }, take: Awaited<ReturnType<NonNullable<ChatNativeBridge['takeClipboardImage']>>>) {
  const bridge = {
    getInfo: async () => ({ version: '0.13.0', versionCode: 1300, platform: 'android' as const, pushProvider: 'none' as const, dev: false }),
    setTheme: async () => {},
    clipboardImage: vi.fn(async () => clip),
    takeClipboardImage: vi.fn(async () => take),
    readClipboardFile: vi.fn(async ({ offset }: { offset: number }) => ({ base64: offset === 0 ? btoa('abc') : '' })),
  }
  shell.current = bridge
  return bridge
}

const drafts = () => useAttachmentDrafts.getState().byConversation.c1 ?? []

beforeEach(async () => {
  await i18n.changeLanguage('en')
  stubViewport(true)
  localStorage.clear()
  useCopiedImage.setState({ image: null })
  useAttachmentDrafts.setState({ byConversation: {}, queued: {} })
  HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) {
    this.setAttribute('open', '')
  }
  HTMLDialogElement.prototype.close = function (this: HTMLDialogElement) {
    this.removeAttribute('open')
    this.dispatchEvent(new Event('close'))
  }
  URL.createObjectURL = vi.fn(() => 'blob:preview')
  URL.revokeObjectURL = vi.fn()
})

afterEach(() => {
  shell.current = undefined
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('in the Android app', () => {
  it('offers an image copied in another app and reads it only when tapped', async () => {
    const bridge = app({ image: true, stamp: 111 }, { found: true, id: 'x', name: 'photo.jpg', type: 'image/jpeg', size: 3 })
    setup()
    const bar = await screen.findByRole('button', { name: 'Paste the image on your clipboard' })
    // 只看了有没有，没读内容（读内容安卓会弹「已粘贴」）
    expect(bridge.takeClipboardImage).not.toHaveBeenCalled()

    fireEvent.click(bar)
    await waitFor(() => expect(drafts()).toHaveLength(1))
    expect(drafts()[0]).toMatchObject({ name: 'photo.jpg', type: 'image/jpeg', size: 3 })
    expect(screen.queryByRole('button', { name: 'Paste the image on your clipboard' })).toBeNull()
  })

  it('does not offer the same image again once pasted or dismissed', async () => {
    app({ image: true, stamp: 222 }, { found: false })
    const first = setup()
    fireEvent.click(await screen.findByRole('button', { name: 'Don’t paste' }))
    expect(screen.queryByRole('button', { name: 'Paste the image on your clipboard' })).toBeNull()
    first.unmount()

    setup()
    // 再问一次也是那一张：不再出来
    await waitFor(() => expect(shell.current?.clipboardImage).toHaveBeenCalledTimes(2))
    expect(screen.queryByRole('button', { name: 'Paste the image on your clipboard' })).toBeNull()
  })

  it('says so when the image cannot be read or is too big', async () => {
    app({ image: true, stamp: 333 }, { found: false })
    const view = setup()
    fireEvent.click(await screen.findByRole('button', { name: 'Paste the image on your clipboard' }))
    expect(await screen.findByRole('button', { name: 'Can’t read this image anymore. Try copying it again.' })).toBeInTheDocument()
    view.unmount()

    app({ image: true, stamp: 334 }, { found: false, tooLarge: true })
    setup()
    fireEvent.click(await screen.findByRole('button', { name: 'Paste the image on your clipboard' }))
    expect(await screen.findByRole('button', { name: 'The image is too big to paste (over 25 MB).' })).toBeInTheDocument()
    expect(drafts()).toHaveLength(0)
  })

  it('shows nothing when the clipboard has no image', async () => {
    const bridge = app({ image: false, stamp: 444 }, { found: false })
    setup()
    await waitFor(() => expect(bridge.clipboardImage).toHaveBeenCalled())
    expect(screen.queryByRole('button', { name: 'Paste the image on your clipboard' })).toBeNull()
  })
})

describe('in a phone browser', () => {
  const plus = () => screen.getByRole('button', { name: 'Add files' })
  const pasteTile = async () => {
    fireEvent.click(plus())
    return within(await screen.findByRole('dialog', { name: 'Add files' })).getByRole('button', { name: 'Paste image' })
  }

  it('reads an image from the clipboard from the + menu', async () => {
    const png = new Blob(['abc'], { type: 'image/png' })
    vi.stubGlobal('navigator', {
      ...navigator,
      clipboard: { read: vi.fn(async () => [{ types: ['text/html', 'image/png'], getType: async () => png }]) },
    })
    setup()
    fireEvent.click(await pasteTile())
    await waitFor(() => expect(drafts()).toHaveLength(1))
    expect(drafts()[0]).toMatchObject({ name: 'image.png', type: 'image/png' })
  })

  it('says when there is no image, or the browser would not let it read', async () => {
    const read = vi.fn(async () => [{ types: ['text/plain'], getType: async () => new Blob(['hi']) }])
    vi.stubGlobal('navigator', { ...navigator, clipboard: { read } })
    setup()
    fireEvent.click(await pasteTile())
    expect(await screen.findByText('There’s no image on your clipboard.')).toBeInTheDocument()

    read.mockRejectedValueOnce(new DOMException('no', 'NotAllowedError'))
    fireEvent.click(await pasteTile())
    expect(await screen.findByText(/didn’t allow reading the clipboard/)).toBeInTheDocument()
  })

  it('has no Paste image tile when the browser cannot read the clipboard', async () => {
    vi.stubGlobal('navigator', { ...navigator, clipboard: undefined })
    setup()
    fireEvent.click(plus())
    const menu = await screen.findByRole('dialog', { name: 'Add files' })
    expect(within(menu).queryByRole('button', { name: 'Paste image' })).toBeNull()
  })
})
