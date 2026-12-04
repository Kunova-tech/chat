import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api, del, patch, post } from './client'
import type { Invite, InvitePreview, Member, Role, Team } from './types'

export function useTeams(enabled = true) {
  return useQuery({ queryKey: ['teams'], queryFn: () => api<Team[]>('/api/teams'), enabled })
}

export function useTeam(teamId: string) {
  return useQuery({ queryKey: ['teams', teamId], queryFn: () => api<Team>(`/api/teams/${teamId}`), retry: false })
}

export function useMembers(teamId: string) {
  return useQuery({
    queryKey: ['teams', teamId, 'members'],
    queryFn: () => api<Member[]>(`/api/teams/${teamId}/members`),
  })
}

export function useInvites(teamId: string, enabled: boolean) {
  return useQuery({
    queryKey: ['teams', teamId, 'invites'],
    queryFn: () => api<Invite[]>(`/api/teams/${teamId}/invites`),
    enabled,
  })
}

export function useCreateTeam() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (name: string) => post<Team>('/api/teams', { name }),
    onSuccess: () => client.invalidateQueries({ queryKey: ['teams'] }),
  })
}

export function useChangeRole(teamId: string) {
  const client = useQueryClient()
  return useMutation({
    mutationFn: ({ userId, role }: { userId: string; role: Role }) =>
      patch<Member>(`/api/teams/${teamId}/members/${userId}`, { role }),
    onSuccess: () => client.invalidateQueries({ queryKey: ['teams'] }),
  })
}

export function useRemoveMember(teamId: string) {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (userId: string) => del(`/api/teams/${teamId}/members/${userId}`),
    onSuccess: () => client.invalidateQueries({ queryKey: ['teams'] }),
  })
}

export interface CreateInviteInput {
  role: 'member' | 'guest'
  expiresInHours: number
  maxUses: number | null
}

export function useCreateInvite(teamId: string) {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (input: CreateInviteInput) => post<Invite>(`/api/teams/${teamId}/invites`, input),
    onSuccess: () => client.invalidateQueries({ queryKey: ['teams', teamId, 'invites'] }),
  })
}

export function useRevokeInvite(teamId: string) {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (inviteId: string) => del(`/api/teams/${teamId}/invites/${inviteId}`),
    onSuccess: () => client.invalidateQueries({ queryKey: ['teams', teamId, 'invites'] }),
  })
}

/** viewerId：换了登录的账号要重新查「是不是已经在团队里」 */
/** 预览邀请要先登录（匿名是 401），所以没登录时不发请求 */
export function useInvitePreview(token: string, viewerId: string | null) {
  return useQuery({
    queryKey: ['invite', token, viewerId],
    queryFn: () => api<InvitePreview>(`/api/invites/${encodeURIComponent(token)}`),
    retry: false,
    enabled: viewerId !== null,
  })
}

export function useAcceptInvite() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (token: string) => post<Team>(`/api/invites/${encodeURIComponent(token)}/accept`),
    onSuccess: () => client.invalidateQueries({ queryKey: ['teams'] }),
  })
}
