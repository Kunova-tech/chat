import { render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { JoinInfo } from '../api/types'
import { CallGate } from './CallGate'
import { useCallStore } from './callStore'

// 真的通话界面要连 LiveKit：这里只看 CallGate 什么时候去拿它
vi.mock('./CallView', () => ({ CallView: () => <p>call screen</p> }))

describe('call gate', () => {
  afterEach(() => useCallStore.setState({ current: null }))

  it('loads the call screen only once there is a call', async () => {
    const { container } = render(<CallGate />)
    expect(container).toBeEmptyDOMElement()
    useCallStore.setState({ current: { joinInfo: { callId: 'c1' } as JoinInfo, minimized: false } })
    expect(await screen.findByText('call screen')).toBeInTheDocument()
  })
})
