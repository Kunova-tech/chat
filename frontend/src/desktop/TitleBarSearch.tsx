import { useQueries, useQuery } from '@tanstack/react-query'
import { Fragment, type ReactNode, useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useLocation, useNavigate } from 'react-router'
import { useMe } from '../api/account'
import { api } from '../api/client'
import { conversationPath, conversationsKey, useConversationList } from '../api/conversations'
import { useOpenChat } from '../api/chats'
import { useTeams } from '../api/teams'
import type { Conversation, Person, SearchHit, SearchPage } from '../api/types'
import { useColleagues } from '../api/users'
import { ConversationAvatar } from '../chat/ConversationAvatar'
import { conversationTitle, othersIn, usePeopleMap } from '../chat/names'
import { matchConversations } from '../search/matchConversations'
import { SearchHitContent } from '../search/SearchHitContent'
import { searchHitPath } from '../search/searchHitPath'
import { PersonAvatar } from '../chat/PersonAvatar'
import { Avatar } from '../ui/Avatar'
import { HashIcon, SearchIcon } from '../ui/icons'
import '../styles/search.css'

/** 停多久才去服务器搜消息：边打字边发请求太浪费 */
const PAUSE_MS = 300
/** 下拉里最多几条消息和文件；更多的去搜索页看 */
const PEEK_LIMIT = 8
/** 下拉里最多几个同事；更多的去搜索页看 */
const PEOPLE_LIMIT = 4

/** 下拉上面的分类（2026-12 改版草图）：全部 / 消息 / 文件 / 同事 / 频道，Tab 键依次换 */
const CATEGORIES = ['all', 'messages', 'files', 'people', 'channels'] as const
type Category = (typeof CATEGORIES)[number]

type Row =
  | { kind: 'chat'; conversation: Conversation; title: string }
  | { kind: 'person'; person: Person }
  | { kind: 'hit'; hit: SearchHit }
  | { kind: 'all' }

/** 每一行自己的标记。选中行记这个而不是第几行：消息结果晚到会把行往下挤，记行号的话选中的就变成别的了 */
const rowKey = (row: Row) =>
  row.kind === 'chat'
    ? `chat:${row.conversation.id}`
    : row.kind === 'person'
      ? `person:${row.person.id}`
      : row.kind === 'hit'
        ? `hit:${row.hit.messageId}`
        : 'all'

/**
 * 顶部的搜索框，桌面版唯一的搜索框（搜索页上不再放一个）。
 * 打字时下面出下拉：名字对得上的会话马上出，停一下再出名字或邮箱对得上的同事（点了开私聊）和最新几条消息、文件，
 * 最后一行去全部结果。
 * Enter 打开选中的那行，没选中就去搜索页。在搜索页时框里是当前的搜索词，去了别的页面就清空。
 * Ctrl+K 把光标放进来；Esc 先关下拉，再按一次放弃没搜的字并离开。
 */
