// 个人网盘（ADR-0027）：我的文件、共享给我、回收站、空间、分享；频道文件库、预览、打包下载、最近打开、按名字找（ADR-0028）
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ApiError, api, csrfToken, del, ensureCsrf, post, put } from './client'
import type { Attachment } from './types'

/** 网盘里单个文件最大 100 MB（和后端一样） */
export const DRIVE_MAX_FILE_BYTES = 100 * 1024 * 1024

export type DriveRole = 'owner' | 'editor' | 'viewer'
export type ShareRole = 'viewer' | 'editor'
export type PrincipalType = 'user' | 'department' | 'team'

/** 分享给了谁：同事、部门或团队；role 在找人的结果里为空 */
export interface ShareTarget {
  type: PrincipalType
  id: string
  name: string
  role?: ShareRole | null
  avatarUrl?: string | null
}

export interface DriveItem {
  id: string
  name: string
  folder: boolean
  parentId?: string | null
  mimeType?: string | null
  size: number
  width?: number | null
  height?: number | null
  image: boolean
  thumbnail: boolean
  /** 文件夹里有几项（文件的为 0） */
  childCount: number
  /** 频道文件库里的没有主人 */
  ownerId?: string | null
  /** 频道文件库里的是那个频道 */
  channelId?: string | null
  /** 能不能在页面里打开看（图片、视频、PDF、Office 文件） */
  preview?: boolean
  createdBy?: string | null
  updatedBy?: string | null
  createdAt: string
  updatedAt: string
  /** 只有主人看得到分享给了谁 */
  shares: ShareTarget[]
}

export interface Crumb {
  id: string
  name: string
}

/** 频道文件库属于哪个频道、哪个团队 */
export interface ChannelRef {
  id: string
  name?: string | null
  teamId?: string | null
  teamName?: string | null
}

/** 打开的文件夹；id 为空是我的（或频道文件库的）最上层 */
export interface DriveFolder {
  id?: string | null
  name?: string | null
  ownerId?: string | null
  role: DriveRole
  path: Crumb[]
  shares: ShareTarget[]
  /** 上面的文件夹分享过（这里的东西也跟着分享了） */
  sharedAbove: boolean
  items: DriveItem[]
  /** 频道文件库里的才有 */
  channel?: ChannelRef | null
  /** 频道文件库里谁传的：id → 名字 */
  people?: Record<string, string> | null
}

/** 一项在哪：我的网盘、别人分享给我的、频道文件库；path 是上面的文件夹 */
export interface DrivePlace {
  kind: 'mine' | 'shared' | 'channel'
  path: Crumb[]
  channel?: ChannelRef | null
  ownerName?: string | null
}

export interface LocatedItem {
  item: DriveItem
  place: DrivePlace
  openedAt?: string | null
}

export interface TeamLibrary {
  id: string
  name: string
  channels: { id: string; name?: string | null; count: number }[]
  usage: DriveUsage
}

export interface SharedItem {
  item: DriveItem
  role: ShareRole
  sharedBy?: string | null
  sharedByName?: string | null
  sharedAt: string
}

export interface TrashItem {
  item: DriveItem
  /** 原来在哪个文件夹（「官网改版 › 设计稿」），最上层为空 */
  location?: string | null
  bytes: number
  descendants: number
  deletedAt: string
  expiresAt: string
  /** 在频道文件库里删的 */
  channel?: ChannelRef | null
}

export interface DriveUsage {
  used: number
  trash: number
  quota: number
}

export interface ShareTargets {
  people: ShareTarget[]
  departments: ShareTarget[]
  teams: ShareTarget[]
}

export const driveKey = ['drive'] as const
export const driveFolderKey = (id: string | null) => ['drive', 'folder', id ?? 'root'] as const
export const driveUsageKey = ['drive', 'usage'] as const
export const driveSharedKey = ['drive', 'shared'] as const
export const driveTrashKey = ['drive', 'trash'] as const
export const channelLibraryKey = (channelId: string) => ['drive', 'channel', channelId] as const

