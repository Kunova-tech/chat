import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, fireEvent, render as rtlRender, screen, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { stubViewport } from '../test/media'
import type { JoinInfo } from '../api/types'
import type { CallParticipant, LiveKitRoom } from './useLiveKitRoom'

const room = vi.hoisted(() => ({ value: null as unknown as LiveKitRoom }))
const shell = vi.hoisted(() => ({ callStarted: vi.fn(), callEnded: vi.fn(), setSpeaker: undefined as undefined | ((o: { on: boolean }) => void) }))
vi.mock('./useLiveKitRoom', () => ({ useLiveKitRoom: () => room.value }))
vi.mock('../api/calls', () => ({ startCall: vi.fn(), joinCall: vi.fn(), declineCall: vi.fn(), leaveCall: vi.fn(), leaveCallOnUnload: vi.fn() }))
vi.mock('../api/users', () => ({ usePeople: () => ({ data: [] }) }))
vi.mock('../native/bridge', () => ({ native: shell, isNativeApp: false }))

import { leaveCallOnUnload } from '../api/calls'
import { useCallStore } from './callStore'
import { CallView } from './CallView'

// 顶上的会话名要用缓存里的「我」和聊天列表：先放好，不去请求服务器
function render(ui: ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } })
  client.setQueryData(['me'], { id: 'me', displayName: 'Me' })
  client.setQueryData(['chats'], [{ id: 'c1', type: 'group', name: '项目组', teamId: null, memberIds: ['me', 'u2'] }])
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>
  return rtlRender(ui, { wrapper })
}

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
    beautySupported: false,
    beautyOn: false,
    beautySlow: false,
    toggleBeauty: vi.fn(),
    devices: vi.fn(async (kind: string) =>
      kind === 'audioinput'
        ? [{ id: 'default', label: 'Default' }, { id: 'array', label: '' }]
        : [{ id: 'speakers', label: 'Speakers' }, { id: 'headset', label: 'Headset' }],
    ),
    activeDevice: vi.fn((kind: string) => (kind === 'audioinput' ? 'default' : 'headset')),
    switchDevice: vi.fn(),
    routeSpeaker: vi.fn(async () => false),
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

  // 2026-12 改版草图：顶上会话名和「几人在会里」，三人以上自己在右下角小画面，名字旁边有麦克风状态
  it('three or more: the chat name and head count on top, others in the grid, me in the corner, mic state by the name', () => {
    room.value = fakeRoom([person('me', { isLocal: true }), person('u2', { micOn: false }), person('u3', { micOn: true })])
    const { container } = render(<CallView />)
    expect(container.querySelector('.call-top-name')).toHaveTextContent('项目组')
    expect(container.querySelector('.call-top-status')).toHaveTextContent('3 people in the call')
    expect(container.querySelector('.call-pip [data-user="me"]')).toBeTruthy()
    expect(container.querySelectorAll('.call-grid > [data-user]').length).toBe(2)
    expect(container.querySelector('[data-user="u2"] .call-tile-mic.is-off')).toBeTruthy()
    expect(container.querySelector('[data-user="u3"] .call-tile-mic.is-off')).toBeNull()
  })

  it('shows at most 9 video tiles, the rest only as avatars', () => {
    const people = Array.from({ length: 12 }, (_, i) => person(`u${i}`, { isLocal: i === 0, videoTrack: track() }))
    room.value = fakeRoom(people)
    const { container } = render(<CallView />)
    expect(container.querySelectorAll('[data-user]').length).toBe(12)
    expect(container.querySelectorAll('video').length).toBe(9)
  })

  it('shows the avatar until the first frame of the video arrives', () => {
    room.value = fakeRoom([person('me', { isLocal: true }), person('u2', { videoTrack: track() }), person('u3')])
    const { container } = render(<CallView />)
    const tile = container.querySelector('[data-user="u2"]')!
    expect(tile.querySelector('.call-tile-avatar')).toBeTruthy()
    expect(tile.querySelector('video.is-waiting')).toBeTruthy()
    fireEvent.loadedData(tile.querySelector('video')!)
    expect(tile.querySelector('.call-tile-avatar')).toBeNull()
    expect(tile.querySelector('video.is-waiting')).toBeNull()
    expect(container.querySelector('[data-user="u3"] .call-tile-avatar')).toBeTruthy()
  })

  it('a shared screen takes the main spot', () => {
    room.value = fakeRoom([person('me', { isLocal: true }), person('u2'), person('u3', { screenTrack: track() })])
    const { container } = render(<CallView />)
    expect(container.querySelector('.call-main [data-screen="u3"]')).toBeTruthy()
  })

  it('one to one: click my small picture to swap, click again to swap back', () => {
    room.value = fakeRoom([person('me', { isLocal: true, videoTrack: track() }), person('u2', { videoTrack: track() })])
    const { container } = render(<CallView />)
    fireEvent.click(screen.getByRole('button', { name: 'Enlarge You' }))
    expect(container.querySelector('.call-main [data-user="me"]')).toBeTruthy()
    expect(container.querySelector('.call-pip [data-user="u2"]')).toBeTruthy()
    // 再点小画面（现在是对方）换回来
    fireEvent.click(screen.getByRole('button', { name: 'Enlarge Person u2' }))
    expect(container.querySelector('.call-main [data-user="u2"]')).toBeTruthy()
    expect(container.querySelector('.call-pip [data-user="me"]')).toBeTruthy()
  })

  it('three or more: click someone to fill the stage, click the big picture (or press Enter) to go back to the grid', () => {
    room.value = fakeRoom([person('me', { isLocal: true }), person('u2'), person('u3')])
    const { container } = render(<CallView />)
    fireEvent.click(screen.getByRole('button', { name: 'Enlarge Person u3' }))
    expect(container.querySelector('.call-main [data-user="u3"]')).toBeTruthy()
    expect(container.querySelector('.call-pip [data-user="me"]')).toBeTruthy()
    expect(container.querySelector('[data-user="u2"]')).toBeNull()
    fireEvent.keyDown(screen.getByRole('button', { name: 'Restore the layout' }), { key: 'Enter' })
    expect(container.querySelectorAll('.call-grid > [data-user]').length).toBe(2)
  })

  it('the big picture shows the whole frame when a phone held upright is in a wide box; the small one still fills', () => {
    room.value = fakeRoom([person('me', { isLocal: true, videoTrack: track() }), person('u2', { videoTrack: track() })])
    const { container } = render(<CallView />)
    const size = (el: Element, video: [number, number], box: [number, number]) => {
      Object.defineProperty(el, 'videoWidth', { value: video[0], configurable: true })
      Object.defineProperty(el, 'videoHeight', { value: video[1], configurable: true })
      Object.defineProperty(el, 'clientWidth', { value: box[0], configurable: true })
      Object.defineProperty(el, 'clientHeight', { value: box[1], configurable: true })
      fireEvent(el, new Event('resize'))
    }
    const big = container.querySelector('.call-main video')!
    const small = container.querySelector('.call-pip video')!
    size(big, [720, 1280], [1960, 970])
    size(small, [720, 1280], [280, 370])
    expect(big).toHaveClass('is-contain')
    expect(small).not.toHaveClass('is-contain')
    // 对方把手机横过来：又铺满
    size(big, [1280, 720], [1960, 970])
    expect(big).not.toHaveClass('is-contain')
  })

  it('a shared screen: the tiles are not clickable', () => {
    room.value = fakeRoom([person('me', { isLocal: true }), person('u2'), person('u3', { screenTrack: track() })])
    render(<CallView />)
    expect(screen.queryByRole('button', { name: /Enlarge/ })).toBeNull()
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

  it('beauty button: only when the browser can do it, only with the camera on, lights up when on', () => {
    room.value = fakeRoom([person('me', { isLocal: true }), person('u2')])
    const { unmount } = render(<CallView />)
    expect(screen.queryByRole('button', { name: /beauty filter/ })).toBeNull()
    unmount()

    room.value = fakeRoom([person('me', { isLocal: true }), person('u2')], { beautySupported: true })
    const off = render(<CallView />)
    expect(screen.getByRole('button', { name: 'Turn on beauty filter' })).toBeDisabled()
    off.unmount()

    const r = fakeRoom([person('me', { isLocal: true }), person('u2')], { beautySupported: true, camOn: true, beautyOn: true })
    room.value = r
    render(<CallView />)
    const button = screen.getByRole('button', { name: 'Turn off beauty filter' })
    expect(button).toHaveClass('is-on')
    fireEvent.click(button)
    expect(r.toggleBeauty).toHaveBeenCalled()
  })

  it('says so when the device was too slow for the beauty filter', () => {
    room.value = fakeRoom([person('me', { isLocal: true }), person('u2')], { beautySupported: true, beautySlow: true })
    render(<CallView />)
    expect(screen.getByText(/too slow for the beauty filter/)).toBeInTheDocument()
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

  it('computer: Minimize sits in the bottom row with the other buttons, not at the top (away from the window buttons)', () => {
    room.value = fakeRoom([person('me', { isLocal: true }), person('u2')])
    const { container } = render(<CallView />)
    const button = screen.getByRole('button', { name: 'Minimize' })
    expect(container.querySelector('.call-controls')?.contains(button)).toBe(true)
    expect(container.querySelector('.call-top button')).toBeNull()
  })

  it('phone: Minimize stays at the top right', () => {
    stubViewport(true)
    room.value = fakeRoom([person('me', { isLocal: true }), person('u2')])
    const { container } = render(<CallView />)
    expect(container.querySelector('.call-top')?.contains(screen.getByRole('button', { name: 'Minimize' }))).toBe(true)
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

  it('earpiece / speaker switch only when the Android shell can do it; video calls start on the speaker', async () => {
    room.value = fakeRoom([person('me', { isLocal: true }), person('u2')])
    const first = render(<CallView />)
    expect(screen.queryByRole('button', { name: 'Speaker' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Earpiece' })).toBeNull()
    first.unmount()

    const setSpeaker = vi.fn()
    shell.setSpeaker = setSpeaker
    const { container } = render(<CallView />)
    // 按钮写着现在是哪种：扩音亮起来，点一下变成听筒
    const button = screen.getByRole('button', { name: 'Speaker' })
    await waitFor(() => expect(setSpeaker).toHaveBeenLastCalledWith({ on: true }))
    expect(button.classList.contains('is-on')).toBe(true)
    fireEvent.click(button)
    await waitFor(() => expect(setSpeaker).toHaveBeenLastCalledWith({ on: false }))
    expect(screen.getByRole('button', { name: 'Earpiece' }).classList.contains('is-on')).toBe(false)
    expect(container.querySelector('.call-controls')?.textContent).toContain('Earpiece')
  })

  it('every control has its name written under it', () => {
    room.value = fakeRoom([person('me', { isLocal: true }), person('u2')])
    const { container } = render(<CallView />)
    const labels = [...container.querySelectorAll('.call-control-label')].map((l) => l.textContent)
    expect(labels).toEqual(['Mute', 'Turn camera on', 'Share screen', 'Audio devices', 'Minimize', 'Hang up'])
  })

  it('computer: pick the microphone and where the sound comes out', async () => {
    const r = fakeRoom([person('me', { isLocal: true }), person('u2')])
    room.value = r
    render(<CallView />)
    fireEvent.click(screen.getByRole('button', { name: 'Audio devices' }))
    const mic = await screen.findByRole('combobox', { name: 'Microphone' })
    const out = screen.getByRole('combobox', { name: 'Sound output' })
    // 浏览器没给名字的设备按顺序叫「麦克风 2」
    expect([...mic.querySelectorAll('option')].map((o) => o.textContent)).toEqual(['Default', 'Microphone 2'])
    expect((mic as HTMLSelectElement).value).toBe('default')
    expect((out as HTMLSelectElement).value).toBe('headset')
    fireEvent.change(mic, { target: { value: 'array' } })
    expect(r.switchDevice).toHaveBeenCalledWith('audioinput', 'array')
    fireEvent.change(out, { target: { value: 'speakers' } })
    expect(r.switchDevice).toHaveBeenCalledWith('audiooutput', 'speakers')
    // Esc 收起来
    fireEvent.keyDown(mic, { key: 'Escape' })
    await waitFor(() => expect(screen.queryByRole('combobox', { name: 'Microphone' })).toBeNull())
  })

  it('no sound output choice when the browser cannot switch it', async () => {
    room.value = fakeRoom([person('me', { isLocal: true }), person('u2')], {
      devices: vi.fn(async (kind: string) => (kind === 'audioinput' ? [{ id: 'default', label: 'Default' }] : [])),
    })
    render(<CallView />)
    fireEvent.click(screen.getByRole('button', { name: 'Audio devices' }))
    await screen.findByRole('combobox', { name: 'Microphone' })
    expect(screen.queryByRole('combobox', { name: 'Sound output' })).toBeNull()
  })

  it('phone shell has no device picker', () => {
    stubViewport(true)
    room.value = fakeRoom([person('me', { isLocal: true }), person('u2')])
    render(<CallView />)
    expect(screen.queryByRole('button', { name: 'Audio devices' })).toBeNull()
  })

  it('when the browser can route it, the switch uses that and leaves the shell alone', async () => {
    const setSpeaker = vi.fn()
    shell.setSpeaker = setSpeaker
    const routeSpeaker = vi.fn(async () => true)
    useCallStore.setState({ current: { joinInfo: joinInfo('voice'), minimized: false } })
    room.value = fakeRoom([person('me', { isLocal: true }), person('u2')], { routeSpeaker })
    render(<CallView />)
    await waitFor(() => expect(routeSpeaker).toHaveBeenCalledWith(false))
    fireEvent.click(screen.getByRole('button', { name: 'Earpiece' }))
    await waitFor(() => expect(routeSpeaker).toHaveBeenLastCalledWith(true))
    expect(screen.getByRole('button', { name: 'Speaker' })).toBeTruthy()
    expect(setSpeaker).not.toHaveBeenCalled()
  })

  it('voice calls start on the earpiece', async () => {
    const setSpeaker = vi.fn()
    shell.setSpeaker = setSpeaker
    useCallStore.setState({ current: { joinInfo: joinInfo('voice'), minimized: false } })
    room.value = fakeRoom([person('me', { isLocal: true }), person('u2')])
    render(<CallView />)
    expect(screen.getByRole('button', { name: 'Earpiece' })).toBeTruthy()
    // 一开始就真的切到听筒（浏览器切不了时由外壳切），按钮状态和声音从哪儿出来对得上
    await waitFor(() => expect(setSpeaker).toHaveBeenLastCalledWith({ on: false }))
  })

  describe('the other person loses the network in a direct call', () => {
    const text = 'The other person lost connection. Reconnecting…'
    const me = person('me', { isLocal: true })
    beforeEach(() => vi.useFakeTimers())
    afterEach(() => vi.useRealTimers())
    const open = (direct: boolean, first: CallParticipant[]) => {
      useCallStore.setState({ current: { joinInfo: { ...joinInfo('voice'), direct }, minimized: false } })
      room.value = fakeRoom(first)
      const view = render(<CallView />)
      const now = (people: CallParticipant[], over: Partial<LiveKitRoom> = {}) => {
        room.value = fakeRoom(people, over)
        view.rerender(<CallView />)
      }
      const wait = (ms: number) => act(() => void vi.advanceTimersByTime(ms))
      return { now, wait }
    }

    it('says so after a moment, and stops when he is back; a short blip shows nothing', () => {
      const { now, wait } = open(true, [me, person('u2')])
      now([me])
      wait(1000)
      expect(screen.queryByText(text)).toBeNull()
      expect(screen.queryByText('Waiting for others to join…')).toBeNull()
      wait(600)
      expect(screen.getByRole('status')).toHaveTextContent(text)
      now([me, person('u2')])
      expect(screen.queryByText(text)).toBeNull()
    })

    it('also while LiveKit still keeps him in the room, and in the small window', () => {
      const { now, wait } = open(true, [me, person('u2')])
      now([me, person('u2', { lost: true })])
      wait(1600)
      expect(screen.getByText(text)).toBeTruthy()
      act(() => useCallStore.getState().setMinimized(true))
      expect(screen.getByText(text)).toBeTruthy()
    })

    it('not before he has joined, not when I am the one reconnecting, not in groups', () => {
      const first = open(true, [me])
      first.wait(5000)
      expect(screen.getByText('Waiting for others to join…')).toBeTruthy()
      first.now([me, person('u2')])
      first.now([me], { state: 'reconnecting' })
      first.wait(5000)
      expect(screen.queryByText(text)).toBeNull()
      cleanup()
      const group = open(false, [me, person('u2')])
      group.now([me])
      group.wait(5000)
      expect(screen.queryByText(text)).toBeNull()
    })
  })

  it('closing or refreshing the page tells the server I left', () => {
    room.value = fakeRoom([person('me', { isLocal: true }), person('u2')])
    render(<CallView />)
    window.dispatchEvent(new Event('pagehide'))
    expect(leaveCallOnUnload).toHaveBeenCalledWith('k1')
  })
})