export function TitleBarSearch({ autoFocus = false }: { autoFocus?: boolean }) {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const location = useLocation()
  const me = useMe().data
  // 名字对得上的会话：我的聊天，加上所有团队的频道（和侧栏、角标用同一份缓存）
  const members = usePeopleMap(null)
  const myChats = useConversationList(null).data ?? []
  const teams = useTeams().data ?? []
  const teamLists = useQueries({
    queries: teams.map((team) => ({
      queryKey: conversationsKey(team.id),
      queryFn: () => api<Conversation[]>(`/api/teams/${team.id}/conversations`),
    })),
  })
  const conversations = [...myChats, ...teamLists.flatMap((q) => q.data ?? [])]
  const input = useRef<HTMLInputElement>(null)
  const listId = useId()

  const onSearchPage = location.pathname === '/search'
  const q = onSearchPage ? (new URLSearchParams(location.search).get('q') ?? '') : ''
  const [text, setText] = useState(q)
  const [open, setOpen] = useState(false)
  const [activeKey, setActiveKey] = useState<string | null>(null)
  const [category, setCategory] = useState<Category>('all')
  const openChat = useOpenChat()

  // 地址变了（搜了别的词、后退、去了别的页面）框里跟着变
  const [lastQ, setLastQ] = useState(q)
  if (q !== lastQ) {
    setLastQ(q)
    setText(q)
    setActiveKey(null)
  }
  // 去了别的页面（换了聊天、团队）：收起下拉，放弃没搜的字。去搜索页时框里的字就是搜的词，留着
  const [lastPath, setLastPath] = useState(location.pathname)
  if (location.pathname !== lastPath) {
    setLastPath(location.pathname)
    if (!onSearchPage) {
      setText(q)
      setOpen(false)
      setActiveKey(null)
    }
  }

  const words = text.trim()
  const [paused, setPaused] = useState(words)
  useEffect(() => {
    const timer = setTimeout(() => setPaused(words), PAUSE_MS)
    return () => clearTimeout(timer)
  }, [words])

  const showList = open && words !== ''
  const peek = useQuery({
    queryKey: ['search', paused, 'peek'],
    queryFn: () => api<SearchPage>(`/api/search?q=${encodeURIComponent(paused)}&limit=${PEEK_LIMIT}`),
    enabled: showList && paused !== '',
  })
  const colleagues = useColleagues(paused, showList && paused !== '', PEOPLE_LIMIT)
  // 还在等停顿或等服务器时不显示上一个词的结果，免得一闪一闪
  const waiting = paused !== words || peek.isPending
  const hits = !waiting && peek.data ? peek.data.results : []

  const chats = me
    ? matchConversations(
        conversations.map((c) => ({ conversation: c, title: conversationTitle(c, members, me.id, t) })),
        words,
        (c) => c.title,
      )
    : []
  // 已经在「会话」里出现的私聊对象不再列一遍
  const shown = new Set(
    me ? chats.filter((c) => c.conversation.type === 'dm').flatMap((c) => othersIn(c.conversation, me.id)) : [],
  )
  const people =
    paused === words && colleagues.data && !colleagues.isPlaceholderData
      ? colleagues.data.filter((p) => !shown.has(p.id))
      : []
  // 分类：私聊算「同事」，频道和小群算「频道」；文件名对上的结果算「文件」
  const messageHits = hits.filter((h) => !h.fileName)
  const fileHits = hits.filter((h) => h.fileName)
  const dmChats = chats.filter((c) => c.conversation.type === 'dm')
  const roomChats = chats.filter((c) => c.conversation.type !== 'dm')
  const more = peek.data?.hasMore ? '+' : ''
  const counts: Record<Category, string> = {
    all: `${chats.length + people.length + hits.length}${more}`,
    messages: `${messageHits.length}${more}`,
    files: `${fileHits.length}${more}`,
    people: `${dmChats.length + people.length}`,
    channels: `${roomChats.length}`,
  }
  const chatRows = (list: typeof chats) => list.map((c) => ({ kind: 'chat' as const, ...c }))
  const personRows = people.map((person) => ({ kind: 'person' as const, person }))
  const hitRows = (list: SearchHit[]) => list.map((hit) => ({ kind: 'hit' as const, hit }))
  const picked: Row[] =
    category === 'messages'
      ? hitRows(messageHits)
      : category === 'files'
        ? hitRows(fileHits)
        : category === 'people'
          ? [...chatRows(dmChats), ...personRows]
          : category === 'channels'
            ? chatRows(roomChats)
            : [...chatRows(chats), ...personRows, ...hitRows(messageHits), ...hitRows(fileHits)]
  const rows: Row[] = showList ? [...picked, { kind: 'all' as const }] : []
  // 每一行属于哪一段（段落小标题）：会话、同事、消息、文件
  const groupOf = (row: Row) =>
    row.kind === 'chat'
      ? category === 'channels'
        ? t('titlebar.tabs.channels')
        : t('titlebar.chats')
      : row.kind === 'person'
        ? t('titlebar.people')
        : row.kind === 'hit'
          ? row.hit.fileName
            ? t('titlebar.tabs.files')
            : t('titlebar.tabs.messages')
          : ''
  const optionId = (i: number) => `${listId}-${i}`
  // 选中的那行现在排第几；那行没了（结果变了）就是没选中
  const active = activeKey === null ? -1 : rows.findIndex((row) => rowKey(row) === activeKey)

  // 读屏软件听到的：在搜、出错了，或者找到几个会话几条消息
  const status = !showList
    ? ''
    : waiting
      ? t('titlebar.searching')
      : peek.isError
        ? t('errors.unknown')
        : t('titlebar.found', { chats: chats.length, people: people.length, messages: hits.length })

  // 从侧栏点「搜索消息」进来、还没搜词时，光标直接放进框里
  useEffect(() => {
    if (onSearchPage && !q) input.current?.focus()
  }, [onSearchPage, q])

  // 网页版顶栏先放的是假框，点进去才换成这个：一出来就把光标放进来（autoFocus 属性在 React 里不触发 onFocus，下拉不会开）
  useEffect(() => {
    if (autoFocus) input.current?.focus()
  }, [autoFocus])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        input.current?.focus()
        input.current?.select()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const seeAll = () => {
    if (!words) return
    setOpen(false)
    navigate(`/search?q=${encodeURIComponent(words)}`)
    input.current?.select()
  }

  const choose = (row: Row) => {
    if (row.kind === 'all') return seeAll()
    if (row.kind === 'person') {
      // 和这个人开私聊（已经有就是原来那个）。打开了才收起下拉；没打开就留着，下拉里说一声
      openChat.mutate([row.person.id], {
        onSuccess: (conversation) => {
          setOpen(false)
          setText('')
          input.current?.blur()
          navigate(conversationPath(conversation))
        },
      })
      return
    }
    setOpen(false)
    setText('')
    input.current?.blur()
    navigate(row.kind === 'chat' ? conversationPath(row.conversation) : searchHitPath(row.hit))
  }

  return (
    <form
      className="titlebar-search"
      role="search"
      onSubmit={(e) => {
        e.preventDefault()
        seeAll()
      }}
    >
      <SearchIcon />
      <input
        ref={input}
        type="search"
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={showList}
        aria-controls={listId}
        aria-activedescendant={showList && active >= 0 ? optionId(active) : undefined}
        value={text}
        maxLength={100}
        placeholder={t('search.placeholder')}
        aria-label={t('search.label')}
        autoComplete="off"
        onChange={(e) => {
          setText(e.target.value)
          setOpen(true)
          setActiveKey(null)
          openChat.reset()
        }}
        onFocus={() => setOpen(true)}
        onBlur={() => {
          setOpen(false)
          setActiveKey(null)
        }}
        onKeyDown={(e) => {
          // 中文输入法还在选字时的 Enter、方向键是给输入法的（和发消息的输入框一样）
          if (e.nativeEvent.isComposing || e.keyCode === 229) return
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            if (!words) return
            e.preventDefault()
            if (!showList) {
              setOpen(true)
              return
            }
            const step = e.key === 'ArrowDown' ? 1 : -1
            // 在所有行里循环：最后一行再往下回到第一行，第一行往上到最后一行
            const next = active < 0 && step < 0 ? rows.length - 1 : (active + step + rows.length) % rows.length
            setActiveKey(rowKey(rows[next]))
            // 下拉太长时滚到选中的那行（光标一直在输入框里，浏览器不会自己滚）
            document.getElementById(optionId(next))?.scrollIntoView?.({ block: 'nearest' })
          } else if (e.key === 'Tab' && showList && !e.altKey && !e.ctrlKey) {
            // 下拉开着：Tab 换分类（Shift+Tab 往回）
            e.preventDefault()
            const i = CATEGORIES.indexOf(category)
            setCategory(CATEGORIES[(i + (e.shiftKey ? -1 : 1) + CATEGORIES.length) % CATEGORIES.length])
            setActiveKey(null)
          } else if (e.key === 'Enter') {
            e.preventDefault()
            const row = showList && active >= 0 ? rows[active] : undefined
            if (row) choose(row)
            else seeAll()
          } else if (e.key === 'Escape') {
            e.preventDefault()
            if (showList) {
              setOpen(false)
              setActiveKey(null)
            } else {
              setText(q)
              input.current?.blur()
            }
          }
        }}
      />
      {!text && <kbd className="titlebar-kbd">Ctrl K</kbd>}
      <span className="visually-hidden" role="status">
        {status}
      </span>

      {/* 下拉开着时后面的页面压暗一点（草图）；按下去等于点到外面，收起下拉 */}
      {showList && <div className="titlebar-scrim" aria-hidden="true" />}
      {showList && (
        // 在下拉里任何地方（行、空白、滚动条）按下鼠标都不让输入框失焦，不然下拉先关掉，点不到
        <div className="titlebar-results" onMouseDown={(e) => e.preventDefault()}>
          <div className="titlebar-cats" role="group" aria-label={t('titlebar.tabs.label')}>
            {CATEGORIES.map((c) => (
              <button
                key={c}
                type="button"
                tabIndex={-1}
                className="titlebar-cat"
                aria-pressed={category === c}
                onClick={() => {
                  setCategory(c)
                  setActiveKey(null)
                }}
              >
                {t(`titlebar.tabs.${c}`)}
                {!waiting && counts[c] !== '0' && <span className="titlebar-cat-count">{counts[c]}</span>}
              </button>
            ))}
          </div>
          <ul id={listId} role="listbox" aria-label={t('search.label')}>
            {rows.map((row, i) => {
              // 和上一行不是一段：先画这一段的小标题
              const heading = row.kind !== 'all' && (i === 0 || groupOf(rows[i - 1]) !== groupOf(row)) && (
                <li role="presentation" className="titlebar-results-group">
                  {groupOf(row)}
                </li>
              )
              const option = (className: string, children: ReactNode) => (
                <li
                  id={optionId(i)}
                  role="option"
                  aria-selected={i === active}
                  className={`titlebar-option ${className}${i === active ? ' is-active' : ''}`}
                  onClick={() => choose(row)}
                  onMouseMove={() => i !== active && setActiveKey(rowKey(row))}
                >
                  {children}
                </li>
              )
              if (row.kind === 'chat') {
                const c = row.conversation
                return (
                  <Fragment key={c.id}>
                    {heading}
                    {option(
                      'titlebar-option-chat',
                      <>
                        <span className="titlebar-option-icon">
                          {c.type === 'channel' ? (
                            <HashIcon />
                          ) : (
                            me ? (
                              <ConversationAvatar conversation={c} members={members} meId={me.id} title={row.title} size={24} />
                            ) : (
                              <Avatar name={row.title} seed={c.id} size={24} />
                            )
                          )}
                        </span>
                        <span className="titlebar-option-text name-clip" title={row.title}>
                          {row.title}
                        </span>
                        {/* 每个团队都有「综合」，频道后面带上团队名才分得清 */}
                        {c.teamId && (
                          <span className="titlebar-option-team name-clip">{teams.find((x) => x.id === c.teamId)?.name}</span>
                        )}
                      </>,
                    )}
                  </Fragment>
                )
              }
              if (row.kind === 'person') {
                const p = row.person
                return (
                  <Fragment key={p.id}>
                    {heading}
                    {option(
                      'titlebar-option-chat',
                      <>
                        <span className="titlebar-option-icon">
                          <PersonAvatar name={p.displayName} userId={p.id} size={24} src={p.avatarUrl} />
                        </span>
                        <span className="titlebar-option-text name-clip" title={p.displayName}>
                          {p.displayName}
                        </span>
                        {/* 同名的人靠邮箱分清 */}
                        <span className="titlebar-option-team name-clip">{p.email}</span>
                      </>,
                    )}
                  </Fragment>
                )
              }
              if (row.kind === 'hit') {
                return (
                  <Fragment key={row.hit.messageId}>
                    {heading}
                    {option(
                      `titlebar-option-hit${row.hit.fileName ? ' is-file' : ''}`,
                      <SearchHitContent hit={row.hit} q={paused} compact />,
                    )}
                  </Fragment>
                )
              }
              return (
                <Fragment key="all">
                  {openChat.isError && (
                    <li role="alert" className="titlebar-results-note">
                      {t('titlebar.openChatFailed')}
                    </li>
                  )}
                  {picked.length === 0 && (
                    <li role="presentation" className="titlebar-results-note">
                      {waiting ? t('titlebar.searching') : peek.isError ? t('errors.unknown') : t('titlebar.nothingHere')}
                    </li>
                  )}
                  {/* 最下面一行：键盘提示，右边「查看全部结果」（也是一个选项，Enter 没选中时也去这里） */}
                  {option(
                    'titlebar-option-all',
                    <>
                      <span className="titlebar-hints" aria-hidden="true">
                        <span><kbd>↑↓</kbd> {t('titlebar.hints.select')}</span>
                        <span><kbd>Enter</kbd> {t('titlebar.hints.open')}</span>
                        <span><kbd>Tab</kbd> {t('titlebar.hints.switch')}</span>
                      </span>
                      <span className="titlebar-option-text name-clip">{t('titlebar.seeAll', { q: words })}</span>
                    </>,
                  )}
                </Fragment>
              )
            })}
          </ul>
        </div>
      )}
    </form>
  )
}
