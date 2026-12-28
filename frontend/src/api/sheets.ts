import { useQuery } from '@tanstack/react-query'
import { api } from './client'

/** 服务器读出来的 xlsx（GET /api/files/{id}/sheets，ADR-0037） */
export interface SheetStyle {
  b?: boolean
  bg?: string
  fg?: string
  al?: 'left' | 'center' | 'right'
}

export interface SheetData {
  name: string
  /** 第几列（0 起）、宽多少像素（0 是隐藏）；没写的用默认宽 */
  cols: { i: number; w: number }[]
  /** 第几行（1 起），每格是 [第几列（0 起）, 显示的字, styles 里的第几个] */
  rows: { r: number; c: [number, string, number][] }[]
  /** [第一行, 第一列, 最后一行, 最后一列]，行从 1 起、列从 0 起 */
  merges: [number, number, number, number][]
  hiddenRows: number[]
  /** 太大，只给了前面一部分 */
  cut: boolean
}

export interface Workbook {
  styles: SheetStyle[]
  sheets: SheetData[]
}

export const filePreviewUrl = (attachmentId: string) => `/api/files/${attachmentId}/preview`

/** 发出去的文件不会变，读过一次就不用再问 */
export const useWorkbook = (attachmentId: string) =>
  useQuery({
    queryKey: ['file-sheets', attachmentId],
    queryFn: ({ signal }) => api<Workbook>(`/api/files/${attachmentId}/sheets`, { signal }),
    staleTime: Infinity,
    gcTime: 5 * 60_000,
    retry: false,
  })
