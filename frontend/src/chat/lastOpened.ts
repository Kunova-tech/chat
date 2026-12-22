import { readStored, writeStored } from '../lib/storage'

/** 记住上次打开的会话：聊天记一个，每个团队各记一个。下次进来直接打开它（teamId 是 null 时是聊天） */
const key = (teamId: string | null) => `chat:last:${teamId ?? 'chats'}`

export const lastOpened = (teamId: string | null) => readStored(key(teamId))

export const rememberOpened = (teamId: string | null, conversationId: string) => writeStored(key(teamId), conversationId)

/**
 * 上次打开的不在手上的列表里，而新的列表正在拉：先等一下。手上的可能是本机存着的旧列表（localCache.ts），
 * 刚建的话题、刚加入的群还不在里面，马上选会跳去别的会话。断网时不会在拉，不用等
 */
export function waitForLastOpened(teamId: string | null, list: { id: string }[], fetching: boolean): boolean {
  const last = lastOpened(teamId)
  return fetching && !!last && !list.some((c) => c.id === last)
}
