import type { Ref } from 'react'
import { useTranslation } from 'react-i18next'
import { AtIcon } from '../ui/icons'
import type { Suggestion } from './mentions'
import { PersonAvatar } from './PersonAvatar'

/** 输入 @ 时字框上面的名单。第 i 个的元素 id 是 `${id}-${i}`，给字框的 aria-activedescendant 用 */
export function MentionList({ ref, id, suggestions, highlight, onHighlight, onChoose }: {
  ref?: Ref<HTMLUListElement>
  id: string
  suggestions: Suggestion[]
  highlight: number
  onHighlight: (i: number) => void
  onChoose: (s: Suggestion) => void
}) {
  const { t } = useTranslation()
  return (
    <ul ref={ref} className="mention-list" id={id} role="listbox" aria-label={t('chat.mentionSomeone')}>
      {suggestions.map((s, i) => (
        <li
          key={s.key}
          id={`${id}-${i}`}
          role="option"
          aria-selected={i === highlight}
          className={i === highlight ? 'is-highlighted' : undefined}
          // 用 mousedown，不让输入框先失去焦点
          onMouseDown={(e) => {
            e.preventDefault()
            onChoose(s)
          }}
          onMouseEnter={() => onHighlight(i)}
        >
          {s.userId ? (
            <PersonAvatar name={s.name} userId={s.userId} size={24} src={s.avatarUrl} />
          ) : (
            <span className="mention-all-icon" aria-hidden="true">
              <AtIcon width={15} height={15} />
            </span>
          )}
          <span className="mention-name name-clip" title={s.name}>
            {s.name}
          </span>
          {s.hint && <span className="mention-hint">{s.hint}</span>}
        </li>
      ))}
    </ul>
  )
}
