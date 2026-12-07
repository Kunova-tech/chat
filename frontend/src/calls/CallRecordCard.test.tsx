import { fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { CallInfo } from '../api/types'
import i18n from '../i18n'

vi.mock('../api/calls', () => ({ startCall: vi.fn(), joinCall: vi.fn(), declineCall: vi.fn(), leaveCall: vi.fn() }))

import { useCallStore } from './callStore'
import { CallRecordCard, recordText } from './CallRecordCard'

const t = i18n.t.bind(i18n)
const call = (over: Partial<CallInfo> = {}): CallInfo => ({
  callId: 'k1',
  kind: 'voice',
  callerId: 'caller',
  answered: true,
  endReason: 'completed',
  durationSeconds: 12 * 60 + 20,
  participantCount: 2,
  ...over,
})

beforeEach(() => {
  vi.stubGlobal('isSecureContext', true)
  useCallStore.setState({ incoming: null, current: null, accepting: null })
})

describe('recordText', () => {
  it('an answered dm shows the length to both sides', () => {
    expect(recordText(call(), 'caller', t, 'dm')).toBe('Voice call · 12 min')
    expect(recordText(call(), 'callee', t, 'dm')).toBe('Voice call · 12 min')
    expect(recordText(call({ kind: 'video' }), 'callee', t, 'dm')).toBe('Video call · 12 min')
  })

  it('an unanswered dm: missed for the callee, no answer or declined for the caller', () => {
    const missed = call({ answered: false, endReason: 'missed', durationSeconds: 0 })
    expect(recordText(missed, 'callee', t, 'dm')).toBe('Missed call')
    expect(recordText(missed, 'caller', t, 'dm')).toBe('No answer')
    const declined = call({ answered: false, endReason: 'declined', durationSeconds: 0 })
    expect(recordText(declined, 'caller', t, 'dm')).toBe('Declined')
    expect(recordText(declined, 'callee', t, 'dm')).toBe('Missed call')
    const cancelled = call({ answered: false, endReason: 'cancelled', durationSeconds: 0 })
    expect(recordText(cancelled, 'caller', t, 'dm')).toBe('No answer')
    expect(recordText(cancelled, 'callee', t, 'dm')).toBe('Missed call')
  })

  it('a group call someone answered shows the length to everyone; nobody answered is no answer for the caller', () => {
    expect(recordText(call({ participantCount: 3 }), 'someone', t, 'group')).toBe('Voice call · 12 min')
    const declined = call({ answered: false, endReason: 'declined', durationSeconds: 0 })
    expect(recordText(declined, 'caller', t, 'group')).toBe('No answer')
    expect(recordText(declined, 'someone', t, 'group')).toBe('Missed call')
  })

  it('a meeting shows length and how many joined, under a minute is spelled out', () => {
    const meeting = call({ kind: 'meeting', durationSeconds: 45 * 60, participantCount: 5 })
    expect(recordText(meeting, 'anyone', t, 'channel')).toBe('Meeting · 45 min · 5 joined')
    expect(recordText(call({ durationSeconds: 40 }), 'caller', t, 'dm')).toBe('Voice call · Under a minute')
  })
})

describe('CallRecordCard', () => {
  it('clicking a dm card calls back with the same kind', () => {
    const start = vi.fn(async () => undefined)
    useCallStore.setState({ start })
    render(<CallRecordCard call={call({ kind: 'video' })} conversationId="c1" conversationType="dm" meId="callee" />)
    fireEvent.click(screen.getByRole('button', { name: /Video call · 12 min/ }))
    expect(start).toHaveBeenCalledWith('c1', 'video')
  })

  it('clicking a group card starts the same kind of call', () => {
    const start = vi.fn(async () => undefined)
    useCallStore.setState({ start })
    render(<CallRecordCard call={call()} conversationId="g1" conversationType="group" meId="x" />)
    fireEvent.click(screen.getByRole('button', { name: /Voice call/ }))
    expect(start).toHaveBeenCalledWith('g1', 'voice')
  })

  it('clicking a meeting card starts a new meeting', () => {
    const start = vi.fn(async () => undefined)
    useCallStore.setState({ start })
    const meeting = call({ kind: 'meeting', durationSeconds: 45 * 60, participantCount: 5 })
    render(<CallRecordCard call={meeting} conversationId="ch1" conversationType="channel" meId="x" />)
    fireEvent.click(screen.getByRole('button', { name: /Meeting · 45 min/ }))
    expect(start).toHaveBeenCalledWith('ch1', 'voice')
  })
})
