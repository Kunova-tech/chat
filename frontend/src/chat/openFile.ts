// 在聊天里打开文件（ADR-0038）：点气泡里的文件、点引用，右边（手机上整屏）打开。
// 会话页（ConversationPage）用 FileOpener 给出「怎么打开」；不在会话页里（搜索结果这些）是 null，文件卡片照旧点了下载
import { createContext } from 'react'
import type { TFunction } from 'i18next'
import type { Attachment, FileQuote } from '../api/types'

/** 打开到哪里：第几页，或者哪张工作表的哪一格 */
export interface FilePlace {
  /** 第几版（ADR-0039），不写是最新的 */
  version?: number
  page?: number
  sheet?: string
  cell?: string
}

/** 这个文件是哪条消息里的 */
export interface FileSource {
  messageId: string
  seq: number
  senderId: string
  sentAt: string
}

export interface OpenedFile {
  file: Attachment
  source: FileSource
  place?: FilePlace
  /** 刚新建的：一打开就是编辑器（ADR-0041） */
  edit?: boolean
  /** 每点一次都不一样：同一个文件再点一次引用，也要再跳一次 */
  at: number
}

export interface FileOpening {
  openId: string | null
  open: (file: Attachment, source: FileSource, place?: FilePlace, edit?: boolean) => void
}

export const FileOpener = createContext<FileOpening | null>(null)

/** 和服务器一样：超过这么大的不在页面里打开 */
export const MAX_OPEN_BYTES = 50 * 1024 * 1024

const extension = (name: string) => /\.([a-z0-9]+)$/i.exec(name)?.[1].toLowerCase() ?? ''
const SHEETS = new Set(['xlsx', 'xlsm', 'xltx', 'xltm'])
const SLIDES = new Set(['ppt', 'pptx', 'odp'])
const PAGED = new Set(['doc', 'docx', 'odt', 'rtf', 'xls', 'ods', 'csv', ...SLIDES])

type Named = Pick<Attachment, 'fileName' | 'mimeType'>

/** 怎么看：表格是能选格子的，别的一页一页看；null 是不能在这里打开 */
export function openedAs(file: Named): 'sheet' | 'pages' | null {
  if (file.mimeType === 'application/pdf') return 'pages'
  const ext = extension(file.fileName)
  return SHEETS.has(ext) ? 'sheet' : PAGED.has(ext) ? 'pages' : null
}

const EDITABLE = new Set(['docx', 'xlsx', 'pptx', 'pdf'])

/** 能在线编辑的几种（ADR-0039），有版本；让不让编辑由服务器说 */
export const editableKind = (file: Named) => EDITABLE.has(extension(file.fileName))

/** PPT 按「张」数，别的按「页」 */
export const isSlides = (file: Named) => file.mimeType !== 'application/pdf' && SLIDES.has(extension(file.fileName))

/** 引用的是哪里：「第 2 页」「第 2 张」「补货明细 · B2：8」 */
export function quotePlace(quote: Pick<FileQuote, 'attachment' | 'page' | 'sheet' | 'cell' | 'text'>, t: TFunction): string {
  if (quote.cell) {
    const cell = `${quote.sheet} · ${quote.cell}`
    return quote.text ? t('openFile.cellValue', { cell, value: quote.text }) : cell
  }
  return t(quote.attachment && isSlides(quote.attachment) ? 'openFile.slide' : 'openFile.page', { n: quote.page ?? 1 })
}
