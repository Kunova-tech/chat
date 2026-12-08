import { memo, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { SearchIcon } from '../ui/icons'
import {
  EMOJI_CATEGORIES, emojiName, searchEmoji, useEmojiSet, type EmojiCategory, type EmojiInfo, type EmojiSet,
} from './emoji'
import { SPRITE_SHOW_PX, spriteLoader, useEmojiSprites, type SpriteLoader } from './emojiSprites'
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

  const results = useMemo(() => (set && query.trim() ? searchEmoji(set, query) : null), [set, query])
  const sections = useMemo(
    () => [
      { key: 'recent' as Section, list: recent },
      ...(set?.categories ?? []).map((c) => ({ key: c.key as Section, list: c.list.map((i) => i.emoji) })),
    ],
    [set, recent],
  )

  // 拼图：先画「最近用过」和正在看的分类，再在后台把剩下的画完；搜索时先画搜到的
  const sprites = spriteLoader(set)
  useEffect(() => {
    if (!sprites) return
    sprites.want(Array.from({ length: sprites.count }, (_, i) => i))
    sprites.want(sprites.spritesOf(recent))
  }, [sprites, recent])
  useEffect(() => {
    if (!sprites) return
    const list = results ? results.map((r) => r.emoji) : sections.find((s) => s.key === active)?.list
    if (list) sprites.want(sprites.spritesOf(list.slice(0, 120)))
  }, [sprites, active, results, sections])

  // 跳到某个分类时滚动会触发 spy，滚完之前别让它把高亮改回别的
  const jumping = useRef(false)
  const jump = (key: Section) => {
    setQuery('')
    setActive(key)
    jumping.current = true
    // 清掉搜索后分类要先画出来，下一帧再滚过去
    requestAnimationFrame(() => {
      const el = body.current?.querySelector<HTMLElement>(`[data-section="${key}"]`)
      if (body.current && el) body.current.scrollTop = el.offsetTop
      requestAnimationFrame(() => (jumping.current = false))
    })
  }

  // 滚动时底部高亮当前看到的分类；一帧最多算一次
  const spyFrame = useRef(0)
  const spy = () => {
    if (spyFrame.current || jumping.current) return
    spyFrame.current = requestAnimationFrame(() => {
      spyFrame.current = 0
      const box = body.current
      if (!box || results || jumping.current) return
      let current: Section = 'recent'
      for (const el of box.querySelectorAll<HTMLElement>('[data-section]')) {
        if (el.offsetTop <= box.scrollTop + 8) current = el.dataset.section as Section
      }
      setActive(current)
    })
  }
  useEffect(() => () => cancelAnimationFrame(spyFrame.current), [])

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
        <EmojiGrid
          set={set}
          sprites={sprites}
          sections={sections}
          results={results}
          language={i18n.language}
          isPressed={isPressed}
          onPick={onPick}
        />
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


interface GridProps {
  set: EmojiSet | null
  sprites: SpriteLoader | null
  language: string
  isPressed?: (emoji: string) => boolean
  onPick: (emoji: string) => void
}

/**
 * 中间那一大片表情（全套近 1900 个按钮）。单独一层、只在内容变了才重画：
 * 点分类、滚动时只换底部高亮，不能每次把所有按钮重画一遍（会卡）。
 */
const EmojiGrid = memo(function EmojiGrid({ sections, results, ...grid }: GridProps & {
  sections: { key: Section; list: string[] }[]
  results: EmojiInfo[] | null
}) {
  const { t } = useTranslation()
  const found = useMemo(() => results?.map((r) => r.emoji), [results])
  if (found) {
    return found.length ? (
      <EmojiSection label={t('emoji.results')} list={found} {...grid} />
    ) : (
      <p className="emoji-empty">{t('emoji.noResults')}</p>
    )
  }
  return sections.map((s) => <EmojiSection key={s.key} section={s.key} label={t(`emoji.cat.${s.key}`)} list={s.list} {...grid} />)
})

/** 一个分类。只在它用到的拼图画好时重画，别的分类的拼图画好不碰它 */
const EmojiSection = memo(function EmojiSection({ section, label, list, set, sprites, language, isPressed, onPick }:
  GridProps & { section?: Section; label: string; list: string[] }) {
  const used = useMemo(() => sprites?.spritesOf(list) ?? [], [sprites, list])
  // 用到的拼图有哪些画好了，拼成一个字符串：没变就不重画
  const ready = useEmojiSprites((s) => (s.failed ? 'failed' : used.map((i) => s.urls[i] ?? '').join(' ')))
  const { urls } = useEmojiSprites.getState()

  const face = (emoji: string) => {
    const at = ready === 'failed' ? undefined : sprites?.position(emoji)
    if (!at) return emoji
    const url = urls[at.sprite]
    if (!url) return <span className="emoji-loading" aria-hidden="true" />
    return (
      <span
        className="emoji-sprite"
        aria-hidden="true"
        style={{
          backgroundImage: `url(${url})`,
          backgroundPosition: `${-at.col * SPRITE_SHOW_PX}px ${-at.row * SPRITE_SHOW_PX}px`,
        }}
      />
    )
  }

  return (
    <section data-section={section} aria-label={label}>
      <h3 className="emoji-heading">{label}</h3>
      <div className="emoji-grid">
        {list.map((emoji) => (
          <button
            key={emoji}
            type="button"
            className="emoji-cell"
            aria-label={emoji}
            title={emojiName(set?.byEmoji.get(emoji), language) || undefined}
            aria-pressed={isPressed ? isPressed(emoji) : undefined}
            onClick={() => onPick(emoji)}
          >
            {face(emoji)}
          </button>
        ))}
      </div>
    </section>
  )
})
