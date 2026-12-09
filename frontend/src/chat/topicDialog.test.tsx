import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import i18n from '../i18n'
import type { Conversation } from '../api/types'
import { seenText } from '../test/emojiText'
import { useRecentEmoji } from './recentEmoji'
import { TopicDialog } from './topics'

const channel = { id: 'c1', teamId: 't1', type: 'channel', name: 'AIOS' } as Conversation

function renderDialog() {
  const client = new QueryClient()
  const router = createMemoryRouter([
    { path: '*', element: <TopicDialog channel={channel} open onClose={() => undefined} /> },
  ])
  render(
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  )
}

describe('TopicDialog icon', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('zh')
    useRecentEmoji.setState({ list: ['🎉', '❤️'] })
    vi.stubGlobal('fetch', vi.fn(async () => new Response(null, { status: 500 })))
  })

  it('picks an icon, then changes it to another one', async () => {
    renderDialog()
    const pick = () => screen.getByRole('button', { name: '选话题图标', hidden: true })
    fireEvent.click(pick())
    fireEvent.click(within(screen.getByRole('region', { name: '最近用过', hidden: true })).getByRole('button', { name: '❤️', hidden: true }))
    expect(seenText(pick())).toBe('❤️')

    // 再打开面板换一个
    fireEvent.click(pick())
    const animals = await screen.findByRole('region', { name: '动物和自然', hidden: true })
    fireEvent.click(within(animals).getByRole('button', { name: '🐼', hidden: true }))
    await waitFor(() => expect(seenText(pick())).toBe('🐼'))
  })
})
