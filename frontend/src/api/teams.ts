import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api, del, patch, post } from './client'
import type { Member, Role, Team } from './types'

/** 管理后台「团队」页的一行：所有团队，管理员不是成员也看得到 */
export interface AdminTeam {
  id: string
  name: string
  memberCount: number
  /** 负责人（团队里角色是 admin 的人），可以没有 */
  leaders: { id: string; displayName: string }[]
}

export const adminTeamsKey = ['admin', 'teams'] as const

/** 我是成员的团队 */
export function useTeams(enabled = true) {
  return useQuery({ queryKey: ['teams'], queryFn: () => api<Team[]>('/api/teams'), enabled })
}

export function useMembers(teamId: string) {
  return useQuery({
    queryKey: ['teams', teamId, 'members'],
    queryFn: () => api<Member[]>(`/api/teams/${teamId}/members`),
  })
}

export const useAdminTeams = () => useQuery({ queryKey: adminTeamsKey, queryFn: () => api<AdminTeam[]>('/api/admin/teams') })

/** 团队管理（只有公司管理员）：改完让我的团队列表、管理后台的团队列表和这个团队的成员都重新拉 */
function useTeamAdmin<TArg, TResult>(fn: (arg: TArg) => Promise<TResult>) {
  const client = useQueryClient()
  return useMutation({
    mutationFn: fn,
    onSuccess: () =>
      Promise.all([client.invalidateQueries({ queryKey: ['teams'] }), client.invalidateQueries({ queryKey: adminTeamsKey })]),
  })
}

export const useCreateTeam = () => useTeamAdmin((name: string) => post<Team>('/api/teams', { name }))

export const useRenameTeam = () =>
  useTeamAdmin(({ teamId, name }: { teamId: string; name: string }) => patch<Team>(`/api/teams/${teamId}`, { name }))

export const useDeleteTeam = () => useTeamAdmin((teamId: string) => del(`/api/teams/${teamId}`))

export const useAddMembers = (teamId: string) =>
  useTeamAdmin((userIds: string[]) => post<Member[]>(`/api/teams/${teamId}/members`, { userIds, role: 'member' }))

export const useChangeRole = (teamId: string) =>
  useTeamAdmin(({ userId, role }: { userId: string; role: Role }) =>
    patch<Member>(`/api/teams/${teamId}/members/${userId}`, { role }),
  )

export const useRemoveMember = (teamId: string) => useTeamAdmin((userId: string) => del(`/api/teams/${teamId}/members/${userId}`))
