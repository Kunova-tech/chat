import { useTranslation } from 'react-i18next'
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type MouseEvent } from 'react'
import { createPortal } from 'react-dom'
import type { Message, Reaction } from '../api/types'
import { PersonAvatar } from './PersonAvatar'
import { CloseIcon } from '../ui/icons'
import { Sheet } from '../ui/Sheet'
import { Emoji } from './EmojiImg'
import { displayName, type MemberMap } from './names'
import { MOBILE, useMediaQuery } from './useMediaQuery'
import { useLongPress } from './useLongPress'

/** 读屏文字里最多写出几个人的名字，再多的写「等 N 人」 */
export const MAX_NAMES = 10

/** 鼠标停多久弹出名单、移开多久收起（移到名单上去的路上不收） */
const OPEN_DELAY = 300
const CLOSE_DELAY = 150

interface Props {
  message: Message
  members: MemberMap
  meId: string
  busy: boolean
  onReact: (emoji: string) => void
}

/**
 * 消息下面的一排「表情 + 人数」小标签：我点过的高亮，点一下加 / 取消我的。
 * 电脑上鼠标停上去弹出这个表情的名单卡；手机上长按任意一个，从底部升起整条消息的「回应」面板（像 Messenger）
 */
export function ReactionTags({ message, members, meId, busy, onReact }: Props) {
  const { t } = useTranslation()
  const phone = useMediaQuery(MOBILE)
  const [sheet, setSheet] = useState(false)
  const nameOf = (id: string) => (id === meId ? t('chat.youShort') : displayName(members, id, t))
  return (
    <div className="reactions">
      {message.reactions.map((r) => (
        <ReactionTag
          key={r.emoji}
          reaction={r}
          members={members}
          meId={meId}
          busy={busy}
          onReact={onReact}
          onHold={() => setSheet(true)}
        />
      ))}
      {phone && (
        <Sheet open={sheet} side="bottom" className="reactions-sheet" label={t('chat.reactionsTitle')} onClose={() => setSheet(false)}>
          <ReactionsPanel reactions={message.reactions} members={members} nameOf={nameOf} onClose={() => setSheet(false)} />
        </Sheet>
      )}
    </div>
  )
}

function ReactionTag({
  reaction: r,
  members,
  meId,
  busy,
  onReact,
  onHold,
}: Omit<Props, 'message'> & { reaction: Reaction; onHold: () => void }) {
  const { t } = useTranslation()
  const phone = useMediaQuery(MOBILE)
  const [anchor, setAnchor] = useState<DOMRect | null>(null)
  const timer = useRef<number | undefined>(undefined)
  const press = useLongPress(onHold, phone)
  const pressed = r.userIds.includes(meId)
  const nameOf = (id: string) => (id === meId ? t('chat.youShort') : displayName(members, id, t))
  const names = r.userIds.map(nameOf)
  const tip =
    names.length > MAX_NAMES
      ? t('chat.reactedByMany', {
          names: names.slice(0, MAX_NAMES).join(t('chat.nameSeparator')),
          count: names.length,
          rest: names.length - MAX_NAMES,
          emoji: r.emoji,
        })
      : t('chat.reactedBy', { names: names.join(t('chat.nameSeparator')), emoji: r.emoji })

  useEffect(() => () => window.clearTimeout(timer.current), [])
  const later = (fn: () => void, ms: number) => {
    window.clearTimeout(timer.current)
    timer.current = window.setTimeout(fn, ms)
  }
  // 手机上没有悬停，用长按
  const hover = phone
    ? {}
    : {
        onMouseEnter: (e: MouseEvent<HTMLButtonElement>) => {
          const el = e.currentTarget
          later(() => setAnchor(el.getBoundingClientRect()), anchor ? 0 : OPEN_DELAY)
        },
        onMouseLeave: () => later(() => setAnchor(null), CLOSE_DELAY),
      }

  return (
    <>
      <button
        type="button"
        className={`reaction${pressed ? ' is-mine' : ''}`}
        aria-pressed={pressed}
        disabled={busy}
        onClick={() => {
          window.clearTimeout(timer.current)
          setAnchor(null)
          onReact(r.emoji)
        }}
        {...press}
        {...hover}
      >
        <span aria-hidden="true"><Emoji emoji={r.emoji} /></span>
        <span className="reaction-count">{r.userIds.length}</span>
        <span className="visually-hidden">{tip}</span>
      </button>
      {anchor && (
        <ReactorsCard
          anchor={anchor}
          reaction={r}
          members={members}
          nameOf={nameOf}
          onEnter={() => window.clearTimeout(timer.current)}
          onLeave={() => later(() => setAnchor(null), CLOSE_DELAY)}
          onClose={() => setAnchor(null)}
        />
      )}
    </>
  )
}

/**
 * 手机上的「回应」面板（像 Messenger）：标题和 ×，一行一个人（头像、名字、右边是他点的表情），
 * 底下一排切换「全部」和每个表情（带人数）。每次打开都从「全部」开始（Sheet 关着时不渲染里面）
 */
