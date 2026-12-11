import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, fireEvent, render as rtlRender, screen, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { JoinInfo } from '../api/types'
import type { NativeCallEvent } from '../native/bridge'
import { stubViewport } from '../test/media'

// 安卓 App 0.5.0 起：通话交给外壳的原生画面，网页只留顶上一条「通话中」

const shell = vi.hoisted(() => {
  const listeners: ((event: NativeCallEvent) => void)[] = []
  return {
    listeners,
    getInfo: async () => ({ version: '0.5.0', versionCode: 500, platform: 'android', pushProvider: 'none', dev: false, nativeCall: true }),
    openNativeCall: vi.fn(async () => {}),
    updateNativeCall: vi.fn(async () => {}),
    nativeCallToken: vi.fn(async () => {}),
    showNativeCall: vi.fn(async () => {}),
    closeNativeCall: vi.fn(async () => {}),
    callStarted: vi.fn(),
    callEnded: vi.fn(),
    addListener: vi.fn((event: string, cb: (event: NativeCallEvent) => void) => {
      if (event === 'nativeCall') listeners.push(cb)
      return { remove: () => listeners.splice(listeners.indexOf(cb), 1) }
    }),
  }
})
const webRoom = vi.hoisted(() => ({ used: false }))
vi.mock('./useLiveKitRoom', () => ({
  useLiveKitRoom: () => {
    webRoom.used = true
    return { state: 'connecting', participants: [], micOn: true, camOn: false, sharing: false, error: null, mediaError: null,
      toggleMic() {}, toggleCam() {}, switchCamera() {}, toggleShare() {}, devices: async () => [], activeDevice: () => undefined,
      switchDevice() {}, routeSpeaker: async () => false, leave() {}, retry() {} }
  },
}))
const api = vi.hoisted(() => ({ joinCall: vi.fn(), leaveCall: vi.fn(async () => {}) }))
vi.mock('../api/calls', () => ({ startCall: vi.fn(), joinCall: api.joinCall, declineCall: vi.fn(), leaveCall: api.leaveCall }))
vi.mock('../api/users', () => ({
  usePeople: (ids: string[]) => ({
    data: ids.length ? ids.map((id) => ({ id, displayName: `Person ${id}`, avatarUrl: `/api/users/${id}/avatar`, department: null })) : undefined,
  }),
}))
vi.mock('../native/bridge', () => ({ native: shell, isNativeApp: true }))

const { useCallStore } = await import('./callStore')
const { CallView } = await import('./CallView')

function render(ui: ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } })
  client.setQueryData(['me'], { id: 'me', displayName: 'Me' })
  client.setQueryData(['chats'], [{ id: 'c1', type: 'group', name: '项目组', teamId: null, memberIds: ['me', 'u2'] }])
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>
  return rtlRender(ui, { wrapper })
}

const joinInfo = (over: Partial<JoinInfo> = {}): JoinInfo => ({
  callId: 'k1', conversationId: 'c1', kind: 'video', livekitUrl: 'ws://localhost:7880', token: 't1', ...over,
})

const emit = (event: NativeCallEvent) => act(() => shell.listeners.forEach((cb) => cb(event)))

beforeEach(() => {
  stubViewport(true)
  vi.clearAllMocks()
  webRoom.used = false
  useCallStore.setState({ incoming: null, accepting: null, current: { joinInfo: joinInfo(), minimized: false } })
})

afterEach(() => {
  useCallStore.setState({ current: null })
})

describe('native call screen in the Android app', () => {
  it('hands the call to the shell and only shows the strip', async () => {
    render(<CallView />)
    await waitFor(() => expect(shell.openNativeCall).toHaveBeenCalled())
    expect(shell.openNativeCall).toHaveBeenCalledWith(expect.objectContaining({
      callId: 'k1', conversationId: 'c1', kind: 'video', token: 't1', title: '项目组', lang: expect.any(String),
    }))
    expect(webRoom.used).toBe(false)
    expect(shell.callStarted).not.toHaveBeenCalled()
    const strip = screen.getByRole('button', { name: /00:00/ })
    fireEvent.click(strip)
    expect(shell.showNativeCall).toHaveBeenCalled()
  })

  it('a meeting starts like a voice call (camera off)', async () => {
    useCallStore.setState({ current: { joinInfo: joinInfo({ kind: 'meeting' }), minimized: false } })
    render(<CallView />)
    await waitFor(() => expect(shell.openNativeCall).toHaveBeenCalledWith(expect.objectContaining({ kind: 'voice' })))
  })

  it('looks up who is in the room and tells the shell', async () => {
    render(<CallView />)
    await waitFor(() => expect(shell.openNativeCall).toHaveBeenCalled())
    emit({ action: 'participants', callId: 'k1', userIds: ['me', 'u2'] })
    await waitFor(() => expect(shell.updateNativeCall).toHaveBeenCalledWith(expect.objectContaining({
      callId: 'k1',
      people: expect.arrayContaining([{ id: 'u2', name: 'Person u2', avatarUrl: '/api/users/u2/avatar', dept: null }]),
    })))
  })

  it('hang up in the native screen leaves the call on the server', async () => {
    render(<CallView />)
    await waitFor(() => expect(shell.openNativeCall).toHaveBeenCalled())
    emit({ action: 'hangUp', callId: 'k1' })
    await waitFor(() => expect(api.leaveCall).toHaveBeenCalledWith('k1'))
    expect(useCallStore.getState().current).toBeNull()
  })

  it('events for another call are ignored', async () => {
    render(<CallView />)
    await waitFor(() => expect(shell.openNativeCall).toHaveBeenCalled())
    emit({ action: 'hangUp', callId: 'other' })
    expect(api.leaveCall).not.toHaveBeenCalled()
  })

  it('when the shell needs a new token, rejoins and passes it on', async () => {
    api.joinCall.mockResolvedValueOnce(joinInfo({ token: 't2' }))
    render(<CallView />)
    await waitFor(() => expect(shell.openNativeCall).toHaveBeenCalled())
    emit({ action: 'needToken', callId: 'k1' })
    await waitFor(() => expect(shell.nativeCallToken).toHaveBeenCalledWith(expect.objectContaining({ callId: 'k1', token: 't2' })))
    expect(shell.openNativeCall).toHaveBeenCalledTimes(1)
  })

  it('the call ending on the server closes the native screen', async () => {
    render(<CallView />)
    await waitFor(() => expect(shell.openNativeCall).toHaveBeenCalled())
    act(() => useCallStore.getState().ended('k1'))
    expect(shell.closeNativeCall).toHaveBeenCalledWith({ callId: 'k1' })
  })

  it('the strip counts from the first connection', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    try {
      render(<CallView />)
      await waitFor(() => expect(shell.openNativeCall).toHaveBeenCalled())
      emit({ action: 'connected', callId: 'k1' })
      await act(async () => {
        vi.advanceTimersByTime(65_000)
      })
      expect(screen.getByRole('button', { name: /01:0[56]/ })).toBeInTheDocument()
    } finally {
      vi.useRealTimers()
    }
  })
})
