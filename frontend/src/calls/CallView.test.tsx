import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { stubViewport } from '../test/media'
import type { JoinInfo } from '../api/types'
import type { CallParticipant, LiveKitRoom } from './useLiveKitRoom'

const room = vi.hoisted(() => ({ value: null as unknown as LiveKitRoom }))
const shell = vi.hoisted(() => ({ callStarted: vi.fn(), callEnded: vi.fn(), setSpeaker: undefined as undefined | ((o: { on: boolean }) => void) }))
vi.mock('./useLiveKitRoom', () => ({ useLiveKitRoom: () => room.value }))
vi.mock('../api/calls', () => ({ startCall: vi.fn(), joinCall: vi.fn(), declineCall: vi.fn(), leaveCall: vi.fn() }))
vi.mock('../api/users', () => ({ usePeople: () => ({ data: [] }) }))
vi.mock('../native/bridge', () => ({ native: shell, isNativeApp: false }))

import { useCallStore } from './callStore'
import { CallView } from './CallView'

const track = () => ({ attach: vi.fn((el: HTMLMediaElement) => el), detach: vi.fn() })
const person = (userId: string, over: Partial<CallParticipant> = {}): CallParticipant => ({
  userId,
  name: `Person ${userId}`,
  speaking: false,
  isLocal: false,
  ...over,
})

function fakeRoom(participants: CallParticipant[], over: Partial<LiveKitRoom> = {}): LiveKitRoom {
  return {
    state: 'connected',
    participants,
    micOn: true,
    camOn: false,
    sharing: false,
    error: null,
    mediaError: null,
    toggleMic: vi.fn(),
    toggleCam: vi.fn(),
    switchCamera: vi.fn(),
    toggleShare: vi.fn(),
    leave: vi.fn(),
    retry: vi.fn(),
    ...over,
  }
}

const joinInfo = (kind: JoinInfo['kind'] = 'voice'): JoinInfo => ({
  callId: 'k1',
  conversationId: 'c1',
  kind,
  livekitUrl: 'ws://localhost:7880',
  token: 't',
})

beforeEach(() => {
  stubViewport(false)
  vi.clearAllMocks()
  useCallStore.setState({ incoming: null, accepting: null, current: { joinInfo: joinInfo('video'), minimized: false } })
})

afterEach(() => {
  vi.unstubAllGlobals()
  shell.setSpeaker = undefined
})

