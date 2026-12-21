import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render } from '@testing-library/react'
import { StrictMode, type ReactNode } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { useMessageStore } from './messageStore'
import { useRealtime } from './useRealtime'

vi.mock('./realtime', () => ({ startRealtime: vi.fn(), stopRealtime: vi.fn(), reportAway: vi.fn() }))
vi.mock('../lib/activity', () => ({ watchActivity: () => () => {} }))

function Shell() {
  useRealtime()
  return null
}

describe('useRealtime', () => {
  it('unmounting (also the extra unmount React does in development) leaves the loaded messages alone', () => {
    const client = new QueryClient()
    client.setQueryData(['me'], { id: 'u1' })
    useMessageStore.getState().merge('c1', [], { loaded: true, hasOlder: false, syncSeq: 5 })
    const wrap = (node: ReactNode) => (
      <StrictMode>
        <QueryClientProvider client={client}>{node}</QueryClientProvider>
      </StrictMode>
    )
    const view = render(wrap(<Shell />))
    expect(useMessageStore.getState().byConversation.c1?.loaded).toBe(true)
    view.unmount()
    expect(useMessageStore.getState().byConversation.c1?.loaded).toBe(true)
    useMessageStore.getState().resetMessages()
  })
})
