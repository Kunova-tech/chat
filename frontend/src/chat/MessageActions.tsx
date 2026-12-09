import { useQueryClient } from '@tanstack/react-query'
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'
import { ApiError } from '../api/client'
import { conversationKey, markUnread, pinMessage, unpinMessage, usePinnedMessages } from '../api/conversations'
import { QUICK_EMOJI, type Message } from '../api/types'
import { copyText } from '../lib/clipboard'
import { errorMessage } from '../lib/errors'
import { passed } from '../lib/serverClock'
import { MoreIcon, PlusIcon, QuoteIcon } from '../ui/icons'
import { ConvoMenu, type ConvoMenuItem } from './ConvoMenu'
import { Emoji, EmojiText } from './EmojiImg'
import { EmojiPanel } from './EmojiPanel'
import { ForwardDialog } from './ForwardDialog'
import { editedTime } from './messageFormat'
import { plainText } from './inlineImages'
import { startReply } from './replyDraft'
import { stickerLabel } from './stickerText'
import { useRecentEmoji } from './recentEmoji'
import { holdUnread, isUnreadHeld, releaseUnread } from './unreadHold'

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
  /** 「删除」：弹窗里选为所有人撤回（还能撤回时）或只对我删除 */
  onDelete: () => void
  /** 打开编辑记录（手机面板顶部「编辑于 …」那行） */
  onHistory: () => void
}

/**
 * 一条消息的操作：电脑上是移上去出现的工具栏（常用表情、加表情、更多）加「更多」文字菜单，
 * 手机上是长按弹出的底部面板（同样的表情和菜单）。菜单项在 useActionItems 里按情况排好，两处共用。
 */
