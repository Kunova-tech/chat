import { keepPreviousData, useInfiniteQuery, type QueryClient } from '@tanstack/react-query'
import { useSyncExternalStore } from 'react'
import { deviceTimeZone } from '../api/calendar'
import { api } from '../api/client'
import { readStored, writeStored } from '../lib/storage'

/** 会话里发过的一个文件（GET /api/conversations/{id}/files） */
export interface SharedFile {
  /** 第几版（ADR-0039） */
  version?: number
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
  /** 每天一共几个（按这台设备的时区），只有「媒体」「文件」的第一页有 */
  days?: { date: string; count: number }[] | null
  /** 谁发过，不受 sender 筛选影响，只有「媒体」「文件」的第一页有 */
  senders?: string[] | null
}

/** 「文件」分页里的分类：全部（头部的数字、详情面板）、媒体（图片和视频）、文件（别的） */
export type SharedKind = 'all' | 'media' | 'files'

/** 「媒体」「文件」「链接」上面的筛选和排序；sender 是空的就是所有人；q 按文件名找，只有「文件」用 */
export interface SharedFilter {
  sender: string
  order: 'newest' | 'oldest'
  q: string
}

export const NO_FILTER: SharedFilter = { sender: '', order: 'newest', q: '' }

export const sharedFilesKey = (conversationId: string, kind: SharedKind = 'all', filter: SharedFilter = NO_FILTER) =>
  ['conversations', conversationId, 'files', kind, filter.order, filter.sender, kind === 'files' ? filter.q : ''] as const

/** 有消息删掉、撤回了：这个会话的「文件」（媒体、文件、链接，各种筛选）和上面的个数都重新拉 */
export function refreshShared(client: QueryClient, conversationId: string) {
  for (const list of ['files', 'links']) void client.invalidateQueries({ queryKey: ['conversations', conversationId, list] })
}

/** 会话里的文件，一页 30 个，往前翻（旧的在前时往后翻） */
export function useSharedFiles(conversationId: string, enabled = true, kind: SharedKind = 'all', filter: SharedFilter = NO_FILTER) {
  return useInfiniteQuery({
    queryKey: sharedFilesKey(conversationId, kind, filter),
    queryFn: ({ pageParam }) => {
      const query = new URLSearchParams()
      if (pageParam) query.set(filter.order === 'oldest' ? 'after' : 'before', String(pageParam))
      if (kind !== 'all') query.set('kind', kind)
      if (filter.order === 'oldest') query.set('order', 'oldest')
      if (filter.sender) query.set('sender', filter.sender)
      if (kind === 'files' && filter.q) query.set('q', filter.q)
      if (kind !== 'all') query.set('timeZone', deviceTimeZone())
      const qs = query.toString()
      return api<SharedPage>(`/api/conversations/${conversationId}/files${qs ? `?${qs}` : ''}`)
    },
    initialPageParam: null as number | null,
    getNextPageParam: (last) => (last.hasMore ? (last.files.at(-1)?.seq ?? null) : null),
    // 打字找文件时先留着上一次的结果，不闪一下空白
    placeholderData: kind === 'files' && filter.q ? keepPreviousData : undefined,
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
  /** 抓到过的网页标题（Google 文件是文件名） */
  title?: string | null
}

interface LinksPage extends Pick<SharedPage, 'total' | 'days' | 'senders'> {
  links: SharedLink[]
  hasMore: boolean
  /** 还有下一页时，这一页看到哪条消息了 */
  nextSeq?: number | null
}

/** 会话里发过的网址，按消息一页 30 条往后翻 */
export function useSharedLinks(conversationId: string, enabled = true, filter: SharedFilter = NO_FILTER) {
  return useInfiniteQuery({
    queryKey: ['conversations', conversationId, 'links', filter.order, filter.sender] as const,
    queryFn: ({ pageParam }) => {
      const query = new URLSearchParams({ timeZone: deviceTimeZone() })
      if (pageParam) query.set(filter.order === 'oldest' ? 'after' : 'before', String(pageParam))
      if (filter.order === 'oldest') query.set('order', 'oldest')
      if (filter.sender) query.set('sender', filter.sender)
      return api<LinksPage>(`/api/conversations/${conversationId}/links?${query}`)
    },
    initialPageParam: null as number | null,
    getNextPageParam: (last) => (last.hasMore ? (last.nextSeq ?? last.links.at(-1)?.seq ?? null) : null),
    enabled,
  })
}

// ---- 面板开着还是收着：存在这台设备上，所有会话一样 ----
const KEY = 'detailsPanel'
const listeners = new Set<() => void>()
// 没选过时：窗口宽（1240px 以上，放得下不用盖住聊天）开着，窄的收着；点了头部的按钮以后记住。
// 2026-12 成员栏并进详情面板前开过成员栏（membersPanel）的，当作开着
const stored = readStored(KEY) ?? readStored('membersPanel')
let open = stored !== null ? stored === '1' : typeof window !== 'undefined' && window.innerWidth > 1240

export function setDetailsOpen(next: boolean) {
  open = next
  writeStored(KEY, next ? '1' : '0')
  for (const listener of listeners) listener()
}

export const useDetailsOpen = () =>
  useSyncExternalStore(
    (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    () => open,
  )
