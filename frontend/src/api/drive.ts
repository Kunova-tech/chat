// 个人网盘（ADR-0027）：我的文件、共享给我、回收站、空间、分享；频道文件库、预览、打包下载、最近打开、按名字找（ADR-0028）；
// 版本历史、评论、收藏、频道更新提醒、管理员看空间（ADR-0029）
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ApiError, api, csrfToken, del, ensureCsrf, post, put } from './client'
import { MAX_FILE_BYTES } from './files'
import type { Attachment } from './types'
import { finishUpload, sendInParts, SINGLE_REQUEST_MAX, SINGLE_TIMEOUT_MS, stopIfAborted } from './uploads'

/** 网盘里单个文件最大 2 GB（和后端、聊天附件一样；大文件分片传） */
export const DRIVE_MAX_FILE_BYTES = MAX_FILE_BYTES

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
  /** 现在是第几版（文件夹是 1） */
  version?: number
  /** 没解决的评论有几条 */
  comments?: number
  /** 我收藏了没有 */
  starred?: boolean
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
  /** 频道文件库的「文件更新提醒」开着没有（团队负责人能改） */
  notices?: boolean | null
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

/** 一版：current 是现在这一版（id 为空）；restoredFrom 是从第几版恢复来的；expiresAt 是旧版本什么时候自动删 */
export interface DriveVersion {
  id?: string | null
  number: number
  current: boolean
  by?: string | null
  byName?: string | null
  at: string
  note?: string | null
  restoredFrom?: number | null
  size: number
  mimeType?: string | null
  expiresAt?: string | null
}

export interface VersionHistory {
  itemId: string
  name: string
  current: number
  versions: DriveVersion[]
  /** 所有版本加起来多大 */
  bytes: number
  canEdit: boolean
  /** 能在线编辑：能改、是编辑器认得的格式、开了在线编辑（ADR-0039） */
  canEditOnline: boolean
  keep: number
  keepDays: number
}

export interface CommentPerson {
  id: string
  name?: string | null
  avatarUrl?: string | null
}

export interface DriveComment {
  id: string
  parentId?: string | null
  author?: CommentPerson | null
  body: string
  mentions: CommentPerson[]
  page?: number | null
  version?: number | null
  createdAt: string
  resolved: boolean
  resolvedBy?: CommentPerson | null
  resolvedAt?: string | null
  canResolve: boolean
  canDelete: boolean
  replies: DriveComment[]
}

export interface DriveComments {
  itemId: string
  open: number
  comments: DriveComment[]
}

/** 管理员「空间」页的一行：个人（detail 是部门）或团队（channels 是频道数）；custom 是单独调过 */
export interface UsageEntry {
  type: 'user' | 'team'
  id: string
  name: string
  detail?: string | null
  channels: number
  used: number
  quota: number
  custom: boolean
  /** 个人的头像照片地址；没有照片、团队是 null（团队图标从 useAdminTeams 拿） */
  avatarUrl?: string | null
}

export interface AdminDriveUsage {
  personal: number
  people: number
  peopleNearlyFull: number
  channel: number
  teams: number
  teamsNearlyFull: number
  trashAndVersions: number
  /** 到这么满（0.9）算快满了 */
  nearlyFull: number
  rows: UsageEntry[]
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
/** 网盘里预览视频：服务器转好了是 1080p 的播放版，没转好、不用转的是原片（下载还是 driveContentUrl，原片） */
export const drivePlayUrl = (id: string) => `/api/drive/items/${id}/play`
export const versionContentUrl = (id: string, versionId: string, download = false) =>
  `/api/drive/items/${id}/versions/${versionId}/content${download ? '?download=true' : ''}`
export const versionPreviewUrl = (id: string, versionId: string) => `/api/drive/items/${id}/versions/${versionId}/preview`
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

/** 聊天里的附件存一份到「我的文件」最上层（占自己的空间） */
export const saveToMyFiles = (attachmentId: string) =>
  post<DriveItem>('/api/drive/saved', { attachmentId, parentId: null, channelId: null })

/** 网盘里的文件复制成这个会话里还没发出去的附件 */
export const driveToConversation = (itemId: string, conversationId: string) =>
  post<Attachment>(`/api/drive/items/${itemId}/attachment`, { conversationId })

/**
 * 传一个文件到网盘；path 是上传整个文件夹时的相对路径（「设计稿/图标/a.png」）。onProgress 是 0–1。
 * 带 versionOf 是传成那个文件的新版本（note 是这次改了什么）
 */
export async function uploadToDrive(
  file: File,
  parentId: string | null,
  path: string | null,
  onProgress: (fraction: number) => void,
  signal?: AbortSignal,
  channelId?: string | null,
  versionOf?: { id: string; note?: string | null } | null,
): Promise<DriveItem> {
  await ensureCsrf()
  stopIfAborted(signal)
  const query = new URLSearchParams()
  if (versionOf) {
    if (versionOf.note) query.set('note', versionOf.note)
  } else {
    if (parentId) query.set('parentId', parentId)
    else if (channelId) query.set('channelId', channelId)
    if (path) query.set('path', path)
  }
  const url = versionOf ? `/api/drive/items/${versionOf.id}/versions?${query}` : `/api/drive/files?${query}`
  if (file.size > SINGLE_REQUEST_MAX) {
    // 大文件分片传，传完带着 uploadId 调同一个接口
    const id = await sendInParts(file, onProgress, signal)
    return finishUpload(id, () => post<DriveItem>(`${url}${url.endsWith('?') ? '' : '&'}uploadId=${id}`))
  }
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest()
    xhr.open('POST', url)
    xhr.withCredentials = true
    xhr.timeout = SINGLE_TIMEOUT_MS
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
    xhr.ontimeout = () => reject(new ApiError(0, 'network'))
    xhr.onabort = () => reject(new ApiError(0, 'aborted'))
    signal?.addEventListener('abort', () => xhr.abort())
    const form = new FormData()
    form.append('file', file, file.name)
    xhr.send(form)
  })
}

