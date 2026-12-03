// 和 docs/api/openapi.yaml 对应的类型

export type Role = 'admin' | 'member' | 'guest'
export type Theme = 'system' | 'dark' | 'light'

export interface Me {
  id: string
  email: string
  displayName: string
  locale: 'zh-CN' | 'en'
  theme: Theme
  policyAccepted: boolean
}

export interface Team {
  id: string
  name: string
  role: Role
  memberCount: number
}

export interface Member {
  userId: string
  displayName: string
  email: string | null
  role: Role
  joinedAt: string
}

export type InviteStatus = 'active' | 'expired' | 'revoked' | 'used_up'

export interface Invite {
  id: string
  role: Exclude<Role, 'admin'>
  status: InviteStatus
  expiresAt: string
  maxUses: number | null
  usedCount: number
  createdAt: string
  createdByName: string
  url: string | null
}

export interface InvitePreview {
  teamName: string
  inviterName: string
  role: Exclude<Role, 'admin'>
  memberCount: number
}

export type ConversationType = 'channel' | 'group' | 'dm'

export interface Conversation {
  id: string
  teamId: string
  type: ConversationType
  name: string | null
  topic: string | null
  isPrivate: boolean
  isDefault: boolean
  lastSeq: number
  lastReadSeq: number
  unreadCount: number
  lastMessageAt: string | null
  memberIds: string[]
}

export interface Message {
  id: string
  conversationId: string
  seq: number
  senderId: string
  clientMsgId: string
  body: string
  threadRootId: string | null
  editedAt: string | null
  deletedAt: string | null
  createdAt: string
}

export interface MessagePage {
  messages: Message[]
  hasMore: boolean
}

/** WebSocket 推送的事件，见 docs/events.md */
export type RealtimeEvent =
  | { type: 'message.created'; conversationId: string; seq: number; occurredAt: string; data: Message }
  | { type: 'read.updated'; conversationId: string; seq: null; occurredAt: string; data: { lastReadSeq: number } }
  | { type: 'conversation.added'; conversationId: string; seq: null; occurredAt: string; data: Conversation }
  | { type: 'conversation.removed'; conversationId: string; seq: null; occurredAt: string; data: Record<string, never> }
  | { type: 'conversation.members'; conversationId: string; seq: null; occurredAt: string; data: { memberIds: string[] } }
  | { type: 'presence.changed'; conversationId: null; seq: null; occurredAt: string; data: { userId: string; online: boolean } }
