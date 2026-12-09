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
let open = readStored(KEY) === '1'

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
