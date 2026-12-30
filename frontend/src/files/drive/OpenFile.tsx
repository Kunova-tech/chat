import type { ReactNode } from 'react'
import type { DriveItem } from '../../api/drive'
import { driveFilePath, opensApart } from '../apart'
import type { PreviewPanel } from './DrivePreview'

/** 点了打开网盘里的一个文件：电脑上的表格、文档、PDF 是真的链接（开新标签页，中键、右键菜单也行），别的在这一页打开 */
export function OpenFile({ item, panel = null, className, label, onOpen, children }: {
  item: Pick<DriveItem, 'id' | 'name' | 'mimeType'>
  panel?: PreviewPanel
  className: string
  label?: string
  /** 在这一页打开 */
  onOpen: () => void
  children: ReactNode
}) {
  return opensApart(item) ? (
    <a href={driveFilePath(item.id, panel)} target="_blank" rel="noopener" className={className} aria-label={label}>
      {children}
    </a>
  ) : (
    <button type="button" className={className} aria-label={label} onClick={onOpen}>
      {children}
    </button>
  )
}
