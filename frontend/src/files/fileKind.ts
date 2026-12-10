import type { TFunction } from 'i18next'
import { formatListTime } from '../lib/format'

/** 文件图标上的字和颜色：按 mime 分（后端按扩展名定好了 Word、Excel、PowerPoint 的 mime），认不出再看扩展名 */
export type FileBadge = 'doc' | 'xls' | 'ppt' | 'pdf' | 'img' | 'vid' | 'zip' | 'txt' | 'file'

export function fileBadge(mimeType: string, fileName: string): FileBadge {
  const mime = mimeType.toLowerCase()
  const ext = fileName.toLowerCase().split('.').pop() ?? ''
  if (mime.startsWith('image/')) return 'img'
  if (mime.startsWith('video/')) return 'vid'
  if (mime === 'application/pdf') return 'pdf'
  if (mime === 'application/msword' || ['doc', 'docx'].includes(ext)) return 'doc'
  if (mime === 'application/vnd.ms-excel' || ['xls', 'xlsx', 'csv'].includes(ext)) return 'xls'
  if (mime === 'application/vnd.ms-powerpoint' || ['ppt', 'pptx'].includes(ext)) return 'ppt'
  if (mime === 'application/zip' || ['zip', 'rar', '7z'].includes(ext)) return 'zip'
  if (mime === 'text/plain') return 'txt'
  return 'file'
}

/** 图标上的几个字母 */
export const BADGE_TEXT: Record<FileBadge, string> = {
  doc: 'DOC',
  xls: 'XLS',
  ppt: 'PPT',
  pdf: 'PDF',
  img: 'IMG',
  vid: 'VID',
  zip: 'ZIP',
  txt: 'TXT',
  file: 'FILE',
}

/** 列表里的时间：今天、昨天带上时刻（「今天 10:02」），更早只写日期 */
export function fileTime(iso: string, lang: string, t: TFunction, now = new Date()) {
  const d = new Date(iso)
  const day = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime()
  const diff = Math.round((day(now) - day(d)) / 86_400_000)
  if (diff === 0 || diff === 1) {
    const clock = new Intl.DateTimeFormat(lang === 'en' ? 'en' : 'zh-CN', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(d)
    return `${diff === 0 ? t('chat.today') : t('chat.yesterday')} ${clock}`
  }
  return formatListTime(iso, lang, t('chat.yesterday'), now)
}
