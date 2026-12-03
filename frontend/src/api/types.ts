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
