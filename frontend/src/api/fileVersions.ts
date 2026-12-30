import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api, post } from './client'

/** 聊天里的文件改过的每一版（ADR-0039），新的在前 */
export interface FileVersion {
  number: number
  current: boolean
  by?: string
  byName?: string
  at: string
  size: number
}

export interface FileHistory {
  id: string
  version: number
  /** 能不能在线编辑：开了文档服务器、文件不太大、能在这个会话里发消息；PDF 只有发的人自己能 */
  canEdit: boolean
  canRestore: boolean
  versions: FileVersion[]
}

const historyKey = (id: string) => ['file-versions', id]

/** pollMs：等新的一版存好时隔一会儿问一次 */
export const useFileHistory = (attachmentId: string, enabled: boolean, pollMs: number | false) =>
  useQuery({
    queryKey: historyKey(attachmentId),
    queryFn: ({ signal }) => api<FileHistory>(`/api/files/${attachmentId}/versions`, { signal }),
    enabled,
    refetchInterval: pollMs,
    retry: false,
  })

export function useRestoreVersion(attachmentId: string) {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (number: number) => post<FileHistory>(`/api/files/${attachmentId}/versions/${number}/restore`),
    onSuccess: (history) => client.setQueryData(historyKey(attachmentId), history),
  })
}

/** 编辑器在哪、怎么开。config 带着后端的签名，原样交给编辑器 */
export interface FileEditorSetup {
  url: string
  config: Record<string, unknown>
  /** 为什么只能看：viewer 没有编辑权限，full 空间放不下新的一版；能改是 null */
  locked?: 'viewer' | 'full' | null
}

/** url 是 /api/files/<id>/editor（聊天里的）或 /api/drive/items/<id>/editor（「文件」页的） */
export const openFileEditor = (url: string, how: { mobile: boolean; dark: boolean; lang: string }) =>
  post<FileEditorSetup>(url, how)