function ReactionsPanel({
  reactions,
  members,
  nameOf,
  onClose,
}: {
  reactions: Reaction[]
  members: MemberMap
  nameOf: (id: string) => string
  onClose: () => void
}) {
  const { t } = useTranslation()
  const [tab, setTab] = useState<string | null>(null)
  const shown = reactions.find((r) => r.emoji === tab)
  // 「全部」：每人一行，按第一次出现的顺序；一个人点了几个表情就在右边并排
  const rows: { id: string; emojis: string[] }[] = []
  if (shown) {
    for (const id of shown.userIds) rows.push({ id, emojis: [shown.emoji] })
  } else {
    for (const r of reactions) {
      for (const id of r.userIds) {
        const row = rows.find((x) => x.id === id)
        if (row) row.emojis.push(r.emoji)
        else rows.push({ id, emojis: [r.emoji] })
      }
    }
  }
  return (
    <>
      <div className="reactions-sheet-head">
        <h2>{t('chat.reactionsTitle')}</h2>
        <button type="button" className="icon-button reactions-sheet-close" aria-label={t('common.close')} onClick={onClose}>
          <CloseIcon width={18} height={18} />
        </button>
      </div>
      <ul className="reactions-sheet-list">
        {rows.map(({ id, emojis }) => (
          <li key={id}>
            <PersonAvatar name={displayName(members, id, t)} userId={id} size={44} src={members.get(id)?.avatarUrl ?? null} />
            <span className="reactor-name">{nameOf(id)}</span>
            <span className="reactions-sheet-emojis">
              {emojis.map((e) => (
                <Emoji key={e} emoji={e} />
              ))}
            </span>
          </li>
        ))}
      </ul>
      <div className="reactions-sheet-tabs">
        <button type="button" aria-pressed={!shown} onClick={() => setTab(null)}>
          {t('chat.reactionsAll')}
        </button>
        {reactions.map((r) => (
          <button key={r.emoji} type="button" aria-pressed={shown === r} aria-label={`${r.emoji} ${r.userIds.length}`} onClick={() => setTab(r.emoji)}>
            <Emoji emoji={r.emoji} />
            <span>{r.userIds.length}</span>
          </button>
        ))}
      </div>
    </>
  )
}

/** 名单卡最上面一行：表情和人数 */
function ReactorsHead({ reaction: r }: { reaction: Reaction }) {
  return (
    <div className="reactors-head">
      <Emoji emoji={r.emoji} />
      <span>{r.userIds.length}</span>
    </div>
  )
}

/** 一行一个人：头像 + 名字（我显示成「你」） */
function ReactorList({
  reaction: r,
  members,
  nameOf,
  size,
}: {
  reaction: Reaction
  members: MemberMap
  nameOf: (id: string) => string
  size: number
}) {
  const { t } = useTranslation()
  return (
    <ul className="reactor-list">
      {r.userIds.map((id) => (
        <li key={id}>
          <PersonAvatar name={displayName(members, id, t)} userId={id} size={size} src={members.get(id)?.avatarUrl ?? null} />
          <span className="reactor-name">{nameOf(id)}</span>
        </li>
      ))}
    </ul>
  )
}

/**
 * 鼠标停在表情标签上弹出的名单（像 Teams）：上面是表情和人数，下面是头像和名字，人多了可以滚。
 * 贴在标签上方，上面放不下就放下方；放在 body 下，免得被消息列表的滚动区域裁掉。列表滚动、窗口变化时收起
 */
function ReactorsCard({
  anchor,
  reaction: r,
  members,
  nameOf,
  onEnter,
  onLeave,
  onClose,
}: {
  anchor: DOMRect
  reaction: Reaction
  members: MemberMap
  nameOf: (id: string) => string
  onEnter: () => void
  onLeave: () => void
  onClose: () => void
}) {
  const card = useRef<HTMLDivElement>(null)
  const [style, setStyle] = useState<CSSProperties>({ left: anchor.left, top: anchor.top, opacity: 0 })

  useLayoutEffect(() => {
    const box = card.current?.getBoundingClientRect()
    const width = box?.width ?? 0
    const height = box?.height ?? 0
    const gap = 6
    const above = anchor.top - gap - height
    const top = above >= 8 ? above : Math.min(anchor.bottom + gap, window.innerHeight - height - 8)
    setStyle({ left: Math.max(8, Math.min(anchor.left, window.innerWidth - width - 8)), top: Math.max(8, top) })
  }, [anchor])

  useEffect(() => {
    // 名单自己滚不算
    const onScroll = (e: Event) => {
      if (!card.current?.contains(e.target as Node)) onClose()
    }
    window.addEventListener('scroll', onScroll, true)
    window.addEventListener('resize', onClose)
    return () => {
      window.removeEventListener('scroll', onScroll, true)
      window.removeEventListener('resize', onClose)
    }
  }, [onClose])

  return createPortal(
    <div ref={card} className="reactors-card" style={style} aria-hidden="true" onMouseEnter={onEnter} onMouseLeave={onLeave}>
      <ReactorsHead reaction={r} />
      <ReactorList reaction={r} members={members} nameOf={nameOf} size={24} />
    </div>,
    document.body,
  )
}
