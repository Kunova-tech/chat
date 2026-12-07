import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { QUICK_EMOJI, REACTION_EMOJI, type Message } from '../api/types'
import { copyText } from '../lib/clipboard'
import { MoreIcon, PlusIcon } from '../ui/icons'
import { ConvoMenu, type ConvoMenuItem } from './ConvoMenu'
import { startReply } from './replyDraft'

interface Props {
  message: Message
  /** 我的 id：我点过的表情才显示成按下的 */
  meId: string
  mine: boolean
  /** 公告模式下的成员不能发消息，也就不给「回复」 */
  canReply: boolean
  /** 手机：不显示悬停工具栏，长按后（sheetOpen）弹底部面板 */
  phone: boolean
  sheetOpen: boolean
  onSheetClose: () => void
  onReact: (emoji: string) => void
  onEdit: () => void
  onRecall: () => void
}

/**
 * 一条消息的操作：电脑上是移上去出现的工具栏（常用表情、加表情、更多）加「更多」文字菜单，
 * 手机上是长按弹出的底部面板（同样的表情和菜单）。菜单项在 useActionItems 里按情况排好，两处共用。
 */
export function MessageActions(props: Props) {
  const { message: m, meId, phone, sheetOpen, onSheetClose, onReact } = props
  const { t } = useTranslation()
  const [picker, setPicker] = useState(false)
  const [menuAt, setMenuAt] = useState<{ x: number; y: number } | null>(null)
  const [note, setNote] = useState('')
  const plus = useRef<HTMLButtonElement>(null)
  const more = useRef<HTMLButtonElement>(null)

  // 「已复制」几秒后自己消失
  useEffect(() => {
    if (!note) return
    const id = window.setTimeout(() => setNote(''), 2500)
    return () => window.clearTimeout(id)
  }, [note])

  const items = useActionItems(props, setNote)
  const mineReacted = (emoji: string) => m.reactions.some((r) => r.emoji === emoji && r.userIds.includes(meId))

  const closePicker = useCallback((restoreFocus: boolean) => {
    setPicker(false)
    if (restoreFocus) plus.current?.focus()
  }, [])

  return (
    <>
      {!phone && (
        <div className="msg-tools" role="toolbar" aria-label={t('chat.messageActions')}>
          {QUICK_EMOJI.map((emoji) => (
            <button
              key={emoji}
              type="button"
              className="msg-tool msg-tool-emoji"
              aria-label={emoji}
              aria-pressed={mineReacted(emoji)}
              onClick={() => onReact(emoji)}
            >
              {emoji}
            </button>
          ))}
          <div className="msg-tool-wrap">
            <button
              ref={plus}
              type="button"
              className="msg-tool"
              aria-label={t('chat.react')}
              title={t('chat.react')}
              aria-expanded={picker}
              onClick={() => setPicker((v) => !v)}
            >
              <PlusIcon width={16} height={16} />
            </button>
            {picker && (
              <EmojiPicker
                onPick={(emoji) => {
                  closePicker(true)
                  onReact(emoji)
                }}
                onClose={closePicker}
              />
            )}
          </div>
          <button
            ref={more}
            type="button"
            className="msg-tool"
            aria-label={t('chat.moreActions')}
            title={t('chat.moreActions')}
            aria-haspopup="menu"
            aria-expanded={menuAt !== null}
            onClick={(e) => {
              const box = e.currentTarget.getBoundingClientRect()
              setPicker(false)
              setMenuAt((open) => (open ? null : { x: box.left, y: box.bottom + 4 }))
            }}
          >
            <MoreIcon width={16} height={16} />
          </button>
        </div>
      )}
      {menuAt && (
        <ConvoMenu
          x={menuAt.x}
          y={menuAt.y}
          label={t('chat.messageActions')}
          items={items}
          onClose={(restoreFocus) => {
            setMenuAt(null)
            if (restoreFocus) more.current?.focus()
          }}
        />
      )}
      {phone && sheetOpen && (
        <ActionSheet
          title={t('chat.messageActions')}
          items={items}
          isPressed={mineReacted}
          onReact={onReact}
          onClose={onSheetClose}
        />
      )}
      {/* 一直在页面里（里面的字才会被读屏软件念出来）；绝对定位，不占消息的位置 */}
      <span className="msg-note" role="status">
        {note}
      </span>
    </>
  )
}

