import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { EventKind } from '../api/calendar'
import { useBackClose } from '../native/backStack'
import { ChevronDownIcon, CloseIcon, PlusIcon } from '../ui/icons'
import { SelectMenu } from '../ui/SelectMenu'
import { MenuIcon } from './kinds'
import { CREATE_KINDS } from './kindText'

/**
 * 手机右下角的「+」：点开往上展开六个（像谷歌日历）：生日、工作地点、专注时间、外出、任务、事件，
 * 每个左边是文字、右边是圆形图标；「+」变成「×」，点背景或 × 收起
 */
export function CreateFab({ onCreate }: { onCreate: (kind: EventKind) => void }) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  useBackClose(open, () => setOpen(false))

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false)
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [open])

  return (
    <>
      {open && <div className="cal-fab-scrim" aria-hidden="true" onClick={() => setOpen(false)} />}
      {open && (
        <ul className="cal-fab-menu" aria-label={t('calendar.newMenu')}>
          {CREATE_KINDS.map((kind) => (
            <li key={kind}>
              <button
                type="button"
                className="cal-fab-item"
                onClick={() => {
                  setOpen(false)
                  onCreate(kind)
                }}
              >
                <span className="cal-fab-label">{t(`calendar.kinds.${kind}`)}</span>
                <span className="cal-fab-icon">
                  <MenuIcon kind={kind} />
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
      <button
        type="button"
        className={`cal-fab${open ? ' is-open' : ''}`}
        aria-label={open ? t('calendar.closeMenu') : t('calendar.new')}
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
      >
        {open ? <CloseIcon width={24} height={24} /> : <PlusIcon width={24} height={24} />}
      </button>
    </>
  )
}

/** 电脑上「新建」旁边的 ▾：同样六个。点「新建」本身还是新建事件 */
export function CreateKindMenu({ onCreate }: { onCreate: (kind: EventKind) => void }) {
  const { t } = useTranslation()
  // 值总是空的：菜单只是用来挑一种新建，不记住选了哪个
  return (
    <SelectMenu<EventKind | ''>
      className="cal-new-more"
      value=""
      label={t('calendar.newMenu')}
      title={t('calendar.newMenu')}
      trigger={<ChevronDownIcon width={16} height={16} />}
      options={CREATE_KINDS.map((kind) => ({ value: kind, label: t(`calendar.kinds.${kind}`) }))}
      onChange={(kind) => {
        if (kind) onCreate(kind)
      }}
    />
  )
}
