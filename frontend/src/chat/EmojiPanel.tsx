import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { SearchIcon } from '../ui/icons'
import { EMOJI_CATEGORIES, emojiName, searchEmoji, useEmojiSet, type EmojiCategory } from './emoji'
import { useRecentEmoji } from './recentEmoji'

type Section = 'recent' | EmojiCategory

/** 底部分类按钮上的图标 */
const ICONS: Record<Section, string> = {
  recent: '🕘',
  smileys: '😀',
  hands: '👋',
  people: '🧑',
  animals: '🐻',
  food: '🍔',
  travel: '🚗',
  activities: '⚽',
  objects: '💡',
  symbols: '🔣',
  flags: '🏳️',
}
const SECTIONS: Section[] = ['recent', ...EMOJI_CATEGORIES]

interface Props {
  onPick: (emoji: string) => void
  /** 我已经点过的表情显示成按下的 */
  isPressed?: (emoji: string) => boolean
  /** 打开时把光标放进搜索框（电脑上；手机上会弹出键盘，不放） */
  focusSearch?: boolean
}

/**
 * 和 Teams 一样的表情面板：上面搜索（中英文名字都能搜），中间是「最近用过」和各个分类，下面一排分类按钮跳过去。
 * 全套表情第一次打开时才加载；加载完之前只有「最近用过」。
 */
export function EmojiPanel({ onPick, isPressed, focusSearch = false }: Props) {
  const { t, i18n } = useTranslation()
  const set = useEmojiSet()
  const recent = useRecentEmoji((s) => s.list)
  const [query, setQuery] = useState('')
  const [active, setActive] = useState<Section>('recent')
  const search = useRef<HTMLInputElement>(null)
  const body = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (focusSearch) search.current?.focus()
  }, [focusSearch])

  const results = set && query.trim() ? searchEmoji(set, query) : null
  const sections: { key: Section; list: string[] }[] = [
    { key: 'recent', list: recent },
    ...(set?.categories ?? []).map((c) => ({ key: c.key, list: c.list.map((i) => i.emoji) })),
  ]

  const cell = (emoji: string) => {
    const name = emojiName(set?.byEmoji.get(emoji), i18n.language)
    return (
      <button
        key={emoji}
        type="button"
        className="emoji-cell"
        aria-label={emoji}
        title={name || undefined}
        aria-pressed={isPressed ? isPressed(emoji) : undefined}
        onClick={() => onPick(emoji)}
      >
        {emoji}
      </button>
    )
  }

  const jump = (key: Section) => {
    setQuery('')
    setActive(key)
    // 清掉搜索后分类要先画出来，下一帧再滚过去
    requestAnimationFrame(() => {
      const el = body.current?.querySelector<HTMLElement>(`[data-section="${key}"]`)
      if (body.current && el) body.current.scrollTop = el.offsetTop
    })
  }

  // 滚动时底部高亮当前看到的分类
  const spy = () => {
    const box = body.current
    if (!box || results) return
    let current: Section = 'recent'
    for (const el of box.querySelectorAll<HTMLElement>('[data-section]')) {
      if (el.offsetTop <= box.scrollTop + 8) current = el.dataset.section as Section
    }
    setActive(current)
  }

  return (
    <div className="emoji-panel">
      <label className="emoji-search">
        <input
          ref={search}
          type="search"
          value={query}
          placeholder={t('emoji.search')}
          aria-label={t('emoji.search')}
          onChange={(e) => {
            setQuery(e.target.value)
            if (body.current) body.current.scrollTop = 0
          }}
          onKeyDown={(e) => {
            // 回车选第一个搜到的
            if (e.key === 'Enter' && results?.length) {
              e.preventDefault()
              onPick(results[0].emoji)
            }
          }}
        />
        <SearchIcon width={16} height={16} aria-hidden="true" />
      </label>
      <div ref={body} className="emoji-body" onScroll={spy}>
        {results ? (
          results.length ? (
            <section aria-label={t('emoji.results')}>
              <h3 className="emoji-heading">{t('emoji.results')}</h3>
              <div className="emoji-grid">{results.map((r) => cell(r.emoji))}</div>
            </section>
          ) : (
            <p className="emoji-empty">{t('emoji.noResults')}</p>
          )
        ) : (
          sections.map((s) => (
            <section key={s.key} data-section={s.key} aria-label={t(`emoji.cat.${s.key}`)}>
              <h3 className="emoji-heading">{t(`emoji.cat.${s.key}`)}</h3>
              <div className="emoji-grid">{s.list.map(cell)}</div>
            </section>
          ))
        )}
      </div>
      <div className="emoji-tabs" role="toolbar" aria-label={t('emoji.categories')}>
        {SECTIONS.map((key) => (
          <button
            key={key}
            type="button"
            className={!results && active === key ? 'is-active' : undefined}
            aria-label={t(`emoji.cat.${key}`)}
            title={t(`emoji.cat.${key}`)}
            disabled={!set && key !== 'recent'}
            onClick={() => jump(key)}
          >
            {ICONS[key]}
          </button>
        ))}
      </div>
    </div>
  )
}
