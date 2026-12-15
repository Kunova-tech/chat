import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, fireEvent, render, screen } from '@testing-library/react'

import { beforeEach, describe, expect, it, vi } from 'vitest'

const native = vi.hoisted(() => ({
  isNativeApp: false,
  bridge: undefined as undefined | { dismissIncomingCall: (o: { callId: string }) => Promise<void> },
  info: null as null | { callKit?: boolean },
}))
vi.mock('../native/bridge', () => ({
  get isNativeApp() {
    return native.isNativeApp
  },
  get native() {
    return native.bridge
  },
}))
vi.mock('../native/nativeInfo', () => ({ useNativeInfo: () => native.info }))
const shell = vi.hoisted(() => ({
  desktop: undefined as undefined | { ringing: () => void; stopRinging: () => void },
}))
vi.mock('../desktop/bridge', () => ({
  get desktop() {
    return shell.desktop
  },
}))
vi.mock('./ringtone', () => ({ startRingtone: vi.fn(), stopRingtone: vi.fn(), setRingCard: vi.fn() }))
vi.mock('../api/calls', () => ({ startCall: vi.fn(), joinCall: vi.fn(), declineCall: vi.fn(), leaveCall: vi.fn() }))

import { setRingCard, startRingtone, stopRingtone } from './ringtone'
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
  native.bridge = undefined
  native.info = null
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

  it('turns the lock-screen player card into the incoming call', async () => {
    ring()
    show()
    await screen.findByText(/Hong Soon/)
    expect(vi.mocked(setRingCard).mock.calls.at(-1)?.[0]).toEqual({
      title: 'Hong Soon is calling',
      subtitle: 'Voice call',
      avatarUrl: null,
    })
  })

  it('leaves the player card alone when the ringtone is off', () => {
    useCallStore.getState().ring({ callId: 'a', conversationId: 'c1', kind: 'voice', callerId: 'u2', quiet: true })
    show()
    expect(setRingCard).not.toHaveBeenCalled()
  })

  it('disables decline as well as accept while accepting', () => {
    ring()
    useCallStore.setState({ accepting: 'a' })
    show()
    expect(screen.getByRole('button', { name: 'Decline' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Accept' })).toBeDisabled()
  })

  it('opens as a modal on top of an open modal dialog, and back to a small window when it closes', async () => {
    // jsdom 没有 show / showModal / close：补上，记下用的是哪种
    const proto = HTMLDialogElement.prototype as unknown as Record<string, unknown>
    const saved = { show: proto.show, showModal: proto.showModal, close: proto.close }
    const modal = new WeakSet<HTMLDialogElement>()
    proto.show = function (this: HTMLDialogElement) {
      this.setAttribute('open', '')
    }
    proto.showModal = function (this: HTMLDialogElement) {
      modal.add(this)
      this.setAttribute('open', '')
    }
    proto.close = function (this: HTMLDialogElement) {
      modal.delete(this)
      this.removeAttribute('open')
    }
    const original = Element.prototype.matches
    const matches = vi.spyOn(Element.prototype, 'matches').mockImplementation(function (this: Element, selector: string) {
      if (selector === ':modal') return this instanceof HTMLDialogElement && modal.has(this)
      return original.call(this, selector)
    })
    const other = document.createElement('dialog')
    document.body.append(other)
    try {
      ;(other as HTMLDialogElement).showModal()
      ring()
      show()
      const prompt = screen.getByRole('alertdialog')
      expect(modal.has(prompt as HTMLDialogElement)).toBe(true)

      ;(other as HTMLDialogElement).close()
      await vi.waitFor(() => expect(modal.has(prompt as HTMLDialogElement)).toBe(false))
      expect(prompt.hasAttribute('open')).toBe(true)
    } finally {
      matches.mockRestore()
      other.remove()
      Object.assign(proto, saved)
    }
  })

  it('opens as a small non-modal window when no modal is open', () => {
    ring()
    show()
    expect(screen.getByRole('alertdialog')).toHaveAttribute('open')
  })

  it('in the iPhone app leaves ringing to CallKit and dismisses it when the call stops ringing', () => {
    const dismissIncomingCall = vi.fn(async () => undefined)
    native.isNativeApp = true
    native.bridge = { dismissIncomingCall }
    native.info = { callKit: true }
    ring()
    const { container } = show()
    expect(container.querySelector('dialog')).toBeNull()
    expect(startRingtone).not.toHaveBeenCalled()
    expect(dismissIncomingCall).not.toHaveBeenCalled()
    act(() => useCallStore.setState({ incoming: null }))
    expect(dismissIncomingCall).toHaveBeenCalledWith({ callId: 'a' })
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

  it('rings with the ringtone chosen in settings', () => {
    ring()
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    client.setQueryData(['notifications', 'settings'], { callSound: 'soft', messageSound: 'chime' })
    render(
      <QueryClientProvider client={client}>
        <IncomingCall />
      </QueryClientProvider>,
    )
    expect(vi.mocked(startRingtone).mock.calls.at(-1)?.[0]).toBe('soft')
  })

  it('stays silent but still shows the window during quiet hours', async () => {
    useCallStore.getState().ring({ callId: 'a', conversationId: 'c1', kind: 'voice', callerId: 'u2', quiet: true })
    show()
    expect(await screen.findByText(/Hong Soon/)).toBeTruthy()
    expect(vi.mocked(startRingtone).mock.calls.every(([sound]) => sound === 'off')).toBe(true)
  })

  it('says so when the browser blocks the ringtone', async () => {
    vi.mocked(startRingtone).mockImplementationOnce((_sound, handlers) => handlers?.onBlocked?.())
    ring()
    show()
    expect(await screen.findByText(/blocked the ringtone/)).toBeTruthy()
  })
})