describe('CallView', () => {
  it('renders nothing when not in a call', () => {
    useCallStore.setState({ current: null })
    room.value = fakeRoom([])
    const { container } = render(<CallView />)
    expect(container.textContent).toBe('')
  })

  it('one to one: the other person big, me small; the root shows the room state', () => {
    room.value = fakeRoom([person('me', { isLocal: true, videoTrack: track() }), person('u2', { videoTrack: track() })])
    const { container } = render(<CallView />)
    expect(container.querySelector('[data-state]')?.getAttribute('data-state')).toBe('connected')
    expect(container.querySelector('.call-main [data-user="u2"]')).toBeTruthy()
    expect(container.querySelector('.call-pip [data-user="me"]')).toBeTruthy()
  })

  it('shows at most 9 video tiles, the rest only as avatars', () => {
    const people = Array.from({ length: 12 }, (_, i) => person(`u${i}`, { isLocal: i === 0, videoTrack: track() }))
    room.value = fakeRoom(people)
    const { container } = render(<CallView />)
    expect(container.querySelectorAll('[data-user]').length).toBe(12)
    expect(container.querySelectorAll('video').length).toBe(9)
  })

  it('a shared screen takes the main spot', () => {
    room.value = fakeRoom([person('me', { isLocal: true }), person('u2'), person('u3', { screenTrack: track() })])
    const { container } = render(<CallView />)
    expect(container.querySelector('.call-main [data-screen="u3"]')).toBeTruthy()
  })

  it('phone shell: switch camera, no screen sharing', () => {
    stubViewport(true)
    room.value = fakeRoom([person('me', { isLocal: true }), person('u2')])
    render(<CallView />)
    expect(screen.getByRole('button', { name: 'Switch camera' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Share screen' })).toBeNull()
  })

  it('computer: screen sharing, no switch camera', () => {
    const r = fakeRoom([person('me', { isLocal: true }), person('u2')])
    room.value = r
    render(<CallView />)
    expect(screen.queryByRole('button', { name: 'Switch camera' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Share screen' }))
    expect(r.toggleShare).toHaveBeenCalled()
  })

  it('mute and camera buttons call the room', () => {
    const r = fakeRoom([person('me', { isLocal: true }), person('u2')])
    room.value = r
    render(<CallView />)
    fireEvent.click(screen.getByRole('button', { name: 'Mute' }))
    fireEvent.click(screen.getByRole('button', { name: 'Turn camera on' }))
    expect(r.toggleMic).toHaveBeenCalled()
    expect(r.toggleCam).toHaveBeenCalled()
  })

  it('hang up leaves the room and calls hangUp', () => {
    const hangUp = vi.fn(async () => undefined)
    useCallStore.setState({ hangUp })
    const r = fakeRoom([person('me', { isLocal: true }), person('u2')])
    room.value = r
    render(<CallView />)
    fireEvent.click(screen.getByRole('button', { name: 'Hang up' }))
    expect(r.leave).toHaveBeenCalled()
    expect(hangUp).toHaveBeenCalled()
  })

  it('minimize shows the small window with In call · 00:00, clicking it goes back', () => {
    room.value = fakeRoom([person('me', { isLocal: true }), person('u2')], { state: 'connecting' })
    render(<CallView />)
    fireEvent.click(screen.getByRole('button', { name: 'Minimize' }))
    expect(useCallStore.getState().current?.minimized).toBe(true)
    expect(screen.getByText('In call · 00:00')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Back to call' }))
    expect(useCallStore.getState().current?.minimized).toBe(false)
  })

  it('minimized on the phone is a strip at the top', () => {
    stubViewport(true)
    room.value = fakeRoom([person('me', { isLocal: true }), person('u2')], { state: 'connecting' })
    useCallStore.getState().setMinimized(true)
    const { container } = render(<CallView />)
    expect(container.querySelector('.call-strip')?.textContent).toContain('In call · 00:00')
  })

  it('shows reconnecting, and failed with the error and Retry', () => {
    room.value = fakeRoom([person('me', { isLocal: true })], { state: 'reconnecting' })
    const { rerender } = render(<CallView />)
    expect(screen.getByText('Reconnecting')).toBeTruthy()
    const r = fakeRoom([person('me', { isLocal: true })], { state: 'failed', error: new Error('x') })
    room.value = r
    rerender(<CallView />)
    expect(screen.getByText("Couldn't connect")).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
    expect(r.retry).toHaveBeenCalled()
  })

  it('tells the Android shell when the call starts and ends', () => {
    room.value = fakeRoom([person('me', { isLocal: true })])
    render(<CallView />)
    expect(shell.callStarted).toHaveBeenCalledWith({ video: true })
    act(() => useCallStore.setState({ current: null }))
    expect(shell.callEnded).toHaveBeenCalled()
  })

  it('speaker button only when the Android shell can switch it; video calls start on the speaker', () => {
    room.value = fakeRoom([person('me', { isLocal: true }), person('u2')])
    const first = render(<CallView />)
    expect(screen.queryByRole('button', { name: 'Speaker' })).toBeNull()
    first.unmount()

    const setSpeaker = vi.fn()
    shell.setSpeaker = setSpeaker
    render(<CallView />)
    const button = screen.getByRole('button', { name: 'Speaker' })
    expect(setSpeaker).toHaveBeenLastCalledWith({ on: true })
    expect(button.getAttribute('aria-pressed')).toBe('true')
    fireEvent.click(button)
    expect(setSpeaker).toHaveBeenLastCalledWith({ on: false })
    expect(button.getAttribute('aria-pressed')).toBe('false')
  })

  it('voice calls start on the earpiece', () => {
    const setSpeaker = vi.fn()
    shell.setSpeaker = setSpeaker
    useCallStore.setState({ current: { joinInfo: joinInfo('voice'), minimized: false } })
    room.value = fakeRoom([person('me', { isLocal: true }), person('u2')])
    render(<CallView />)
    expect(screen.getByRole('button', { name: 'Speaker' }).getAttribute('aria-pressed')).toBe('false')
    expect(setSpeaker).not.toHaveBeenCalled()
  })
})