/**
 * 「更多」菜单和手机面板里的文字项，按情况排好：回复、复制、编辑、撤回。
 * Task 3 在「回复 / 复制」后面接上：转发、置顶 / 取消置顶、标为未读（先放在这里的 items 里，两处菜单自动都有）。
 */
function useActionItems(props: Props, setNote: (text: string) => void): ConvoMenuItem[] {
  const { t } = useTranslation()
  const { message: m, mine, canReply, onEdit, onRecall } = props
  const items: ConvoMenuItem[] = []
  if (canReply) items.push({ key: 'reply', label: t('chat.reply'), onSelect: () => startReply(m) })
  if (m.body !== '') {
    items.push({
      key: 'copy',
      label: t('chat.copyText'),
      onSelect: () => {
        void copyText(m.body).then((ok) => setNote(ok ? t('chat.copied') : t('chat.copyFailed')))
      },
    })
  }
  // 只有附件、没有文字的消息没什么可编辑的
  if (mine && m.body !== '') items.push({ key: 'edit', label: t('chat.edit'), onSelect: onEdit })
  if (mine) items.push({ key: 'recall', label: t('chat.recall'), danger: true, onSelect: onRecall })
  return items
}

/** 手机上长按弹出的底部面板：上面一排常用表情，下面是文字菜单。用原生 <dialog>，自带焦点限制和 Esc */
function ActionSheet({ title, items, isPressed, onReact, onClose }: {
  title: string
  items: ConvoMenuItem[]
  isPressed: (emoji: string) => boolean
  onReact: (emoji: string) => void
  onClose: () => void
}) {
  const { t } = useTranslation()
  const ref = useRef<HTMLDialogElement>(null)
  const [all, setAll] = useState(false)

  useEffect(() => {
    const dialog = ref.current
    if (dialog && !dialog.open) dialog.showModal?.()
  }, [])

  // 先关掉再做事：关的时候焦点才会回到原来的地方
  const done = (action: () => void) => {
    ref.current?.close?.()
    action()
  }

  return (
    <dialog
      ref={ref}
      className="msg-sheet"
      aria-label={title}
      onClose={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
      onClick={(e) => {
        if (e.target === ref.current) done(() => {})
      }}
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.preventDefault()
          done(() => {})
        }
      }}
    >
      <div className="msg-sheet-emoji">
        {QUICK_EMOJI.map((emoji) => (
          <button
            key={emoji}
            type="button"
            aria-label={emoji}
            aria-pressed={isPressed(emoji)}
            onClick={() => done(() => onReact(emoji))}
          >
            {emoji}
          </button>
        ))}
        <button type="button" aria-label={t('chat.react')} aria-expanded={all} onClick={() => setAll((v) => !v)}>
          <PlusIcon width={20} height={20} />
        </button>
      </div>
      {all && (
        <div className="msg-sheet-emoji" role="group" aria-label={t('chat.react')}>
          {REACTION_EMOJI.map((emoji) => (
            <button
              key={emoji}
              type="button"
              aria-label={emoji}
              aria-pressed={isPressed(emoji)}
              onClick={() => done(() => onReact(emoji))}
            >
              {emoji}
            </button>
          ))}
        </div>
      )}
      <div className="msg-sheet-menu" role="menu" aria-label={title}>
        {items.map((item) => (
          <button
            key={item.key}
            type="button"
            role="menuitem"
            className={item.danger ? 'is-danger' : undefined}
            onClick={() => done(item.onSelect)}
          >
            {item.label}
          </button>
        ))}
      </div>
    </dialog>
  )
}

/** 「+」打开的完整表情面板 */
function EmojiPicker({ onPick, onClose }: { onPick: (emoji: string) => void; onClose: (restoreFocus: boolean) => void }) {
  const { t } = useTranslation()
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    ref.current?.querySelector('button')?.focus()
  }, [])
  useEffect(() => {
    const onDown = (e: PointerEvent) => {
      if (!ref.current?.parentElement?.contains(e.target as Node)) onClose(false)
    }
    document.addEventListener('pointerdown', onDown)
    return () => document.removeEventListener('pointerdown', onDown)
  }, [onClose])
  return (
    <div
      ref={ref}
      className="emoji-picker"
      role="group"
      aria-label={t('chat.react')}
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.stopPropagation()
          onClose(true)
        }
      }}
    >
      {REACTION_EMOJI.map((emoji) => (
        <button key={emoji} type="button" onClick={() => onPick(emoji)} aria-label={emoji}>
          {emoji}
        </button>
      ))}
    </div>
  )
}
