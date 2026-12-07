import { act, fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ActiveCall, Conversation } from '../api/types'

const active = vi.hoisted(() => ({ data: null as ActiveCall | null }))
vi.mock('../api/calls', () => ({
  startCall: vi.fn(),
  joinCall: vi.fn(),
  declineCall: vi.fn(),
  leaveCall: vi.fn(),
  useActiveCall: () => ({ data: active.data }),
}))

import { useCallStore } from './callStore'
import { ActiveCallBar } from './ActiveCallBar'
import { CallButtons } from './CallButtons'

const convo = (type: Conversation['type'], id = 'c1') => ({ id, type, teamId: type === 'channel' ? 't1' : null }) as Conversation
const ongoing = (participantIds: string[], kind: ActiveCall['kind'] = 'voice'): ActiveCall => ({
  callId: 'k1',
  conversationId: 'c1',
  kind,
  startedBy: 'u2',
  startedAt: '2026-12-07T08:00:00Z',
  participantIds,
})

beforeEach(() => {
  active.data = null
  vi.stubGlobal('isSecureContext', true)
  useCallStore.setState({ incoming: null, current: null, accepting: null })
})

describe('CallButtons', () => {
  it('a dm or group has voice and video buttons that start that kind of call', async () => {
    const start = vi.fn(async () => undefined)
    useCallStore.setState({ start })
    render(<CallButtons conversation={convo('dm')} />)
    expect(screen.queryByRole('button', { name: 'Meet' })).toBeNull()
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Video call' })))
    expect(start).toHaveBeenCalledWith('c1', 'video')
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Voice call' })))
    expect(start).toHaveBeenCalledWith('c1', 'voice')
  })

  it('a group has the same two buttons', () => {
    render(<CallButtons conversation={convo('group')} />)
    expect(screen.getByRole('button', { name: 'Voice call' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Video call' })).toBeTruthy()
  })

  it('a channel only has Meet', () => {
    render(<CallButtons conversation={convo('channel')} />)
    expect(screen.getByRole('button', { name: 'Meet' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Voice call' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Video call' })).toBeNull()
  })

  it('turns into Join while the conversation has a call going on', () => {
    const start = vi.fn(async () => undefined)
    useCallStore.setState({ start })
    active.data = ongoing(['u2'], 'video')
    render(<CallButtons conversation={convo('dm')} />)
    expect(screen.queryByRole('button', { name: 'Voice call' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Join' }))
    expect(start).toHaveBeenCalledWith('c1', 'video')
  })

  it('in an announcement channel a member gets no Meet, but can still join a running meeting', () => {
    const start = vi.fn(async () => undefined)
    useCallStore.setState({ start })
    const { rerender } = render(<CallButtons conversation={convo('channel')} canStart={false} />)
    expect(screen.queryByRole('button', { name: 'Meet' })).toBeNull()
    active.data = ongoing(['u2'], 'meeting')
    rerender(<CallButtons conversation={convo('channel')} canStart={false} />)
    fireEvent.click(screen.getByRole('button', { name: 'Join' }))
    expect(start).toHaveBeenCalledWith('c1', 'voice')
  })

  it('on an insecure address shows how to fix it instead of starting', () => {
    const start = vi.fn(async () => undefined)
    useCallStore.setState({ start })
    vi.stubGlobal('isSecureContext', false)
    render(<CallButtons conversation={convo('dm')} />)
    fireEvent.click(screen.getByRole('button', { name: 'Voice call' }))
    expect(start).not.toHaveBeenCalled()
    expect(screen.getByRole('alert').textContent).toMatch(/https or localhost/)
  })
})

describe('ActiveCallBar', () => {
  it('shows how many are in the call and a Join button when I am not in it', () => {
    active.data = ongoing(['u2', 'u3'])
    render(<ActiveCallBar conversation={convo('group')} meId="u1" />)
    expect(screen.getByText(/In call · 2 people/)).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Join' })).toBeTruthy()
  })

  it('says Meeting now in a channel', () => {
    active.data = ongoing(['u2', 'u3', 'u4'])
    render(<ActiveCallBar conversation={convo('channel')} meId="u1" />)
    expect(screen.getByText(/Meeting now · 3 people/)).toBeTruthy()
  })

  it('is hidden when I am already in the call or there is none', () => {
    active.data = ongoing(['u1', 'u2'])
    const { container, rerender } = render(<ActiveCallBar conversation={convo('dm')} meId="u1" />)
    expect(container.textContent).toBe('')
    active.data = null
    rerender(<ActiveCallBar conversation={convo('dm')} meId="u1" />)
    expect(container.textContent).toBe('')
  })
})
