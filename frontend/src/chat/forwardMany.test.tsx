import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '../api/client'
import i18n from '../i18n'

const api = vi.hoisted(() => ({ forwardMessage: vi.fn() }))
vi.mock('../api/conversations', async (original) => ({ ...(await original<typeof import('../api/conversations')>()), ...api }))
vi.mock('./sendTargets', () => ({
  useSendTargets: () => ({
    me: { id: 'u1' }, chatPeople: new Map(), loading: false,
    targets: ['设计', '产品'].map((name, i) => ({ conversation: { id: `c${i + 1}`, type: 'channel', name, memberIds: [] }, title: name, place: null })),
  }),
}))

import { ForwardDialog } from './ForwardDialog'

const messages = [1, 2, 3].map((n) => ({ id: `m${n}`, seq: n }))
const asked = () => api.forwardMessage.mock.calls.map(([id, targets]) => `${id}→${targets.join(',')}`)
const click = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }))

function open() {
  const onClose = vi.fn()
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ForwardDialog messages={messages} onClose={onClose} />
    </QueryClientProvider>,
  )
  click('设计')
  return onClose
}

beforeEach(async () => {
  await i18n.changeLanguage('zh')
  HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) {
    this.setAttribute('open', '')
  }
  api.forwardMessage.mockReset().mockResolvedValue({ messages: [] })
})

describe('forwarding several messages', () => {
  it('after one fails, trying again sends only the rest, with the same batch', async () => {
    api.forwardMessage.mockResolvedValueOnce({}).mockRejectedValueOnce(new ApiError(503, 'unknown'))
    const onClose = open()
    click('转发（1）')
    expect(await screen.findByRole('status')).toHaveTextContent('已发出 1 条，还有 2 条没发')
    expect(onClose).not.toHaveBeenCalled()
    click('转发（1）')
    await waitFor(() => expect(onClose).toHaveBeenCalledWith(1))
    expect(asked()).toEqual(['m1→c1', 'm2→c1', 'm2→c1', 'm3→c1'])
    expect(new Set(api.forwardMessage.mock.calls.map((c) => c[2])).size).toBe(1)
  })

  it('a chat added before trying again gets all of them, the first one only what it misses', async () => {
    api.forwardMessage.mockResolvedValueOnce({}).mockRejectedValueOnce(new ApiError(503, 'unknown'))
    const onClose = open()
    click('转发（1）')
    await screen.findByRole('status')
    click('产品')
    click('转发（2）')
    await waitFor(() => expect(onClose).toHaveBeenCalledWith(2))
    expect(asked().slice(2)).toEqual(['m1→c2', 'm2→c1,c2', 'm3→c1,c2'])
  })

  it('cancelling stops after the one being sent and says how far it got', async () => {
    let answer: () => void = () => undefined
    api.forwardMessage.mockImplementationOnce(() => new Promise<void>((r) => (answer = r)))
    const onClose = open()
    click('转发（1）')
    await waitFor(() => expect(asked()).toEqual(['m1→c1']))
    click('取消')
    expect(onClose).not.toHaveBeenCalled()
    expect(screen.getByRole('status')).toHaveTextContent('正在停下')
    await act(async () => answer())
    expect(await screen.findByText(/已发出 1 条，还有 2 条没发/)).toBeInTheDocument()
    expect(asked()).toEqual(['m1→c1'])
    click('取消')
    expect(onClose).toHaveBeenCalledWith(0)
  })

  it('a second cancel closes without waiting, and nothing more goes out', async () => {
    let answer: () => void = () => undefined
    api.forwardMessage.mockImplementationOnce(() => new Promise<void>((r) => (answer = r)))
    const onClose = open()
    click('转发（1）')
    await waitFor(() => expect(asked()).toHaveLength(1))
    click('取消')
    click('不等了，关闭')
    expect(onClose).toHaveBeenCalledWith(0)
    await act(async () => answer())
    expect(asked()).toHaveLength(1)
  })
})
