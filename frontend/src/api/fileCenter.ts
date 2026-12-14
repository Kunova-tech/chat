// 「文件」页（/files）：我所在的所有聊天和频道里发过的文件，汇总在一处
import { useInfiniteQuery, useMutation, useQuery, useQueryClient, type InfiniteData } from '@tanstack/react-query'
import { api } from './client'

/** 范围：全部、收到的（别人发的）、我发的、收藏 */
export type FileScope = 'all' | 'received' | 'mine' | 'starred'
/** 类型按钮：文档、表格、演示、PDF、图片和视频、其他 */
export type FileType = 'documents' | 'spreadsheets' | 'presentations' | 'pdf' | 'images' | 'videos' | 'other'
export const FILE_TYPES: FileType[] = ['documents', 'spreadsheets', 'presentations', 'pdf', 'images', 'videos', 'other']

/** 列表里的一个文件（GET /api/files） */
export interface CenterFile {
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
  senderName?: string | null
  conversationId: string
  conversationType: 'channel' | 'group' | 'dm' | 'self'
  teamId?: string | null
  starred: boolean
  /** 消息发出的时间 */
  createdAt: string
}

interface FilePage {
  files: CenterFile[]
  nextCursor?: string | null
}

export interface FileFilter {
  scope: FileScope
  type?: FileType | null
  q?: string
  sender?: string | null
  conversation?: string | null
}

export interface FileOverview {
  received: number
  mine: number
  starred: number
  senders: { userId: string; displayName?: string | null; avatarUrl?: string | null; count: number; latest: string }[]
  conversations: { conversationId: string; type: 'channel' | 'group' | 'dm' | 'self'; teamId?: string | null; count: number; latest: string }[]
}

export const fileCenterKey = ['files', 'center'] as const
export const fileOverviewKey = ['files', 'overview'] as const

/** 文件列表，一页 30 个往后翻；筛选条件变了就是另一份缓存 */
export function useFileCenter(filter: FileFilter, limit = 30) {
  return useInfiniteQuery({
    queryKey: [...fileCenterKey, filter, limit] as const,
    queryFn: ({ pageParam }) => {
      const query = new URLSearchParams()
      if (filter.scope !== 'all') query.set('scope', filter.scope)
      if (filter.type) query.set('type', filter.type)
      if (filter.q?.trim()) query.set('q', filter.q.trim())
      if (filter.sender) query.set('sender', filter.sender)
      if (filter.conversation) query.set('conversation', filter.conversation)
      if (pageParam) query.set('cursor', pageParam)
      query.set('limit', String(limit))
      return api<FilePage>(`/api/files?${query}`)
    },
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor ?? null,
  })
}

/** 左边栏的数字、按同事和按聊天的分组 */
export function useFileOverview() {
  return useQuery({ queryKey: fileOverviewKey, queryFn: () => api<FileOverview>('/api/files/overview') })
}

/** 收藏 / 取消收藏：先在所有列表里改掉星星，失败了重新拉 */
export function useStarFile() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: ({ id, starred }: { id: string; starred: boolean }) =>
      api<void>(`/api/files/${id}/star`, { method: starred ? 'PUT' : 'DELETE' }),
    onMutate: ({ id, starred }) => {
      client.setQueriesData<InfiniteData<FilePage>>({ queryKey: fileCenterKey }, (data) =>
        data && {
          ...data,
          pages: data.pages.map((p) => ({ ...p, files: p.files.map((f) => (f.id === id ? { ...f, starred } : f)) })),
        },
      )
    },
    onError: () => void client.invalidateQueries({ queryKey: fileCenterKey }),
    onSettled: () => {
      void client.invalidateQueries({ queryKey: fileOverviewKey })
      // 「收藏」那一页要多出 / 少掉这一行
      void client.invalidateQueries({ queryKey: fileCenterKey, predicate: (q) => (q.queryKey[2] as FileFilter | undefined)?.scope === 'starred' })
    },
  })
}
