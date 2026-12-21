import { useInfiniteQuery } from '@tanstack/react-query'
import { useSyncExternalStore } from 'react'
import { api } from '../api/client'
import { readStored, writeStored } from '../lib/storage'

/** 会话里发过的一个文件（GET /api/conversations/{id}/files） */
export interface SharedFile {
  id: string
  fileName: string
  mimeType: string
  size: number
  width?: number | null
  height?: number | null
  image: boolean
  thumbnail: boolean
  messageId: string
  seq: number
  senderId: string
  createdAt: string
  /** 视频的时长（毫秒），服务器截封面时量的 */
  videoMs?: number | null
}

interface SharedPage {
  files: SharedFile[]
  hasMore: boolean
  /** 一共几个，只有第一页有 */
  total?: number | null
}

/** 「文件」分页里的分类：全部（头部的数字、详情面板）、媒体（图片和视频）、文件（别的） */
export type SharedKind = 'all' | 'media' | 'files'

export const sharedFilesKey = (conversationId: string, kind: SharedKind = 'all') =>
  ['conversations', conversationId, 'files', kind] as const

/** 会话里的文件，一页 30 个，往前翻 */
export function useSharedFiles(conversationId: string, enabled = true, kind: SharedKind = 'all') {
  return useInfiniteQuery({
    queryKey: sharedFilesKey(conversationId, kind),
    queryFn: ({ pageParam }) => {
      const query = new URLSearchParams()
      if (pageParam) query.set('before', String(pageParam))
      if (kind !== 'all') query.set('kind', kind)
      const qs = query.toString()
      return api<SharedPage>(`/api/conversations/${conversationId}/files${qs ? `?${qs}` : ''}`)
    },
    initialPageParam: null as number | null,
    getNextPageParam: (last) => (last.hasMore ? (last.files.at(-1)?.seq ?? null) : null),
    enabled,
  })
}

/** 会话里发过的一个网址（GET /api/conversations/{id}/links） */
export interface SharedLink {
  url: string
  messageId: string
  seq: number
  senderId: string
  createdAt: string
  /** 那条消息的开头 */
  excerpt: string
}

/** 会话里发过的网址，新的在前，按消息一页 30 条往前翻 */
export function useSharedLinks(conversationId: string, enabled = true) {
  return useInfiniteQuery({
    queryKey: ['conversations', conversationId, 'links'] as const,
    queryFn: ({ pageParam }) =>
      api<{ links: SharedLink[]; hasMore: boolean }>(
        `/api/conversations/${conversationId}/links${pageParam ? `?before=${pageParam}` : ''}`,
      ),
    initialPageParam: null as number | null,
    getNextPageParam: (last) => (last.hasMore ? (last.links.at(-1)?.seq ?? null) : null),
    enabled,
  })
}

// ---- 面板开着还是收着：存在这台设备上，所有会话一样 ----
const KEY = 'detailsPanel'
const listeners = new Set<() => void>()
// 没选过时默认收着（和改版前一样），点了头部的按钮才打开，之后记住
let open = readStored(KEY) === '1'

export function setDetailsOpen(next: boolean) {
  open = next
  writeStored(KEY, next ? '1' : '0')
  // 详情和成员栏在同一个位置，开一个就收另一个
  if (next && membersOpen) {
    membersOpen = false
    writeStored(MEMBERS_KEY, '0')
  }
  for (const listener of listeners) listener()
}

// 成员栏（频道和群右边，chat/MembersColumn.tsx）：没选过时宽屏（1240px 以上，放得下不用盖住聊天）开着，
// 窄屏收着；开过、关过以后记住
const MEMBERS_KEY = 'membersPanel'
const storedMembers = readStored(MEMBERS_KEY)
let membersOpen = storedMembers !== null ? storedMembers === '1' : typeof window !== 'undefined' && window.innerWidth > 1240

export function setMembersOpen(next: boolean) {
  membersOpen = next
  writeStored(MEMBERS_KEY, next ? '1' : '0')
  if (next && open) {
    open = false
    writeStored(KEY, '0')
  }
  for (const listener of listeners) listener()
}

export const useMembersOpen = () =>
  useSyncExternalStore(
    (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    () => membersOpen && !open,
  )

export const useDetailsOpen = () =>
  useSyncExternalStore(
    (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    () => open,
  )
