import { act, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import i18n from '../i18n'
import { ConnectionBanner } from './ConnectionBanner'
import { useConnection } from './realtime'

describe('connection banner', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('zh')
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
    act(() => useConnection.setState({ status: 'connecting' }))
  })

  const text = () => screen.queryByText(/连接断开了/)

  it('lost connection: shown after 2 seconds, gone once back', () => {
    act(() => useConnection.setState({ status: 'online' }))
    render(<ConnectionBanner />)
    act(() => useConnection.setState({ status: 'offline' }))
    expect(text()).toBeNull()
    act(() => vi.advanceTimersByTime(2100))
    expect(text()).not.toBeNull()
    act(() => useConnection.setState({ status: 'online' }))
    expect(text()).toBeNull()
  })

  it('never connected (opened without network, showing the saved chats): shown after a few seconds too', () => {
    act(() => useConnection.setState({ status: 'connecting' }))
    render(<ConnectionBanner />)
    act(() => vi.advanceTimersByTime(2100))
    // 平时一秒内就连上了：这时候还不提示
    expect(text()).toBeNull()
    act(() => vi.advanceTimersByTime(4000))
    expect(text()).not.toBeNull()
  })
})
