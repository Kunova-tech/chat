import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, fireEvent, render, screen } from '@testing-library/react'

import { beforeEach, describe, expect, it, vi } from 'vitest'

const native = vi.hoisted(() => ({ isNativeApp: false }))
vi.mock('../native/bridge', () => ({
  get isNativeApp() {
    return native.isNativeApp
  },
  native: undefined,
}))
const shell = vi.hoisted(() => ({
  desktop: undefined as undefined | { ringing: () => void; stopRinging: () => void },
}))
vi.mock('../desktop/bridge', () => ({
  get desktop() {
    return shell.desktop
  },
}))
vi.mock('./ringtone', () => ({ startRingtone: vi.fn(), stopRingtone: vi.fn() }))
vi.mock('../api/calls', () => ({ startCall: vi.fn(), joinCall: vi.fn(), declineCall: vi.fn(), leaveCall: vi.fn() }))

import { startRingtone, stopRingtone } from './ringtone'
import { useCallStore } from './callStore'
import { IncomingCall } from './IncomingCall'

function show() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  client.setQueryData(['users', 'ids', 'u2'], [{ id: 'u2', displayName: 'Hong Soon', email: 'h@x.com', avatarUrl: null, active: true }])
  return render(
    <QueryClientProvider client={client}>
      <IncomingCall />
    </QueryClientProvider>,
  )
}

const setVisibility = (state: 'visible' | 'hidden') =>
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state })

beforeEach(() => {
  native.isNativeApp = false
  shell.desktop = undefined
  vi.spyOn(document, 'hasFocus').mockReturnValue(true)
  setVisibility('visible')
  vi.clearAllMocks()
  useCallStore.setState({ incoming: null, current: null, accepting: null })
})

const ring = () =>
  useCallStore.getState().ring({ callId: 'a', conversationId: 'c1', kind: 'voice', callerId: 'u2' })

describe('IncomingCall', () => {
  it('shows the caller and both buttons, accept calls the store', async () => {
    const accept = vi.fn(async () => undefined)
    useCallStore.setState({ accept })
    ring()
    show()
    expect(await screen.findByText(/Hong Soon/)).toBeTruthy()
    expect(screen.getByText('Voice call')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Decline' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Accept' }))
    expect(accept).toHaveBeenCalled()
    expect(startRingtone).toHaveBeenCalled()
  })

  it('renders nothing and plays no sound in the Android app while hidden', () => {
    native.isNativeApp = true
    setVisibility('hidden')
    ring()
    const { container } = show()
    expect(container.textContent).toBe('')
    expect(startRingtone).not.toHaveBeenCalled()
  })

  it('shows the busy style while in another call', async () => {
    useCallStore.setState({
      current: { joinInfo: { callId: 'x', conversationId: 'c9', kind: 'voice', livekitUrl: 'ws://a', token: 't' }, minimized: false },
    })
    ring()
    show()
    expect(await screen.findByText("You're on another call")).toBeTruthy()
  })

  it('stops the ringtone when the call stops ringing', () => {
    ring()
    const { unmount } = show()
    unmount()
    expect(stopRingtone).toHaveBeenCalled()
  })

  it('asks the desktop shell to ring once when the window is not in front, and to stop afterwards', () => {
    vi.useFakeTimers()
    try {
      shell.desktop = { ringing: vi.fn(), stopRinging: vi.fn() }
      vi.spyOn(document, 'hasFocus').mockReturnValue(false)
      ring()
      const { unmount } = show()
      expect(shell.desktop.ringing).not.toHaveBeenCalled()
      vi.advanceTimersByTime(1000)
      expect(shell.desktop.ringing).toHaveBeenCalledTimes(1)
      expect(shell.desktop.ringing).toHaveBeenCalledWith({ title: 'Hong Soon is calling', body: 'Voice call' })
      expect(shell.desktop.stopRinging).not.toHaveBeenCalled()
      unmount()
      expect(shell.desktop.stopRinging).toHaveBeenCalled()
    } finally {
      vi.useRealTimers()
    }
  })

  it('sends one generic notification when the caller name has not loaded, and never a second', () => {
    vi.useFakeTimers()
    try {
      shell.desktop = { ringing: vi.fn(), stopRinging: vi.fn() }
      vi.spyOn(document, 'hasFocus').mockReturnValue(false)
      ring()
      const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
      const view = render(
        <QueryClientProvider client={client}>
          <IncomingCall />
        </QueryClientProvider>,
      )
      vi.advanceTimersByTime(1000)
      expect(shell.desktop.ringing).toHaveBeenCalledTimes(1)
      expect(shell.desktop.ringing).toHaveBeenCalledWith({ title: 'Incoming call', body: 'Voice call' })
      act(() => {
        client.setQueryData(['users', 'ids', 'u2'], [{ id: 'u2', displayName: 'Hong Soon', email: 'h@x.com', avatarUrl: null, active: true }])
      })
      vi.advanceTimersByTime(2000)
      expect(shell.desktop.ringing).toHaveBeenCalledTimes(1)
      expect(shell.desktop.stopRinging).not.toHaveBeenCalled()
      view.unmount()
    } finally {
      vi.useRealTimers()
    }
  })

  it('does not ring the desktop shell when the window has focus', () => {
    shell.desktop = { ringing: vi.fn(), stopRinging: vi.fn() }
    ring()
    show()
    expect(shell.desktop.ringing).not.toHaveBeenCalled()
  })
})
