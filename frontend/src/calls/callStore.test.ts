import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { JoinInfo } from '../api/types'

vi.mock('../api/calls', () => ({
  startCall: vi.fn(),
  joinCall: vi.fn(),
  declineCall: vi.fn(async () => undefined),
  leaveCall: vi.fn(async () => undefined),
  ringingCalls: vi.fn(async () => []),
}))

import { declineCall, joinCall, leaveCall, ringingCalls, startCall } from '../api/calls'
import { LOCAL_RING_TIMEOUT_MS, livekitUrlFor, resetCalls, tokenExpired, useCallStore } from './callStore'

const info = (callId: string): JoinInfo => ({
  callId,
  conversationId: 'c1',
  kind: 'voice',
  livekitUrl: 'ws://localhost:7880',
  token: 't',
})
const ringing = (callId: string) => ({ callId, conversationId: 'c1', kind: 'voice' as const, callerId: 'u2' })

beforeEach(() => {
  useCallStore.setState({ incoming: null, current: null, accepting: null })
  vi.clearAllMocks()
})

describe('callStore', () => {
  it('catchUpRingingRingsTheNewestCallStillRingingForMe', async () => {
    vi.mocked(ringingCalls).mockResolvedValue([{ ...ringing('b'), quiet: true }, { ...ringing('a'), quiet: false }])
    await useCallStore.getState().catchUpRinging()
    expect(useCallStore.getState().incoming).toEqual({ ...ringing('b'), quiet: true })
  })

  it('catchUpRingingLeavesARingingOrOngoingCallAlone', async () => {
    vi.mocked(ringingCalls).mockResolvedValue([{ ...ringing('b'), quiet: false }])
    useCallStore.getState().ring(ringing('a'))
    await useCallStore.getState().catchUpRinging()
    expect(useCallStore.getState().incoming?.callId).toBe('a')

    useCallStore.setState({ incoming: null, current: { joinInfo: info('c'), minimized: false } })
    await useCallStore.getState().catchUpRinging()
    expect(useCallStore.getState().incoming).toBeNull()
  })

  it('catchUpRingingIgnoresNetworkErrors', async () => {
    vi.mocked(ringingCalls).mockRejectedValue(new Error('offline'))
    await useCallStore.getState().catchUpRinging()
    expect(useCallStore.getState().incoming).toBeNull()
  })

  it('anAnswerThatComesBackAfterSigningOutDoesNotOpenTheCall', async () => {
    let finish: (joinInfo: JoinInfo) => void = () => undefined
    vi.mocked(joinCall).mockReturnValue(new Promise((r) => (finish = r)))
    const accepting = useCallStore.getState().accept('a')
    resetCalls()
    finish(info('a'))
    await accepting
    expect(useCallStore.getState()).toMatchObject({ current: null, incoming: null, accepting: null })
  })

  /** 先不回答的 join：用通话 id 手动放行 */
  function heldJoins() {
    const finish: Record<string, () => void> = {}
    vi.mocked(joinCall).mockImplementation((id) => new Promise((r) => (finish[id] = () => r(info(id)))))
    return finish
  }

  it('aCallThatEndedWhileAnsweringDoesNotOpen', async () => {
    const finish = heldJoins()
    const accepting = useCallStore.getState().accept('a')
    useCallStore.getState().ended('a')
    finish.a()
    await accepting
    expect(useCallStore.getState()).toMatchObject({ current: null, accepting: null })
    // 以后再接同一个通话（在别的设备上接过、又换回来）照常
    const again = useCallStore.getState().accept('a')
    finish.a()
    await again
    expect(useCallStore.getState().current?.joinInfo.callId).toBe('a')
  })

  it('answeringTwoCallsKeepsTheLastOneAndLeavesTheOther', async () => {
    const finish = heldJoins()
    const first = useCallStore.getState().accept('a')
    const second = useCallStore.getState().accept('b')
    finish.b()
    await second
    finish.a()
    await first
    expect(useCallStore.getState()).toMatchObject({ current: { joinInfo: { callId: 'b' } }, accepting: null })
    expect(leaveCall).toHaveBeenCalledTimes(1)
    expect(leaveCall).toHaveBeenCalledWith('a')
  })

  it('theEarlierAnswerComingFirstDoesNotTakeOverEither', async () => {
    const finish = heldJoins()
    const first = useCallStore.getState().accept('a')
    const second = useCallStore.getState().accept('b')
    finish.a()
    await first
    expect(useCallStore.getState()).toMatchObject({ current: null, accepting: 'b' })
    finish.b()
    await second
    expect(useCallStore.getState().current?.joinInfo.callId).toBe('b')
  })

  it('anOldListOfRingingCallsDoesNotRingAgainWhatAlreadyStopped', async () => {
    let answer: (list: Awaited<ReturnType<typeof ringingCalls>>) => void = () => undefined
    vi.mocked(ringingCalls).mockReturnValue(new Promise((r) => (answer = r)))
    const looking = useCallStore.getState().catchUpRinging()
    useCallStore.getState().stopRinging('a')
    answer([{ ...ringing('a'), quiet: false }, { ...ringing('b'), quiet: false }])
    await looking
    expect(useCallStore.getState().incoming?.callId).toBe('b')
  })

  it('declinedWhileLookingDoesNotRingAgain', async () => {
    let answer: (list: Awaited<ReturnType<typeof ringingCalls>>) => void = () => undefined
    vi.mocked(ringingCalls).mockReturnValue(new Promise((r) => (answer = r)))
    useCallStore.getState().ring(ringing('a'))
    const looking = useCallStore.getState().catchUpRinging()
    await useCallStore.getState().decline()
    answer([{ ...ringing('a'), quiet: false }])
    await looking
    expect(useCallStore.getState().incoming).toBeNull()
  })

  it('ringSetsIncoming', () => {
    useCallStore.getState().ring(ringing('a'))
    expect(useCallStore.getState().incoming).toEqual(ringing('a'))
  })

  it('stopRingingClearsOnlyMatchingCall', () => {
    useCallStore.getState().ring(ringing('a'))
    useCallStore.getState().stopRinging('b')
    expect(useCallStore.getState().incoming?.callId).toBe('a')
    useCallStore.getState().stopRinging('a')
    expect(useCallStore.getState().incoming).toBeNull()
  })

  it('ringingStopsLocallyAfterTimeoutWhenStopEventWasMissed', () => {
    vi.useFakeTimers()
    try {
      useCallStore.getState().ring(ringing('a'))
      vi.advanceTimersByTime(LOCAL_RING_TIMEOUT_MS - 1000)
      expect(useCallStore.getState().incoming?.callId).toBe('a')
      vi.advanceTimersByTime(1000)
      expect(useCallStore.getState().incoming).toBeNull()
    } finally {
      vi.useRealTimers()
    }
  })

  it('localRingTimeoutOnlyClearsItsOwnCall', () => {
    vi.useFakeTimers()
    try {
      useCallStore.getState().ring(ringing('a'))
      vi.advanceTimersByTime(30_000)
      useCallStore.getState().stopRinging('a')
      useCallStore.getState().ring(ringing('b'))
      vi.advanceTimersByTime(LOCAL_RING_TIMEOUT_MS - 1000)
      expect(useCallStore.getState().incoming?.callId).toBe('b')
      vi.advanceTimersByTime(1000)
      expect(useCallStore.getState().incoming).toBeNull()
    } finally {
      vi.useRealTimers()
    }
  })

  it('clearIncomingHidesThePromptWithoutDeclining', () => {
    useCallStore.getState().ring(ringing('a'))
    useCallStore.getState().clearIncoming()
    expect(useCallStore.getState().incoming).toBeNull()
    expect(declineCall).not.toHaveBeenCalled()
  })

  it('acceptJoinsAndClearsIncoming', async () => {
    vi.mocked(joinCall).mockResolvedValue(info('a'))
    useCallStore.getState().ring(ringing('a'))
    await useCallStore.getState().accept()
    expect(joinCall).toHaveBeenCalledWith('a')
    expect(useCallStore.getState().incoming).toBeNull()
    expect(useCallStore.getState().current).toEqual({ joinInfo: info('a'), minimized: false })
  })

  it('acceptTwiceJoinsOnce', async () => {
    vi.mocked(joinCall).mockResolvedValue(info('a'))
    useCallStore.getState().ring(ringing('a'))
    await Promise.all([useCallStore.getState().accept(), useCallStore.getState().accept()])
    await useCallStore.getState().accept()
    expect(joinCall).toHaveBeenCalledTimes(1)
  })

  it('acceptByIdWithoutRingingJoinsThatCallOnce', async () => {
    // 安卓 App 冷启动：外壳的「接听」比 call.ringing 先到
    vi.mocked(joinCall).mockResolvedValue(info('a'))
    await Promise.all([useCallStore.getState().accept('a'), useCallStore.getState().accept('a')])
    await useCallStore.getState().accept('a')
    expect(joinCall).toHaveBeenCalledTimes(1)
    expect(joinCall).toHaveBeenCalledWith('a')
    expect(useCallStore.getState().current?.joinInfo.callId).toBe('a')
  })

  it('acceptByIdMatchingTheRingingCallJoinsOnceAndStopsRinging', async () => {
    vi.mocked(joinCall).mockResolvedValue(info('a'))
    useCallStore.getState().ring(ringing('a'))
    await Promise.all([useCallStore.getState().accept('a'), useCallStore.getState().accept()])
    expect(joinCall).toHaveBeenCalledTimes(1)
    expect(useCallStore.getState().incoming).toBeNull()
  })

  it('acceptByIdLeavesAnotherRingingCallAlone', async () => {
    vi.mocked(joinCall).mockResolvedValue(info('a'))
    useCallStore.getState().ring(ringing('b'))
    await useCallStore.getState().accept('a')
    expect(joinCall).toHaveBeenCalledWith('a')
    expect(useCallStore.getState().incoming?.callId).toBe('b')
  })

  it('ringForACallBeingAcceptedOrJoinedIsIgnored', async () => {
    let resolve: (value: JoinInfo) => void = () => undefined
    vi.mocked(joinCall).mockReturnValue(new Promise((r) => (resolve = r)))
    const accepting = useCallStore.getState().accept('a')
    // call.ringing 晚到：已经在接了，不再弹来电
    useCallStore.getState().ring(ringing('a'))
    expect(useCallStore.getState().incoming).toBeNull()
    resolve(info('a'))
    await accepting
    useCallStore.getState().ring(ringing('a'))
    expect(useCallStore.getState().incoming).toBeNull()
  })

  it('declineCallsApiAndClears', async () => {
    useCallStore.getState().ring(ringing('a'))
    await useCallStore.getState().decline()
    expect(declineCall).toHaveBeenCalledWith('a')
    expect(useCallStore.getState().incoming).toBeNull()
  })

  it('ringWhileInCallKeepsCurrent', () => {
    useCallStore.setState({ current: { joinInfo: info('x'), minimized: false } })
    useCallStore.getState().ring(ringing('a'))
    expect(useCallStore.getState().incoming?.callId).toBe('a')
    expect(useCallStore.getState().current?.joinInfo.callId).toBe('x')
  })

  it('acceptWhileInCallHangsUpFirst', async () => {
    vi.mocked(joinCall).mockResolvedValue(info('a'))
    useCallStore.setState({ current: { joinInfo: info('x'), minimized: true } })
    useCallStore.getState().ring(ringing('a'))
    await useCallStore.getState().accept()
    expect(leaveCall).toHaveBeenCalledWith('x')
    expect(useCallStore.getState().current?.joinInfo.callId).toBe('a')
  })

  it('startSetsCurrentAndHangUpClears', async () => {
    vi.mocked(startCall).mockResolvedValue(info('s'))
    await useCallStore.getState().start('c1', 'voice')
    expect(startCall).toHaveBeenCalledWith('c1', 'voice')
    expect(useCallStore.getState().current?.joinInfo.callId).toBe('s')
    useCallStore.getState().setMinimized(true)
    expect(useCallStore.getState().current?.minimized).toBe(true)
    await useCallStore.getState().hangUp()
    expect(leaveCall).toHaveBeenCalledWith('s')
    expect(useCallStore.getState().current).toBeNull()
  })

  it('failedAcceptKeepsNothingStuck', async () => {
    vi.mocked(joinCall).mockRejectedValue(new Error('410'))
    useCallStore.getState().ring(ringing('a'))
    await useCallStore.getState().accept()
    expect(useCallStore.getState().incoming).toBeNull()
    expect(useCallStore.getState().current).toBeNull()
  })

  it('livekitUrlForSwapsLocalhost', () => {
    expect(livekitUrlFor('ws://localhost:7880', '10.0.2.2')).toBe('ws://10.0.2.2:7880')
    expect(livekitUrlFor('ws://127.0.0.1:7880', '192.168.50.17')).toBe('ws://192.168.50.17:7880')
    expect(livekitUrlFor('ws://localhost:7880', 'localhost')).toBe('ws://localhost:7880')
    expect(livekitUrlFor('wss://rtc.example.com', '10.0.2.2')).toBe('wss://rtc.example.com')
  })

  it('endedClearsOnlyThatCallWithoutLeaving', () => {
    useCallStore.setState({ current: { joinInfo: info('a'), minimized: true } })
    useCallStore.getState().ended('other')
    expect(useCallStore.getState().current?.joinInfo.callId).toBe('a')
    useCallStore.getState().ended('a')
    expect(useCallStore.getState().current).toBeNull()
    expect(leaveCall).not.toHaveBeenCalled()
  })

  it('rejoinSwapsTheTicketAndKeepsMinimized', async () => {
    useCallStore.setState({ current: { joinInfo: info('a'), minimized: true } })
    vi.mocked(joinCall).mockResolvedValue({ ...info('a'), token: 'fresh' })
    await useCallStore.getState().rejoin()
    expect(joinCall).toHaveBeenCalledWith('a')
    expect(useCallStore.getState().current).toEqual({ joinInfo: { ...info('a'), token: 'fresh' }, minimized: true })
  })

  it('tokenExpiredReadsTheJwtExp', () => {
    const jwt = (exp: number) => `x.${btoa(JSON.stringify({ exp })).replace(/=+$/, '')}.y`
    expect(tokenExpired(jwt(1000), 999_000)).toBe(false)
    expect(tokenExpired(jwt(1000), 1_000_000)).toBe(true)
    expect(tokenExpired('not-a-jwt')).toBe(false)
  })
})
