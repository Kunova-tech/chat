import { act, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { UpdateBanner } from '../app/UpdateBanner'
import { useAttachmentDrafts } from '../chat/attachmentDrafts'
import { useMessageStore } from '../chat/messageStore'
import { textDrafts } from '../chat/textDrafts'
import i18n from '../i18n'
import { CHECK_EVERY_MS, CHECK_ON_RETURN_AFTER_MS, hasUnsavedWork, onNewVersion, useAppUpdate, watchForUpdates } from './appUpdate'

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

  it('reloads right away when nobody is looking and nothing would be lost', () => {
    const reload = vi.fn()
    setVisibility('hidden')
    onNewVersion(reload)
    expect(reload).toHaveBeenCalledTimes(1)
  })

  it('does not reload while the window is in front; reloads once it is hidden', () => {
    const reload = vi.fn()
    onNewVersion(reload)
    expect(reload).not.toHaveBeenCalled()
    expect(useAppUpdate.getState().ready).toBe(true)
    setVisibility('hidden')
    expect(reload).toHaveBeenCalledTimes(1)
    setVisibility('visible')
    setVisibility('hidden')
    expect(reload).toHaveBeenCalledTimes(1)
  })

  it('keeps a half-typed message: no reload even when hidden', () => {
    const reload = vi.fn()
    textDrafts.set('c1', '写到一半')
    setVisibility('hidden')
    onNewVersion(reload)
    expect(reload).not.toHaveBeenCalled()
    expect(useAppUpdate.getState().ready).toBe(true)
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