export const driveContentUrl = (id: string, download = false) => `/api/drive/items/${id}/content${download ? '?download=true' : ''}`
export const driveThumbnailUrl = (id: string) => `/api/drive/items/${id}/thumbnail`
export const drivePreviewUrl = (id: string) => `/api/drive/items/${id}/preview`
export const driveZipUrl = (ids: string[]) => `/api/drive/zip?${ids.map((id) => `ids=${id}`).join('&')}`

/** 一项在不在频道文件库里 */
export const inChannel = (item: DriveItem) => !!item.channelId

/** 频道文件库的最上层 */
export function useChannelLibrary(channelId: string | null) {
  return useQuery({
    queryKey: channelLibraryKey(channelId ?? ''),
    queryFn: () => api<DriveFolder>(`/api/drive/channels/${channelId}/items`),
    enabled: !!channelId,
  })
}

export const useTeamLibraries = () => useQuery({ queryKey: ['drive', 'teams'], queryFn: () => api<TeamLibrary[]>('/api/drive/teams') })
export const useDriveRecent = () => useQuery({ queryKey: ['drive', 'recent'], queryFn: () => api<LocatedItem[]>('/api/drive/recent') })

export function useDriveSearch(q: string, limit = 20) {
  return useQuery({
    queryKey: ['drive', 'search', q, limit],
    queryFn: () => api<LocatedItem[]>(`/api/drive/search?q=${encodeURIComponent(q)}&limit=${limit}`),
    enabled: q !== '',
    placeholderData: (previous) => previous,
  })
}

/** 打开（预览）了一个文件：记进「最近打开」。失败了不要紧 */
export const markOpened = (id: string) => post(`/api/drive/items/${id}/opened`).catch(() => undefined)

export function useDriveFolder(id: string | null, enabled = true) {
  return useQuery({
    queryKey: driveFolderKey(id),
    queryFn: () => api<DriveFolder>(`/api/drive/items${id ? `?folder=${id}` : ''}`),
    enabled,
  })
}

export const useDriveUsage = () => useQuery({ queryKey: driveUsageKey, queryFn: () => api<DriveUsage>('/api/drive/usage') })
export const useSharedWithMe = () => useQuery({ queryKey: driveSharedKey, queryFn: () => api<SharedItem[]>('/api/drive/shared') })
export const useDriveTrash = () => useQuery({ queryKey: driveTrashKey, queryFn: () => api<TrashItem[]>('/api/drive/trash') })

export function useShares(itemId: string | null) {
  return useQuery({
    queryKey: ['drive', 'shares', itemId],
    queryFn: () => api<ShareTarget[]>(`/api/drive/items/${itemId}/shares`),
    enabled: itemId !== null,
  })
}

export function useShareTargets(query: string) {
  return useQuery({
    queryKey: ['drive', 'share-targets', query],
    queryFn: () => api<ShareTargets>(`/api/drive/share-targets?query=${encodeURIComponent(query)}`),
    placeholderData: (previous) => previous,
  })
}

/** 改了网盘里的东西：所有文件夹、空间、回收站都重新拉（量不大，简单可靠） */
function useRefresh() {
  const client = useQueryClient()
  return () => void client.invalidateQueries({ queryKey: driveKey })
}

