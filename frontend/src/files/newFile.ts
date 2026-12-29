// 新建空白的表格、文档、演示（ADR-0041）：空白文件放在 blank/ 里，从那里拿一份、换上名字，像选了一个文件一样传上去。
// blank/ 里的来自 Euro-Office 的 document-templates（Apache 2.0，见 blank/LICENSE）：A4、16:9，中文、英文各一份
import { useQuery } from '@tanstack/react-query'
import { api, ApiError } from '../api/client'
import enDocx from './blank/en.docx?url'
import enPptx from './blank/en.pptx?url'
import enXlsx from './blank/en.xlsx?url'
import zhDocx from './blank/zh.docx?url'
import zhPptx from './blank/zh.pptx?url'
import zhXlsx from './blank/zh.xlsx?url'

export type NewFileKind = 'xlsx' | 'docx' | 'pptx'
export const NEW_FILE_KINDS: NewFileKind[] = ['xlsx', 'docx', 'pptx']

const BLANK = { zh: { xlsx: zhXlsx, docx: zhDocx, pptx: zhPptx }, en: { xlsx: enXlsx, docx: enDocx, pptx: enPptx } }
export const NEW_FILE_TYPE: Record<NewFileKind, string> = {
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
}

/** 服务器有没有在线编辑器：没有就不给「新建」，建了也写不了 */
export function useCanCreateFiles(): boolean {
  const { data } = useQuery({ queryKey: ['editor'], queryFn: () => api<{ url: string | null }>('/api/editor'), staleTime: Infinity })
  return !!data?.url
}

/** 填的名字变成文件名：自己写了扩展名的不重复加；「12/29」这种文件名里不能有的符号换成 - */
export function newFileName(typed: string, kind: NewFileKind): string {
  const name = typed.trim().replace(new RegExp(`\\.${kind}$`, 'i'), '').replace(/[\\/:*?"<>|]/g, '-').trim()
  return `${name}.${kind}`
}

/** 一份空白的，名字是 fileName */
export async function blankFile(kind: NewFileKind, fileName: string, lang: string): Promise<File> {
  const response = await fetch(BLANK[lang.startsWith('en') ? 'en' : 'zh'][kind]).catch(() => null)
  if (!response?.ok) throw new ApiError(response?.status ?? 0, response ? 'unknown' : 'network')
  return new File([await response.blob()], fileName, { type: NEW_FILE_TYPE[kind] })
}
