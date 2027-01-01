import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { SearchIcon } from '../ui/icons'
import {
  EMOJI_CATEGORIES, emojiName, searchEmoji, useEmojiSet, type EmojiCategory, type EmojiInfo, type EmojiSet,
} from './emoji'
import { EmojiCategoryIcon } from './emojiCategoryIcons'
import { Emoji } from './EmojiImg'
import { useRecentEmoji } from './recentEmoji'
import { chunksAt, planChunks, sameLayout, type Chunk, type GridLayout } from './emojiRows'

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
  /**
   * 手机输入框的表情面板（像 WhatsApp）：分类一排线条图标放在最上面，搜索框平时不画，
   * 点了底部的放大镜（searching）才在最上面换成搜索框。没有这一项时是电脑的样子
   */
  phone?: { searching: boolean; onSearchDone: () => void }
}

/**
 * 和 Teams 一样的表情面板：上面搜索（中英文名字都能搜），中间是「最近用过」和各个分类，下面一排分类按钮跳过去。
 * 全套表情第一次打开时才加载；加载完之前只有「最近用过」。
 * 近 1900 个表情先画看得见的，别的趁空闲补上（emojiRows.ts）：一次全画出来，手机上打开要等大半秒
 */
export function EmojiPanel({ onPick, isPressed, focusSearch = false, phone }: Props) {
  const { t, i18n } = useTranslation()
  const set = useEmojiSet()
  // 打开时是什么顺序就一直是什么顺序：刚点的马上挪到最前面的话，手指底下就换成了别的，连点几下点出来的都不一样。
  // 用过的照样记着，下次打开排在最前
  const [recent] = useState(() => useRecentEmoji.getState().list)
  const [query, setQuery] = useState('')
  const [active, setActive] = useState<Section>('recent')
  const search = useRef<HTMLInputElement>(null)
  const body = useRef<HTMLDivElement>(null)

  const searching = phone?.searching
  useEffect(() => {
    if (focusSearch || searching) search.current?.focus()
  }, [focusSearch, searching])
  // 手机上收起搜索框：搜的字也清掉，回到分类（在画的时候改，不用 effect 多画一遍）
  const [wasSearching, setWasSearching] = useState(searching)
  if (searching !== wasSearching) {
    setWasSearching(searching)
    if (!searching) setQuery('')
  }

  const results = useMemo(() => (set && query.trim() ? searchEmoji(set, query) : null), [set, query])
  const sections = useMemo(
    () => [
      { key: 'recent' as Section, list: recent },
      ...(set?.categories ?? []).map((c) => ({ key: c.key as Section, list: c.list.map((i) => i.emoji) })),
    ],
    [set, recent],
  )

  // 一行几个、多高，画出来以后量（手机、电脑不一样，面板也有宽有窄）；上次量的先拿来用，不对再改
  const [layout, setLayout] = useState<GridLayout | null>(lastLayout)
  const showingAll = results === null
  useLayoutEffect(() => {
    const box = body.current
    if (!box || !showingAll) return
    const measure = () => {
      const now = measureGrid(box)
      if (!now) return
      lastLayout = now
      setLayout((before) => (sameLayout(before, now) ? before : now))
    }
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const watch = new ResizeObserver(measure)
    watch.observe(box)
    return () => watch.disconnect()
  }, [set, showingAll])

  const plan = useMemo(() => (layout ? planChunks(sections.map((s) => s.list), layout) : null), [sections, layout])
  // 画过的块；换了切法（加载好了、宽窄变了）重新来
  const [drawn, setDrawn] = useState<{ plan: Chunk[][] | null; ids: ReadonlySet<number> }>({ plan: null, ids: NO_CHUNKS })
  const draw = useCallback((ids: number[]) => setDrawn((before) => {
    const had = before.plan === plan ? before.ids : NO_CHUNKS
    return before.plan === plan && ids.every((id) => had.has(id)) ? before : { plan, ids: new Set([...had, ...ids]) }
  }), [plan])
  const drawHere = useCallback((spare?: number) => {
    const box = body.current
    if (box && plan) draw(chunksAt(plan, box.scrollTop, box.clientHeight, spare))
  }, [plan, draw])
  useLayoutEffect(() => {
    if (showingAll) drawHere()
  }, [drawHere, showingAll])
  // 搜索时分类整个收起来了：回来重新从看得见的画起
  const [wasShowingAll, setWasShowingAll] = useState(showingAll)
  if (showingAll !== wasShowingAll) {
    setWasShowingAll(showingAll)
    setDrawn({ plan: null, ids: NO_CHUNKS })
  }
  // 剩下的趁空闲一次补一块，补完滚动就不用再画
  const next = plan && drawn.plan === plan ? plan.flat().find((c) => !drawn.ids.has(c.id))?.id : undefined
  useEffect(() => {
    if (next !== undefined && showingAll) return whenIdle(() => draw([next]))
  }, [next, showingAll, draw])

  // 外面每次重画都给一个新的 onPick：里面固定用一个，表情格子不跟着全部重画
  const latestPick = useRef(onPick)
  useLayoutEffect(() => {
    latestPick.current = onPick
  })
  const pick = useCallback((emoji: string) => latestPick.current(emoji), [])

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
      drawHere()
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

  const searchBox = (
    <label className="emoji-search">
      <input
        ref={search}
        type="search"
        value={query}
        placeholder={t('emoji.search')}
        aria-label={t('emoji.search')}
        onChange={(e) => {
          setQuery(e.target.value)
          setActive('recent')
          if (body.current) body.current.scrollTop = 0
        }}
        onKeyDown={(e) => {
          // 回车选第一个搜到的；没搜到（或表情还没加载完）也不能把外面的表单（比如「新建频道」）提交了
          if (e.key === 'Enter') {
            e.preventDefault()
            if (results?.length) onPick(results[0].emoji)
          }
          // 手机上 Esc 收起搜索框，回到分类（面板不关）
          if (e.key === 'Escape' && phone) {
            e.preventDefault()
            e.stopPropagation()
            phone.onSearchDone()
          }
        }}
      />
      <SearchIcon width={16} height={16} aria-hidden="true" />
    </label>
  )
  const tabs = (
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
          {phone ? <EmojiCategoryIcon section={key} /> : <Emoji emoji={ICONS[key]} />}
        </button>
      ))}
    </div>
  )
  const grid = (
    <div ref={body} className="emoji-body" onScroll={() => {
      // 滚得快时多画一点在前面，不露空白
      drawHere(2)
      spy()
    }}>
      <EmojiGrid set={set} sections={sections} results={results} language={i18n.language} isPressed={isPressed} onPick={pick}
        plan={plan} drawn={drawn.plan === plan ? drawn.ids : NO_CHUNKS} />
    </div>
  )

  // 手机（像 WhatsApp）：上面分类一排（搜索时换成搜索框），下面表情；电脑：上面搜索框，中间表情，下面分类
  return phone ? (
    <div className="emoji-panel is-phone">
      {searching ? searchBox : tabs}
      {grid}
    </div>
  ) : (
    <div className="emoji-panel">
      {searchBox}
      {grid}
      {tabs}
    </div>
  )
}