export const versionsKey = (id: string) => ['drive', 'versions', id] as const
export const commentsKey = (id: string) => ['drive', 'comments', id] as const

export function useVersions(itemId: string | null, pollMs: number | false = false) {
  return useQuery({
    queryKey: versionsKey(itemId ?? ''),
    queryFn: () => api<VersionHistory>(`/api/drive/items/${itemId}/versions`),
    enabled: !!itemId,
    refetchInterval: pollMs,
  })
}

/** 评论：开着的时候每 30 秒看一次有没有新的 */
export function useComments(itemId: string | null) {
  return useQuery({
    queryKey: commentsKey(itemId ?? ''),
    queryFn: () => api<DriveComments>(`/api/drive/items/${itemId}/comments`),
    enabled: !!itemId,
    refetchInterval: 30_000,
  })
}

/** 一项和它在哪（点聊天里的更新提醒、「动态」里的评论时打开） */
export function useDriveItem(id: string | null) {
  return useQuery({ queryKey: ['drive', 'item', id], queryFn: () => api<LocatedItem>(`/api/drive/items/${id}`), enabled: !!id })
}

export const useDriveStarred = () => useQuery({ queryKey: ['drive', 'starred'], queryFn: () => api<LocatedItem[]>('/api/drive/starred') })

/** 版本、评论、收藏、频道提醒的改动 */
export function useDriveExtras() {
  const refresh = useRefresh()
  const options = { onSettled: refresh }
  return {
    restoreVersion: useMutation({
      mutationFn: ({ id, versionId }: { id: string; versionId: string }) =>
        post<DriveItem>(`/api/drive/items/${id}/versions/${versionId}/restore`),
      ...options,
    }),
    comment: useMutation({
      mutationFn: ({ id, body, parentId, page, mentionIds }: { id: string; body: string; parentId?: string | null; page?: number | null; mentionIds: string[] }) =>
        post<DriveComment>(`/api/drive/items/${id}/comments`, { body, parentId: parentId ?? null, page: page ?? null, mentionIds }),
      ...options,
    }),
    resolve: useMutation({
      mutationFn: ({ id, commentId, resolved }: { id: string; commentId: string; resolved: boolean }) =>
        put(`/api/drive/items/${id}/comments/${commentId}/resolved`, { resolved }),
      ...options,
    }),
    removeComment: useMutation({
      mutationFn: ({ id, commentId }: { id: string; commentId: string }) => del(`/api/drive/items/${id}/comments/${commentId}`),
      ...options,
    }),
    star: useMutation({
      mutationFn: ({ id, on }: { id: string; on: boolean }) => (on ? put(`/api/drive/items/${id}/star`, {}) : del(`/api/drive/items/${id}/star`)),
      ...options,
    }),
    notices: useMutation({
      mutationFn: ({ channelId, on }: { channelId: string; on: boolean }) =>
        put<{ notices: boolean }>(`/api/drive/channels/${channelId}/notices`, { notices: on }),
      ...options,
    }),
  }
}

export const useAdminDriveUsage = () =>
  useQuery({ queryKey: ['drive', 'admin-usage'], queryFn: () => api<AdminDriveUsage>('/api/admin/drive-usage') })

/** 管理员看、调某个员工的网盘空间；bytes 为 null 是改回默认 */
export function useDriveQuota(userId: string) {
  return useQuery({ queryKey: ['drive', 'quota', userId], queryFn: () => api<DriveUsage>(`/api/admin/drive-quotas/${userId}`) })
}

export function useSetDriveQuota(userId: string) {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (bytes: number | null) => put<DriveUsage>(`/api/admin/drive-quotas/${userId}`, { bytes }),
    onSuccess: (usage) => {
      client.setQueryData(['drive', 'quota', userId], usage)
      void client.invalidateQueries({ queryKey: ['drive', 'admin-usage'] })
    },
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
    onSuccess: (usage) => {
      client.setQueryData(['drive', 'team-quota', teamId], usage)
      void client.invalidateQueries({ queryKey: ['drive', 'admin-usage'] })
      void client.invalidateQueries({ queryKey: ['drive', 'team-files', teamId] })
    },
  })
}

/** 管理后台「团队」页最近的文件里的一个（只有管理员自己在团队里才有）；parentName 是工作组所在的频道 */
export interface TeamFile {
  id: string
  name: string
  mimeType?: string | null
  size: number
  channelId: string
  channelName?: string | null
  parentName?: string | null
  createdBy?: string | null
  createdByName?: string | null
  createdAt: string
}

/** 管理后台「团队」页的文件部分：kinds 是按类型分的字节数；recent 不在团队里时是 null（只看数字，ADR-0019） */
export interface TeamFiles {
  files: number
  used: number
  quota: number
  custom: boolean
  kinds: Record<'video' | 'image' | 'document' | 'other', number>
  recent: TeamFile[] | null
}

export function useAdminTeamFiles(teamId: string) {
  return useQuery({ queryKey: ['drive', 'team-files', teamId], queryFn: () => api<TeamFiles>(`/api/admin/teams/${teamId}/files`) })
}
