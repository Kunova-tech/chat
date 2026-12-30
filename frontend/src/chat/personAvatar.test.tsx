import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render } from '@testing-library/react'
import { expect, it } from 'vitest'
import { meKey } from '../api/account'
import { myPresenceKey, presenceKey } from '../api/conversations'
import { PersonAvatar } from './PersonAvatar'

const show = (ui: React.ReactNode) => {
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity, retry: false } } })
  client.setQueryData(meKey, { id: 'me' })
  client.setQueryData(myPresenceKey, 'dnd')
  client.setQueryData(presenceKey, { u2: 'away' })
  return render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>).container.querySelector('.presence-dot')
}

it('别人的头像带他的状态，自己的按自己设的', () => {
  expect(show(<PersonAvatar userId="u2" name="王芳" />)).toHaveClass('is-away')
  expect(show(<PersonAvatar userId="me" name="我" />)).toHaveClass('is-dnd')
  // 不在线的是灰色的叉，不是什么都没有
  expect(show(<PersonAvatar userId="u3" name="陈晨" />)?.className).toBe('presence-dot')
})

it('停用的账号、不知道是谁的不带', () => {
  expect(show(<PersonAvatar userId="u2" name="王芳" active={false} />)).toBeNull()
  expect(show(<PersonAvatar userId={null} name="以前的成员" />)).toBeNull()
})

it('直接用 Avatar 的只有这些地方：团队、群的图标，或者状态已经画在旁边的', () => {
  const sources = import.meta.glob<string>('../**/*.tsx', { query: '?raw', import: 'default', eager: true })
  const direct = Object.entries(sources)
    .filter(([path, code]) => !path.includes('.test.') && /<Avatar\s/.test(code))
    .map(([path]) => path.replace(/^.*\//, ''))
    .sort()
  expect(direct).toEqual([
    'ActivityRow.tsx', 'AvatarEditor.tsx', 'ConversationAvatar.tsx', 'DetailsProfile.tsx', 'GroupAvatar.tsx', 'GroupInfoPage.tsx',
    'MemberGroups.tsx', 'MessageItem.tsx', 'MobileShell.tsx', 'PersonAvatar.tsx', 'PersonCard.tsx', 'PickColleaguesDialog.tsx',
    'RailMenu.tsx', 'StorageDashboard.tsx', 'TeamsTab.tsx', 'TitleBarSearch.tsx',
  ])
})
