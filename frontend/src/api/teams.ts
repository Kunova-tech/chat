import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query'
import { api, del, patch, post, put } from './client'
import type { Member, Role, Team } from './types'

/** 管理后台「团队」页的一行：所有团队，管理员不是成员也看得到 */
export interface AdminTeam {
  id: string
  name: string
  memberCount: number
  /** 负责人（团队里角色是 admin 的人），可以没有 */
  leaders: { id: string; displayName: string }[]
  /** 团队图标（logo）的地址，没有时是 null */
  iconUrl?: string | null
}

export const adminTeamsKey = ['admin', 'teams'] as const

/** 我是成员的团队 */
export function useTeams(enabled = true) {
  return useQuery({ queryKey: ['teams'], queryFn: () => api<Team[]>('/api/teams'), enabled })
}

/** 存我拖着排好的团队顺序（只影响自己） */
export const saveTeamOrder = (ids: string[]) => put<void>('/api/teams/order', { ids })

/** 照这份顺序排缓存里的团队列表（不在 ids 里的照原来的先后排在后面） */
export function applyTeamOrder(client: QueryClient, ids: string[]) {
  client.setQueryData<Team[]>(['teams'], (list) => {
    if (!list) return list
    const rank = (t: Team) => {
      const i = ids.indexOf(t.id)
      return i < 0 ? ids.length + list.indexOf(t) : i
    }
    return [...list].sort((a, b) => rank(a) - rank(b))
  })
}

export function useMembers(teamId: string, enabled = true) {
  return useQuery({
    queryKey: ['teams', teamId, 'members'],
    queryFn: () => api<Member[]>(`/api/teams/${teamId}/members`),
    enabled,
  })
}

/** 管理后台「团队」页频道列表里的一个（只列管理员自己在的频道）；parentName 是工作组所在的频道 */
export interface TeamChannelStat {
  id: string
  name: string
  parentName?: string | null
  workgroup: boolean
  isDefault: boolean
  isPrivate: boolean
  members: number
  weekMessages: number
  createdBy?: string | null
  createdAt: string
}

/** days 是最近 7 天每天几条消息（今天在最后）；channelList 管理员不在团队里时是 null（只看数字，ADR-0019） */
export interface TeamStats {
  days: number[]
  channels: number
  activeChannels: number
  channelList: TeamChannelStat[] | null
}

/** 浏览器的时区：按它分天 */
const zone = () => {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone ?? ''
  } catch {
    return ''
  }
}

export function useAdminTeamStats(teamId: string) {
  return useQuery({
    queryKey: ['admin', 'teams', teamId, 'stats'],
    queryFn: () => api<TeamStats>(`/api/admin/teams/${teamId}/stats?zone=${encodeURIComponent(zone())}`),
  })
}

export const useAdminTeams = (enabled = true) =>
  useQuery({ queryKey: adminTeamsKey, queryFn: () => api<AdminTeam[]>('/api/admin/teams'), enabled })

/**
 * 团队管理（只有公司管理员）：改完让我的团队列表、管理后台的团队列表和这个团队的成员都重新拉。
 * apply 先把服务器回的结果写进缓存：存好了但重新拉失败时，页面也不会还是旧的
 */
function useTeamAdmin<TArg, TResult>(
  fn: (arg: TArg) => Promise<TResult>,
  apply?: (client: QueryClient, result: TResult, arg: TArg) => void,
) {
  const client = useQueryClient()
  return useMutation({
    mutationFn: fn,
    onSuccess: (result, arg) => {
      apply?.(client, result, arg)
      // 管理后台团队看板的数字和最近的文件也跟着变（比如管理员把自己加进了团队）
      return Promise.all([
        client.invalidateQueries({ queryKey: ['teams'] }),
        client.invalidateQueries({ queryKey: adminTeamsKey }),
        client.invalidateQueries({ queryKey: ['drive', 'team-files'] }),
      ])
    },
  })
}

/** 改缓存里这个团队的成员名单（还没拉过就不动） */
const patchMembers = (client: QueryClient, teamId: string, change: (list: Member[]) => Member[]) =>
  client.setQueryData<Member[]>(['teams', teamId, 'members'], (list) => list && change(list))

export const useCreateTeam = () => useTeamAdmin((name: string) => post<Team>('/api/teams', { name }))

export const useRenameTeam = () =>
  useTeamAdmin(({ teamId, name }: { teamId: string; name: string }) => patch<Team>(`/api/teams/${teamId}`, { name }))

/** 换团队图标（浏览器里已经裁好的 JPEG），只有公司管理员 */
export const useUploadTeamIcon = () =>
  useTeamAdmin(({ teamId, blob }: { teamId: string; blob: Blob }) => {
    const form = new FormData()
    form.append('file', blob, 'icon.jpg')
    return api<{ iconUrl: string }>(`/api/teams/${teamId}/icon`, { method: 'PUT', body: form })
  })

/** 删掉团队图标，变回名字的首字 */
export const useDeleteTeamIcon = () => useTeamAdmin((teamId: string) => del(`/api/teams/${teamId}/icon`))

export const useDeleteTeam = () => useTeamAdmin((teamId: string) => del(`/api/teams/${teamId}`))

export const useAddMembers = (teamId: string) =>
  useTeamAdmin(
    (userIds: string[]) => post<Member[]>(`/api/teams/${teamId}/members`, { userIds, role: 'member' }),
    (client, all) => patchMembers(client, teamId, () => all),
  )

export const useChangeRole = (teamId: string) =>
  useTeamAdmin(
    ({ userId, role }: { userId: string; role: Role }) => patch<Member>(`/api/teams/${teamId}/members/${userId}`, { role }),
    (client, saved) => patchMembers(client, teamId, (list) => list.map((m) => (m.userId === saved.userId ? saved : m))),
  )

export const useRemoveMember = (teamId: string) =>
  useTeamAdmin(
    (userId: string) => del(`/api/teams/${teamId}/members/${userId}`),
    (client, _, userId) => patchMembers(client, teamId, (list) => list.filter((m) => m.userId !== userId)),
  )
