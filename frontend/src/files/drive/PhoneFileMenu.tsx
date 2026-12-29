import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Sheet } from '../../ui/Sheet'

export interface PhoneFileAction {
  key: string
  label: string
  /** 右边灰的小字：第几版、几条评论 */
  value?: string
  icon: ReactNode
  act: () => void
}

/** 手机上看文件时 ⋯ 从下面升起的单子：文件名、完成，下面几组 */
export function PhoneFileMenu({ open, name, groups, onClose }: {
  open: boolean
  name: string
  groups: PhoneFileAction[][]
  onClose: () => void
}) {
  const { t } = useTranslation()
  return (
    <Sheet open={open} onClose={onClose} side="bottom" label={t('drive.preview.actions')}>
      <div className="file-sheet-head">
        <p className="name-clip">{name}</p>
        <button type="button" onClick={onClose}>{t('openFile.done')}</button>
      </div>
      {groups.map((group) => (
        <div key={group[0].key} className="me-list">
          {group.map((row) => (
            <button key={row.key} type="button" className="me-row" onClick={() => {
              onClose()
              row.act()
            }}>
              {row.icon}
              {row.label}
              {row.value ? <span className="me-row-value">{row.value}</span> : null}
            </button>
          ))}
        </div>
      ))}
    </Sheet>
  )
}
