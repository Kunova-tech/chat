import { QueryClient } from '@tanstack/react-query'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { fetchMessages } from '../api/conversations'
import { useMessageStore } from './messageStore'
import { loadLatest, warmConversation } from './sync'
import { conversationInPath, teamInPath, warmFromAddress } from './useWarmConversation'
import { api } from '../api/client'

vi.mock('../api/conversations', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../api/conversations')>()),
  fetchMessages: vi.fn(),
}))

vi.mock('../api/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../api/client')>()),
  api: vi.fn(),
}))

const ID = '0b7c9d2e-1f3a-4b5c-8d6e-7f8091a2b3c4'
const empty = { messages: [], hasMore: false, syncSeq: 5, clearedSeq: 0, hiddenIds: [] }

afterEach(() => {
  vi.mocked(fetchMessages).mockReset()
  vi.mocked(api).mockReset()
  useMessageStore.getState().reset()
})

describe('点了通知：地址里一有会话就先拉消息', () => {
  it('认得出聊天、频道、动态里的会话地址', () => {
    expect(conversationInPath(`/chat/c/${ID}`)).toBe(ID)
    expect(conversationInPath(`/t/${ID.replace('0b', '1b')}/c/${ID}`)).toBe(ID)
    expect(conversationInPath(`/activity/c/${ID}`)).toBe(ID)
    expect(conversationInPath(`/chat/c/${ID}/info`)).toBe(ID)
  })

  it('别的地址不算', () => {
    expect(conversationInPath('/chat')).toBeNull()
    expect(conversationInPath(`/files/chats/${ID}`)).toBeNull()
    expect(conversationInPath(`/platform/c/${ID}`)).toBeNull()
    expect(conversationInPath('/chat/c/not-an-id')).toBeNull()
  })

  it('提前拉和打开会话时拉的是同一个请求，第一页只拉一次', async () => {
    let answer!: (page: typeof empty) => void
    vi.mocked(fetchMessages).mockImplementation((_id, query) =>
      query?.after === undefined ? new Promise((resolve) => (answer = resolve)) : Promise.resolve(empty),
    )
    warmConversation(ID)
    const opened = loadLatest(ID)
    answer(empty)
    await opened
    const firstPages = vi.mocked(fetchMessages).mock.calls.filter(([, q]) => q?.after === undefined)
    expect(firstPages).toHaveLength(1)
    expect(useMessageStore.getState().byConversation[ID]?.loaded).toBe(true)
  })

  it('拉不到（没权限、不存在）不报错，打开会话时再拉一次', async () => {
    vi.mocked(fetchMessages).mockRejectedValueOnce(new Error('404')).mockResolvedValue(empty)
    warmConversation(ID)
    await vi.waitFor(() => expect(fetchMessages).toHaveBeenCalledTimes(1))
    await Promise.resolve()
    await loadLatest(ID)
    expect(useMessageStore.getState().byConversation[ID]?.loaded).toBe(true)
  })
})

describe('一打开就在会话地址上：和「我是谁」同时拉消息和会话列表', () => {
  const TEAM = ID.replace('0b', '1b')

  it('认得出频道地址里的团队，聊天是 null', () => {
    expect(teamInPath(`/t/${TEAM}/c/${ID}`)).toBe(TEAM)
    expect(teamInPath(`/activity/t/${TEAM}/c/${ID}`)).toBe(TEAM)
    expect(teamInPath(`/chat/c/${ID}`)).toBeNull()
    expect(teamInPath(`/activity/c/${ID}`)).toBeNull()
  })

  it('聊天地址：拉消息和聊天列表', async () => {
    vi.mocked(fetchMessages).mockResolvedValue(empty)
    vi.mocked(api).mockResolvedValue([])
    const client = new QueryClient()
    warmFromAddress(client, `/chat/c/${ID}`)
    expect(fetchMessages).toHaveBeenCalledTimes(1)
    expect(api).toHaveBeenCalledWith('/api/chats')
    await vi.waitFor(() => expect(client.getQueryData(['chats'])).toEqual([]))
  })

  it('频道地址拉那个团队的会话列表和成员（名字、头像）；别的地址什么也不拉', async () => {
    vi.mocked(fetchMessages).mockResolvedValue(empty)
    vi.mocked(api).mockResolvedValue([])
    const client = new QueryClient()
    warmFromAddress(client, `/t/${TEAM}/c/${ID}`)
    expect(api).toHaveBeenCalledWith(`/api/teams/${TEAM}/conversations`)
    expect(api).toHaveBeenCalledWith(`/api/teams/${TEAM}/members`)
    await vi.waitFor(() => expect(client.getQueryData(['teams', TEAM, 'members'])).toEqual([]))
    vi.mocked(api).mockClear()
    vi.mocked(fetchMessages).mockClear()
    warmFromAddress(new QueryClient(), '/chat')
    expect(api).not.toHaveBeenCalled()
    expect(fetchMessages).not.toHaveBeenCalled()
  })

  it('列表拉不到（还没登录）不留下出错状态，会话页挂上后重新拉', async () => {
    vi.mocked(fetchMessages).mockResolvedValue(empty)
    vi.mocked(api).mockRejectedValue(new Error('401'))
    const client = new QueryClient()
    warmFromAddress(client, `/chat/c/${ID}`)
    await vi.waitFor(() => expect(api).toHaveBeenCalled())
    await vi.waitFor(() => expect(client.getQueryState(['chats'])).toBeUndefined())
  })
})
