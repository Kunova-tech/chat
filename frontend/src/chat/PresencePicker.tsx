import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  PRESENCE_CHOICES,
  shownStatusOf,
  useMyPresence,
  useSetMyPresence,
  type PresenceChoice,
  type PresenceStatus,
} from '../api/conversations'
import { CheckIcon, ChevronDownIcon } from '../ui/icons'
import { Sheet } from '../ui/Sheet'
import { ConvoMenu, type ConvoMenuItem } from './ConvoMenu'
import { hintOf, presenceDotClass } from './presence'

/** 文字旁边的状态标记（菜单里、名片上）：和头像角上的一样，只是不压着头像 */
export function PresenceMark({ status }: { status: PresenceStatus }) {
  return <span className={`${presenceDotClass(status)} is-inline`} aria-hidden="true" />
}

/** 电脑上菜单里的六个选项（竖栏头像角上、个人资料名字下面都用它） */
function useChoiceItems(choice: PresenceChoice, choose: (next: PresenceChoice) => void): ConvoMenuItem[] {
  const { t } = useTranslation()
  return PRESENCE_CHOICES.map((c) => {
    const hint = hintOf(c)
    return {
      key: c,
      label: t(`presence.${c}`),
      icon: <PresenceMark status={shownStatusOf(c)} />,
      hint: hint ? t(hint) : undefined,
      checked: c === choice,
      onSelect: () => choose(c),
    }
  })
}

/** 我现在的状态：标记用的状态、读屏读的文字 */
function useMine() {
  const { t } = useTranslation()
  const choice = useMyPresence().data ?? 'auto'
  const status = shownStatusOf(choice)
  // 菜单上选的叫什么就显示什么：显示为离线、显示为离开，不是「离线」「离开」
  return { choice, status, label: t(`presence.${choice}`) }
}

/**
 * 电脑版竖栏最下面自己头像角上的状态（像 Teams）：点了弹出菜单选在线、忙碌、请勿打扰、马上回来、显示为离开、显示为离线。
 * 头像本身照旧点了进设置；这个标记是单独的按钮，盖在头像右下角
 */
export function RailPresence() {
  const { t } = useTranslation()
  const { choice, status, label } = useMine()
  const set = useSetMyPresence()
  const items = useChoiceItems(choice, set.mutate)
  const button = useRef<HTMLButtonElement>(null)
  const [at, setAt] = useState<{ x: number; y: number } | null>(null)
  const open = () => {
    const box = button.current?.getBoundingClientRect()
    if (box) setAt({ x: box.right + 10, y: box.bottom })
  }
  return (
    <>
      <button
        ref={button}
        type="button"
        className="rail-presence"
        aria-label={t('presence.set', { status: label })}
        data-tip={label}
        aria-haspopup="menu"
        aria-expanded={at !== null}
        onClick={() => (at ? setAt(null) : open())}
      >
        <span className={presenceDotClass(status)} aria-hidden="true" />
      </button>
      {at && (
        <ConvoMenu
          x={at.x}
          y={at.y}
          label={t('presence.title')}
          className="presence-menu"
          items={items}
          onClose={(restoreFocus) => {
            setAt(null)
            if (restoreFocus) button.current?.focus()
          }}
        />
      )}
    </>
  )
}

/** 手机左上角头像菜单里的「状态」一行：点了从下面弹出选项 */
export function PresenceRow() {
  const { t } = useTranslation()
  const { status, label } = useMine()
  const [open, setOpen] = useState(false)
  return (
    <>
      <button type="button" className="me-row presence-row" aria-label={t('presence.set', { status: label })} onClick={() => setOpen(true)}>
        <PresenceMark status={status} />
        <span className="presence-row-text">{label}</span>
      </button>
      <PresenceSheet open={open} onClose={() => setOpen(false)} />
    </>
  )
}

/** 从下面弹出的状态选项（手机）：每项下面有说明，选中的打勾 */
function PresenceSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { t } = useTranslation()
  const { choice } = useMine()
  const set = useSetMyPresence()
  return (
    <Sheet open={open} onClose={onClose} side="bottom" label={t('presence.title')}>
      <div className="sheet-title">{t('presence.title')}</div>
      <div className="presence-options" role="radiogroup" aria-label={t('presence.title')}>
        {PRESENCE_CHOICES.map((c) => {
          const hint = hintOf(c)
          return (
            <button
              key={c}
              type="button"
              role="radio"
              aria-checked={c === choice}
              className="presence-option"
              onClick={() => {
                set.mutate(c)
                onClose()
              }}
            >
              <PresenceMark status={shownStatusOf(c)} />
              <span className="presence-option-text">
                <span>{t(`presence.${c}`)}</span>
                {hint && <small>{t(hint)}</small>}
              </span>
              {c === choice && <CheckIcon className="presence-option-check" />}
            </button>
          )
        })}
      </div>
    </Sheet>
  )
}

/**
 * 个人资料名字下面的状态（2026-12）：一颗小胶囊「● 在线 ▾」，点了选状态。电脑上在下面弹出菜单，手机上从下面弹出选项。
 * 和竖栏头像角上的状态是同一个
 */
export function StatusPill({ mobile }: { mobile: boolean }) {
  const { t } = useTranslation()
  const { choice, status, label } = useMine()
  const set = useSetMyPresence()
  const items = useChoiceItems(choice, set.mutate)
  const button = useRef<HTMLButtonElement>(null)
  const [at, setAt] = useState<{ x: number; y: number } | null>(null)
  const [sheet, setSheet] = useState(false)
  const open = () => {
    if (mobile) return setSheet(true)
    const box = button.current?.getBoundingClientRect()
    if (box) setAt({ x: box.left, y: box.bottom + 6 })
  }
  return (
    <>
      <button
        ref={button}
        type="button"
        className="status-pill"
        aria-label={t('presence.set', { status: label })}
        aria-haspopup={mobile ? 'dialog' : 'menu'}
        aria-expanded={at !== null || sheet}
        onClick={() => (at ? setAt(null) : open())}
      >
        <PresenceMark status={status} />
        {label}
        <ChevronDownIcon className="status-pill-chevron" aria-hidden="true" />
      </button>
      {at && (
        <ConvoMenu
          x={at.x}
          y={at.y}
          label={t('presence.title')}
          className="presence-menu"
          items={items}
          onClose={(restoreFocus) => {
            setAt(null)
            if (restoreFocus) button.current?.focus()
          }}
        />
      )}
      <PresenceSheet open={sheet} onClose={() => setSheet(false)} />
      {set.isError && (
        <span className="field-warning" role="alert">
          {t('presence.failed')}
        </span>
      )}
    </>
  )
}

/** 头像角上我自己的状态标记（手机顶栏的头像上），只是显示 */
export function MyPresenceDot() {
  const { status } = useMine()
  return <span className={presenceDotClass(status)} aria-hidden="true" />
}
