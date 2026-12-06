/** 记住上次打开的会话：聊天记一个，每个团队各记一个。下次进来直接打开它（teamId 是 null 时是聊天） */
const key = (teamId: string | null) => `chat:last:${teamId ?? 'chats'}`

export const lastOpened = (teamId: string | null) => localStorage.getItem(key(teamId))

export const rememberOpened = (teamId: string | null, conversationId: string) => localStorage.setItem(key(teamId), conversationId)