const NO_CHUNKS: ReadonlySet<number> = new Set()
/** 上次打开时量的格子，下次第一下就能照着画 */
let lastLayout: GridLayout | null = null

/** 量一下现在的格子；测试里（没有排版）量不出来，就全画 */
function measureGrid(box: HTMLElement): GridLayout | null {
  const cell = box.querySelector<HTMLElement>('.emoji-cell')
  const heading = box.querySelector<HTMLElement>('.emoji-heading')
  if (!cell || !heading) return null
  if (!cell.offsetHeight) return 'all'
  const cols = getComputedStyle(cell.parentElement!).gridTemplateColumns.split(' ').length
  return { cols, row: cell.offsetHeight, heading: heading.offsetHeight }
}

/** 浏览器空下来时做一点，返回取消。Safari 没有 requestIdleCallback，隔一小会儿做 */
function whenIdle(work: () => void): () => void {
  if (typeof requestIdleCallback === 'function') {
    const id = requestIdleCallback(work, { timeout: 500 })
    return () => cancelIdleCallback(id)
  }
  const id = window.setTimeout(work, 50)
  return () => window.clearTimeout(id)
}

interface CellsProps {
  set: EmojiSet | null
  language: string
  onPick: (emoji: string) => void
}

/** 中间那一大片表情。单独一层：点分类、高亮换了不用动它 */
const EmojiGrid = memo(function EmojiGrid({ sections, results, plan, drawn, isPressed, ...cells }: CellsProps & {
  sections: { key: Section; list: string[] }[]
  results: EmojiInfo[] | null
  /** 每个分类切成的块；还没量过是 null，先只画一个来量 */
  plan: Chunk[][] | null
  drawn: ReadonlySet<number>
  isPressed?: (emoji: string) => boolean
}) {
  const { t } = useTranslation()
  const found = useMemo(() => results?.map((r) => r.emoji), [results])
  // 哪些是按下的写成一串字：外面每次给的都是新函数，这样没变的块就不用重画
  const pressed = (list: string[]) => (isPressed ? list.filter(isPressed).join(' ') : undefined)
  if (found) {
    return found.length ? (
      <section aria-label={t('emoji.results')}>
        <h3 className="emoji-heading">{t('emoji.results')}</h3>
        <EmojiCells list={found} pressed={pressed(found)} {...cells} />
      </section>
    ) : (
      <p className="emoji-empty">{t('emoji.noResults')}</p>
    )
  }
  const probe = plan ? -1 : sections.findIndex((s) => s.list.length > 0)
  return sections.map((s, i) => (
    <section key={s.key} data-section={s.key} aria-label={t(`emoji.cat.${s.key}`)}>
      <h3 className="emoji-heading">{t(`emoji.cat.${s.key}`)}</h3>
      {i === probe && <EmojiCells list={s.list.slice(0, 1)} pressed={pressed(s.list.slice(0, 1))} {...cells} />}
      {plan?.[i].map((c) =>
        drawn.has(c.id) ? (
          <EmojiCells key={c.id} list={c.list} pressed={pressed(c.list)} {...cells} />
        ) : (
          <div key={c.id} style={{ height: c.height }} />
        ),
      )}
    </section>
  ))
})

/** 一块表情 */
const EmojiCells = memo(function EmojiCells({ list, pressed, set, language, onPick }: CellsProps & { list: string[]; pressed?: string }) {
  const on = pressed?.split(' ')
  return (
    <div className="emoji-grid">
      {list.map((emoji) => (
        <button
          key={emoji}
          type="button"
          className="emoji-cell"
          aria-label={emoji}
          title={emojiName(set?.byEmoji.get(emoji), language) || undefined}
          aria-pressed={on?.includes(emoji)}
          onClick={() => onPick(emoji)}
        >
          <Emoji emoji={emoji} />
        </button>
      ))}
    </div>
  )
})