export function useDriveActions() {
  const refresh = useRefresh()
  const options = { onSettled: refresh }
  return {
    createFolder: useMutation({
      mutationFn: ({ parentId, name, channelId }: { parentId: string | null; name: string; channelId?: string | null }) =>
        post<DriveItem>('/api/drive/folders', { parentId, name, ...(channelId && !parentId ? { channelId } : {}) }),
      ...options,
    }),
    rename: useMutation({
      mutationFn: ({ id, name }: { id: string; name: string }) => put<DriveItem>(`/api/drive/items/${id}/name`, { name }),
      ...options,
    }),
    move: useMutation({
      mutationFn: ({ id, parentId }: { id: string; parentId: string | null }) =>
        put<DriveItem>(`/api/drive/items/${id}/parent`, { parentId }),
      ...options,
    }),
    remove: useMutation({ mutationFn: (id: string) => del(`/api/drive/items/${id}`), ...options }),
    restore: useMutation({ mutationFn: (id: string) => post<DriveItem>(`/api/drive/trash/${id}/restore`), ...options }),
    purge: useMutation({ mutationFn: (id: string) => del(`/api/drive/trash/${id}`), ...options }),
    emptyTrash: useMutation({ mutationFn: () => del<{ deleted: number }>('/api/drive/trash'), ...options }),
    share: useMutation({
      mutationFn: ({ id, entries, notify }: { id: string; entries: { type: PrincipalType; id: string; role: ShareRole }[]; notify: boolean }) =>
        put<ShareTarget[]>(`/api/drive/items/${id}/shares`, { entries, notifyPeople: notify }),
      ...options,
    }),
    saveAttachment: useMutation({
      mutationFn: ({ attachmentId, parentId, channelId }: { attachmentId: string; parentId?: string | null; channelId?: string | null }) =>
        post<DriveItem>('/api/drive/saved', { attachmentId, parentId: parentId ?? null, channelId: channelId ?? null }),
      ...options,
    }),
  }
}

/** 网盘里的文件复制成这个会话里还没发出去的附件 */
export const driveToConversation = (itemId: string, conversationId: string) =>
  post<Attachment>(`/api/drive/items/${itemId}/attachment`, { conversationId })

/** 传一个文件到网盘；path 是上传整个文件夹时的相对路径（「设计稿/图标/a.png」）。onProgress 是 0–1 */
export async function uploadToDrive(
  file: File,
  parentId: string | null,
  path: string | null,
  onProgress: (fraction: number) => void,
  signal?: AbortSignal,
  channelId?: string | null,
): Promise<DriveItem> {
  await ensureCsrf()
  const query = new URLSearchParams()
  if (parentId) query.set('parentId', parentId)
  else if (channelId) query.set('channelId', channelId)
  if (path) query.set('path', path)
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest()
    xhr.open('POST', `/api/drive/files?${query}`)
    xhr.withCredentials = true
    const token = csrfToken()
    if (token) xhr.setRequestHeader('X-XSRF-TOKEN', token)
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) onProgress(e.loaded / e.total)
    }
    xhr.onload = () => {
      let body: { code?: string } = {}
      try {
        body = JSON.parse(xhr.responseText)
      } catch {
        // 代理返回的 HTML 错误页之类
      }
      if (xhr.status >= 200 && xhr.status < 300) resolve(body as DriveItem)
      else reject(new ApiError(xhr.status, body.code ?? (xhr.status === 413 ? 'file_too_large' : 'unknown')))
    }
    xhr.onerror = () => reject(new ApiError(0, 'network'))
    xhr.onabort = () => reject(new ApiError(0, 'aborted'))
    signal?.addEventListener('abort', () => xhr.abort())
    const form = new FormData()
    form.append('file', file, file.name)
    xhr.send(form)
  })
}

/** 管理员看、调某个员工的网盘空间；bytes 为 null 是改回默认 */
export function useDriveQuota(userId: string) {
  return useQuery({ queryKey: ['drive', 'quota', userId], queryFn: () => api<DriveUsage>(`/api/admin/drive-quotas/${userId}`) })
}

export function useSetDriveQuota(userId: string) {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (bytes: number | null) => put<DriveUsage>(`/api/admin/drive-quotas/${userId}`, { bytes }),
    onSuccess: (usage) => client.setQueryData(['drive', 'quota', userId], usage),
  })
}

/** 管理员看、调某个团队的空间（频道文件库）；bytes 为 null 是改回默认 */
export function useTeamDriveQuota(teamId: string) {
  return useQuery({ queryKey: ['drive', 'team-quota', teamId], queryFn: () => api<DriveUsage>(`/api/admin/drive-team-quotas/${teamId}`) })
}

export function useSetTeamDriveQuota(teamId: string) {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (bytes: number | null) => put<DriveUsage>(`/api/admin/drive-team-quotas/${teamId}`, { bytes }),
    onSuccess: (usage) => client.setQueryData(['drive', 'team-quota', teamId], usage),
  })
}
