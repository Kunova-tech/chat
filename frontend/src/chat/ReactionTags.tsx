import { useTranslation } from 'react-i18next'
import { useState } from 'react'
import type { Message, Reaction } from '../api/types'
import { Button } from '../ui/Button'
import { Dialog } from '../ui/Dialog'
import { Emoji } from './EmojiImg'
import { displayName, type MemberMap } from './names'
import { MOBILE, useMediaQuery } from './useMediaQuery'
import { useLongPress } from './useLongPress'

/** 提示里最多写出几个人的名字，再多的写「等 N 人」 */
export const MAX_NAMES = 10

interface Props {
  message: Message
  members: MemberMap
  meId: string
  busy: boolean
  onReact: (emoji: string) => void
}

/** 消息下面的一排「表情 + 人数」小标签：我点过的高亮，移上去（手机长按）看是谁点的，点一下加 / 取消我的 */
export function ReactionTags({ message, members, meId, busy, onReact }: Props) {
  return (
    <div className="reactions">
      {message.reactions.map((r) => (
        <ReactionTag key={r.emoji} reaction={r} members={members} meId={meId} busy={busy} onReact={onReact} />
      ))}
    </div>
  )
}

function ReactionTag({ reaction: r, members, meId, busy, onReact }: Omit<Props, 'message'> & { reaction: Reaction }) {
  const { t } = useTranslation()
  const phone = useMediaQuery(MOBILE)
  const [who, setWho] = useState(false)
  const press = useLongPress(() => setWho(true), phone)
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

  return (
    <>
      <button
        type="button"
        className={`reaction${pressed ? ' is-mine' : ''}`}
        aria-pressed={pressed}
        title={tip}
        disabled={busy}
        onClick={() => onReact(r.emoji)}
        {...press}
      >
        <span aria-hidden="true"><Emoji emoji={r.emoji} /></span>
        <span className="reaction-count">{r.userIds.length}</span>
        <span className="visually-hidden">{tip}</span>
      </button>
      {who && (
        <Dialog
          open
          title={t('chat.reactorsTitle', { emoji: r.emoji })}
          onClose={() => setWho(false)}
          actions={<Button onClick={() => setWho(false)}>{t('common.close')}</Button>}
        >
          <ul className="reactor-list">
            {names.map((name, i) => (
              <li key={r.userIds[i]}>{name}</li>
            ))}
          </ul>
        </Dialog>
      )}
    </>
  )
}
