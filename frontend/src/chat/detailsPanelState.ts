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
  image: boolean
  thumbnail: boolean
  messageId: string
  seq: number
  senderId: string
  createdAt: string
}

interface SharedPage {
  files: SharedFile[]
  hasMore: boolean
  /** 一共几个，只有第一页有 */
  total?: number | null
}

export const sharedFilesKey = (conversationId: string) => ['conversations', conversationId, 'files'] as const

/** 会话里的文件，一页 30 个，往前翻 */
export function useSharedFiles(conversationId: string, enabled = true) {
  return useInfiniteQuery({
    queryKey: sharedFilesKey(conversationId),
    queryFn: ({ pageParam }) =>
      api<SharedPage>(`/api/conversations/${conversationId}/files${pageParam ? `?before=${pageParam}` : ''}`),
    initialPageParam: null as number | null,
    getNextPageParam: (last) => (last.hasMore ? (last.files.at(-1)?.seq ?? null) : null),
    enabled,
  })
}

// ---- 面板开着还是收着：存在这台设备上，所有会话一样 ----
const KEY = 'detailsPanel'
const listeners = new Set<() => void>()
// 没选过时：窗口够宽（1200px 起）默认开着，和草图一样；窄的默认收着，免得把聊天挤窄
const stored = readStored(KEY)
let open = stored === null ? typeof window !== 'undefined' && window.innerWidth >= 1200 : stored === '1'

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