export function MessageActions(props: Props) {
  const { message: m, meId, phone, sheetOpen, onSheetClose } = props
  const { t, i18n } = useTranslation()
  const [picker, setPicker] = useState(false)
  const [menuAt, setMenuAt] = useState<{ x: number; y: number } | null>(null)
  const [note, setNote] = useState('')
  const [forwarding, setForwarding] = useState(false)
  const plus = useRef<HTMLButtonElement>(null)
  const more = useRef<HTMLButtonElement>(null)

  // 「已复制」几秒后自己消失
  useEffect(() => {
    if (!note) return
    const id = window.setTimeout(() => setNote(''), 2500)
    return () => window.clearTimeout(id)
  }, [note])

  const items = useActionItems(props, setNote, () => setForwarding(true))
  // 用过的表情记进面板的「最近用过」
  const onReact = (emoji: string) => {
    useRecentEmoji.getState().use(emoji)
    props.onReact(emoji)
  }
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
              <Emoji emoji={emoji} />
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
                anchor={plus}
                mine={props.mine}
                isPressed={mineReacted}
                onPick={(emoji) => {
                  closePicker(true)
                  onReact(emoji)
                }}
                onClose={closePicker}
              />
            )}
          </div>
          {/* 回复放在外面（像 Teams 的引号按钮），一点就在输入框上方引用这条，不用再进「更多」 */}
          {props.canReply && (
            <>
              <span className="msg-tool-sep" aria-hidden="true" />
              <button
                type="button"
                className="msg-tool"
                aria-label={t('chat.reply')}
                title={t('chat.reply')}
                onClick={() => {
                  setPicker(false)
                  startReply(m)
                }}
              >
                <QuoteIcon width={16} height={16} />
              </button>
            </>
          )}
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
          preview={m.sticker ? stickerLabel(m.sticker, t) : m.body || m.attachments.map((a) => a.fileName).join('、')}
          edited={m.editedAt ? t('chat.editedAt', { time: editedTime(m.editedAt, i18n.language) }) : null}
          onHistory={props.onHistory}
          items={items}
          isPressed={mineReacted}
          onReact={onReact}
          onClose={onSheetClose}
        />
      )}
      {forwarding && (
        <ForwardDialog
          message={m}
          onClose={(count) => {
            setForwarding(false)
            if (count > 0) setNote(t('chat.forwarded', { count }))
            else more.current?.focus()
          }}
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
 * 「更多」菜单和手机面板里的文字项，按情况排好：回复、复制、转发、置顶 / 取消置顶、标为未读、编辑、撤回。
 * 只有普通消息会走到这里（系统消息、通话记录、撤回的消息不是气泡，没有菜单），所以转发、置顶、标为未读不用再判断消息种类。
 */
function useActionItems(props: Props, setNote: (text: string) => void, openForward: () => void): ConvoMenuItem[] {
  const { t } = useTranslation()
  const client = useQueryClient()
  const { message: m, mine, canReply, onEdit, onDelete } = props
  // 只读缓存里的置顶（横幅负责拉）：这条已经置顶就给「取消置顶」；满 3 条时点置顶只给提示
  const pins = usePinnedMessages(m.conversationId, false)
  const pinned = pins.some((p) => p.messageId === m.id)

  const togglePin = async () => {
    if (!pinned && pins.length >= 3) return setNote(t('chat.pinLimit'))
    try {
      await (pinned ? unpinMessage(m.id) : pinMessage(m.id))
      void client.invalidateQueries({ queryKey: conversationKey(m.conversationId) })
    } catch (e) {
      setNote(e instanceof ApiError && e.code === 'too_many_pins' ? t('chat.pinLimit') : errorMessage(e, t))
    }
  }

  const markAsUnread = async () => {
    // 先拦住自动已读再发请求：服务器的 read.updated 比响应先到时，也不会被马上读回去
    const wasHeld = isUnreadHeld(m.conversationId)
    holdUnread(m.conversationId)
    try {
      await markUnread(m.conversationId, m.id)
      setNote(t('chat.markedUnread'))
    } catch (e) {
      if (!wasHeld) releaseUnread(m.conversationId)
      setNote(errorMessage(e, t))
    }
  }

  const items: ConvoMenuItem[] = []
  if (canReply) items.push({ key: 'reply', label: t('chat.reply'), onSelect: () => startReply(m) })
  if (m.body !== '') {
    items.push({
      key: 'copy',
      label: t('chat.copyText'),
      onSelect: () => {
        void copyText(plainText(m.body, '\n')).then((ok) => setNote(ok ? t('chat.copied') : t('chat.copyFailed')))
      },
    })
  }
  items.push({ key: 'forward', label: t('chat.forward'), onSelect: openForward })
  // 公告模式下的成员不能置顶（服务器也会拒绝）
  if (canReply) {
    items.push({
      key: 'pin',
      label: pinned ? t('chat.unpinMessage') : t('chat.pinMessage'),
      onSelect: () => void togglePin(),
    })
  }
  // 自己的消息不算未读（服务器的未读数跳过自己发的），标了也没有变化，所以不给
  if (!mine) items.push({ key: 'unread', label: t('chat.markUnread'), onSelect: () => void markAsUnread() })
  // 只有附件、没有文字的消息没什么可编辑的
  // 发出超过时限（默认 24 小时，按服务器时间）就不能再编辑、撤回；卡在边上时服务器回 409，由调用的地方提示
  if (mine && m.body !== '' && !passed(m.editableUntil)) items.push({ key: 'edit', label: t('chat.edit'), onSelect: onEdit })
  // 删除：谁的消息都能只对自己删；自己的、还能撤回的，弹窗里还能选为所有人撤回（DeleteMessageDialog）
  items.push({ key: 'delete', label: t('chat.delete'), danger: true, onSelect: onDelete })
  return items
}

/**
 * 手机上长按弹出的底部面板：编辑过的消息最上面一行「编辑于 … · 查看编辑记录」（手机没有悬停，点它打开编辑记录），
 * 然后一排常用表情，下面是文字菜单。用原生 <dialog>，自带焦点限制和 Esc
 */
function ActionSheet({ title, preview, edited, onHistory, items, isPressed, onReact, onClose }: {
  title: string
  /** 长按的是哪条：面板常常盖住那条消息，顶部写出它的前两行（贴纸写「贴纸 😂」，只有附件写文件名） */
  preview: string
  /** 「编辑于 今天 20:25」；没编辑过是 null */
  edited: string | null
  onHistory: () => void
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
      {preview && (
        <p className="msg-sheet-preview">
          <EmojiText text={preview} />
        </p>
      )}
      {edited && (
        <button type="button" className="msg-sheet-edited" onClick={() => done(onHistory)}>
          {edited} · {t('chat.editHistoryLink')}
        </button>
      )}
      <div className="msg-sheet-emoji">
        {QUICK_EMOJI.map((emoji) => (
          <button
            key={emoji}
            type="button"
            aria-label={emoji}
            aria-pressed={isPressed(emoji)}
            onClick={() => done(() => onReact(emoji))}
          >
            <Emoji emoji={emoji} />
          </button>
        ))}
        <button type="button" aria-label={t('chat.react')} aria-expanded={all} onClick={() => setAll((v) => !v)}>
          <PlusIcon width={20} height={20} />
        </button>
      </div>
      {all && (
        <div className="msg-sheet-picker" role="group" aria-label={t('chat.react')}>
          <EmojiPanel isPressed={isPressed} onPick={(emoji) => done(() => onReact(emoji))} />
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

/** 面板大小，和 chat.css 的 .emoji-picker 一样 */
const PICKER_W = 360
const PICKER_H = 440

/**
 * 「+」打开的完整表情面板。挂在 body 上、固定定位（消息列表会裁掉超出的部分）：
 * 优先在按钮下面，放不下就在上面；自己的消息靠右对齐。点外面、滚动消息列表、改窗口大小都会关掉。
 */
function EmojiPicker({ anchor, mine, isPressed, onPick, onClose }: {
  anchor: React.RefObject<HTMLButtonElement | null>
  mine: boolean
  isPressed: (emoji: string) => boolean
  onPick: (emoji: string) => void
  onClose: (restoreFocus: boolean) => void
}) {
  const { t } = useTranslation()
  const ref = useRef<HTMLDivElement>(null)

  useLayoutEffect(() => {
    const panel = ref.current
    const box = anchor.current?.getBoundingClientRect()
    if (!panel || !box) return
    const width = Math.min(PICKER_W, window.innerWidth - 16)
    const height = Math.min(PICKER_H, window.innerHeight - 16)
    let top = box.bottom + 6
    if (top + height > window.innerHeight - 8) top = Math.max(8, box.top - 6 - height)
    const left = Math.min(Math.max(8, mine ? box.right - width : box.left), window.innerWidth - width - 8)
    panel.style.top = `${top}px`
    panel.style.left = `${left}px`
    panel.style.width = `${width}px`
    panel.style.height = `${height}px`
  }, [anchor, mine])

  useEffect(() => {
    const inside = (target: EventTarget | null) =>
      target instanceof Node && (ref.current?.contains(target) || anchor.current?.contains(target))
    const onDown = (e: PointerEvent) => {
      if (!inside(e.target)) onClose(false)
    }
    const onScroll = (e: Event) => {
      if (!inside(e.target)) onClose(false)
    }
    const onResize = () => onClose(false)
    document.addEventListener('pointerdown', onDown)
    document.addEventListener('scroll', onScroll, true)
    window.addEventListener('resize', onResize)
    return () => {
      document.removeEventListener('pointerdown', onDown)
      document.removeEventListener('scroll', onScroll, true)
      window.removeEventListener('resize', onResize)
    }
  }, [anchor, onClose])

  return createPortal(
    <div
      ref={ref}
      className="emoji-picker"
      role="group"
      aria-label={t('chat.react')}
      // 挂在 body 上，但 React 的事件还会冒到消息上：在这里拦住
      onClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        e.stopPropagation()
        if (e.key === 'Escape') onClose(true)
      }}
    >
      <EmojiPanel focusSearch isPressed={isPressed} onPick={onPick} />
    </div>,
    document.body,
  )
}
