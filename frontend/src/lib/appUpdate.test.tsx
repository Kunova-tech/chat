import { act, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { UpdateBanner } from '../app/UpdateBanner'
import { useCallStore } from '../calls/callStore'
import { useAttachmentDrafts } from '../chat/attachmentDrafts'
import { useMessageStore } from '../chat/messageStore'
import { textDrafts } from '../chat/textDrafts'
import i18n from '../i18n'
import { CHECK_EVERY_MS, CHECK_ON_RETURN_AFTER_MS, hasUnsavedWork, isBusyForRestart, onNewVersion, onTakeover, RELOAD_AFTER_HIDDEN_MS, useAppUpdate, watchForUpdates } from './appUpdate'

let visibility: DocumentVisibilityState = 'visible'
const setVisibility = (next: DocumentVisibilityState) => {
  visibility = next
  document.dispatchEvent(new Event('visibilitychange'))
}

describe('app updates', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('zh')
    visibility = 'visible'
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => visibility })
    useAppUpdate.setState({ ready: false })
    useMessageStore.setState({ pending: {} })
    useAttachmentDrafts.setState({ byConversation: {} })
    textDrafts.clear()
  })
  afterEach(() => vi.useRealTimers())

  it('reloads once the window has been hidden for a minute, not right away', () => {
    vi.useFakeTimers()
    const reload = vi.fn()
    onNewVersion(reload)
    vi.advanceTimersByTime(RELOAD_AFTER_HIDDEN_MS * 3)
    expect(reload).not.toHaveBeenCalled()
    expect(useAppUpdate.getState().ready).toBe(true)
    // 手机上选照片：页面切走一下就回来，不能刷新
    setVisibility('hidden')
    vi.advanceTimersByTime(RELOAD_AFTER_HIDDEN_MS - 1000)
    setVisibility('visible')
    vi.advanceTimersByTime(RELOAD_AFTER_HIDDEN_MS * 2)
    expect(reload).not.toHaveBeenCalled()
    setVisibility('hidden')
    vi.advanceTimersByTime(RELOAD_AFTER_HIDDEN_MS)
    expect(reload).toHaveBeenCalledTimes(1)
    vi.advanceTimersByTime(RELOAD_AFTER_HIDDEN_MS * 3)
    expect(reload).toHaveBeenCalledTimes(1)
  })

  it('reloads after a minute when the window was already hidden', () => {
    vi.useFakeTimers()
    const reload = vi.fn()
    setVisibility('hidden')
    onNewVersion(reload)
    expect(reload).not.toHaveBeenCalled()
    vi.advanceTimersByTime(RELOAD_AFTER_HIDDEN_MS)
    expect(reload).toHaveBeenCalledTimes(1)
  })

  it('keeps a half-typed message: no reload even when hidden', () => {
    vi.useFakeTimers()
    const reload = vi.fn()
    textDrafts.set('c1', '写到一半')
    setVisibility('hidden')
    onNewVersion(reload)
    vi.advanceTimersByTime(RELOAD_AFTER_HIDDEN_MS * 3)
    expect(reload).not.toHaveBeenCalled()
    setVisibility('visible')
  })

  it('never cuts off a call or an open dialog; reloads after they are over', () => {
    vi.useFakeTimers()
    const reload = vi.fn()
    useCallStore.setState({ current: { joinInfo: { callId: 'k' } as never, minimized: true } })
    setVisibility('hidden')
    onNewVersion(reload)
    vi.advanceTimersByTime(RELOAD_AFTER_HIDDEN_MS * 3)
    expect(reload).not.toHaveBeenCalled()
    useCallStore.setState({ current: null })
    const dialog = document.createElement('dialog')
    dialog.setAttribute('open', '')
    document.body.append(dialog)
    vi.advanceTimersByTime(RELOAD_AFTER_HIDDEN_MS)
    expect(reload).not.toHaveBeenCalled()
    dialog.remove()
    vi.advanceTimersByTime(RELOAD_AFTER_HIDDEN_MS)
    expect(reload).toHaveBeenCalledTimes(1)
  })

  it('counts unsent messages and files as work that a reload would lose', () => {
    expect(hasUnsavedWork()).toBe(false)
    textDrafts.set('c1', '   ')
    expect(hasUnsavedWork()).toBe(false)
    useAttachmentDrafts.setState({ byConversation: { c1: [{ key: 'k' } as never] } })
    expect(hasUnsavedWork()).toBe(true)
    useAttachmentDrafts.setState({ byConversation: { c1: [] } })
    useMessageStore.setState({ pending: { c1: [{ clientMsgId: 'x' } as never] } })
    expect(hasUnsavedWork()).toBe(true)
  })

  it('stays quiet when a deploy did not change the page itself', async () => {
    const page = (...files: string[]) => files.map((f) => (f.endsWith('.css') ? `<link rel="stylesheet" href="${f}">` : `<script type="module" src="${f}"></script>`)).join('')
    const live = (html: string) => vi.stubGlobal('fetch', vi.fn(async () => new Response(html)))
    document.head.innerHTML = page('/assets/index-a.js', '/assets/index-a.css', '/assets/AdminPage-a.css')
    const notify = vi.fn()
    live(page('/assets/index-a.js', '/assets/index-a.css'))
    await onTakeover(notify)
    expect(notify).not.toHaveBeenCalled()
    live(page('/assets/index-a.js', '/assets/index-b.css'))
    await onTakeover(notify)
    expect(notify).toHaveBeenCalledTimes(1)
    vi.stubGlobal('fetch', vi.fn(async () => Promise.reject(new Error('offline'))))
    await onTakeover(notify)
    expect(notify).toHaveBeenCalledTimes(2)
    document.head.innerHTML = ''
    vi.unstubAllGlobals()
  })

  it('asks for a new version on a timer and when the window comes back after a while', () => {
    vi.useFakeTimers()
    let now = 0
    const check = vi.fn()
    const stop = watchForUpdates(check, () => now)

    vi.advanceTimersByTime(CHECK_EVERY_MS)
    expect(check).toHaveBeenCalledTimes(1)

    // 刚问过：回到前台不再问
    now = 1_000
    setVisibility('hidden')
    setVisibility('visible')
    expect(check).toHaveBeenCalledTimes(1)

    // 离上次问过了一阵子：回到前台问一次
    now = 1_000 + CHECK_ON_RETURN_AFTER_MS + CHECK_EVERY_MS
    setVisibility('hidden')
    setVisibility('visible')
    expect(check).toHaveBeenCalledTimes(2)
    stop()
  })

  it('shows a banner with a refresh button once a new version is ready', () => {
    render(<UpdateBanner />)
    expect(screen.queryByRole('status')).toBeNull()
    act(() => useAppUpdate.setState({ ready: true }))
    expect(screen.getByRole('status')).toHaveTextContent('有新版本了。')
    expect(screen.getByRole('button', { name: '刷新' })).toBeInTheDocument()
  })
})


describe('isBusyForRestart', () => {
  it('ignores half-typed text (kept on this device) but waits for messages that are not sent yet', () => {
    textDrafts.set('c1', 'half')
    expect(hasUnsavedWork()).toBe(true)
    expect(isBusyForRestart()).toBe(false)
    useMessageStore.setState({ pending: { c1: [{}] } } as never)
    expect(isBusyForRestart()).toBe(true)
    useMessageStore.setState({ pending: {} })
    textDrafts.delete('c1')
  })
})
