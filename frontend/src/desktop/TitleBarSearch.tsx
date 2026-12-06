import { useQueries, useQuery } from '@tanstack/react-query'
import { Fragment, type ReactNode, useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useLocation, useNavigate } from 'react-router'
import { useMe } from '../api/account'
import { api } from '../api/client'
import { conversationPath, conversationsKey, useConversationList } from '../api/conversations'
import { useTeams } from '../api/teams'
import type { Conversation, SearchHit, SearchPage } from '../api/types'
import { conversationAvatar, conversationTitle, othersIn, usePeopleMap } from '../chat/names'
import { matchConversations } from '../search/matchConversations'
import { SearchHitContent } from '../search/SearchHitContent'
import { searchHitPath } from '../search/searchHitPath'
import { Avatar } from '../ui/Avatar'
import { HashIcon, LockIcon, SearchIcon } from '../ui/icons'
import '../styles/search.css'

/** 停多久才去服务器搜消息：边打字边发请求太浪费 */
const PAUSE_MS = 300
/** 下拉里最多几条消息；更多的去搜索页看 */
const PEEK_LIMIT = 5

type Row =
  | { kind: 'chat'; conversation: Conversation; title: string }
  | { kind: 'hit'; hit: SearchHit }
  | { kind: 'all' }

/** 每一行自己的标记。选中行记这个而不是第几行：消息结果晚到会把行往下挤，记行号的话选中的就变成别的了 */
const rowKey = (row: Row) =>
  row.kind === 'chat' ? `chat:${row.conversation.id}` : row.kind === 'hit' ? `hit:${row.hit.messageId}` : 'all'

/**
 * 顶部的搜索框，桌面版唯一的搜索框（搜索页上不再放一个）。
 * 打字时下面出下拉：名字对得上的会话马上出，停一下再出最新几条消息和文件，最后一行去全部结果。
 * Enter 打开选中的那行，没选中就去搜索页。在搜索页时框里是当前的搜索词，去了别的页面就清空。
 * Ctrl+K 把光标放进来；Esc 先关下拉，再按一次放弃没搜的字并离开。
 */
export function TitleBarSearch() {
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
  const rows: Row[] = showList
    ? [
        ...chats.map((c) => ({ kind: 'chat' as const, ...c })),
        ...hits.map((hit) => ({ kind: 'hit' as const, hit })),
        { kind: 'all' as const },
      ]
    : []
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
        : t('titlebar.found', { chats: chats.length, messages: hits.length })

  // 从侧栏点「搜索消息」进来、还没搜词时，光标直接放进框里
  useEffect(() => {
    if (onSearchPage && !q) input.current?.focus()
  }, [onSearchPage, q])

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

      {showList && (
        // 在下拉里任何地方（行、空白、滚动条）按下鼠标都不让输入框失焦，不然下拉先关掉，点不到
        <div className="titlebar-results" onMouseDown={(e) => e.preventDefault()}>
          <ul id={listId} role="listbox" aria-label={t('search.label')}>
            {chats.length > 0 && (
              <li role="presentation" className="titlebar-results-group">
                {t('titlebar.chats')}
              </li>
            )}
            {rows.map((row, i) => {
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
                    {option(
                      'titlebar-option-chat',
                      <>
                        <span className="titlebar-option-icon">
                          {c.type === 'channel' ? (
                            c.isPrivate ? <LockIcon /> : <HashIcon />
                          ) : (
                            <Avatar
                              name={row.title}
                              seed={me ? (othersIn(c, me.id)[0] ?? c.id) : c.id}
                              size={24}
                              src={me ? conversationAvatar(c, members, me.id) : null}
                            />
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
              if (row.kind === 'hit') {
                return (
                  <Fragment key={row.hit.messageId}>
                    {i === chats.length && (
                      <li role="presentation" className="titlebar-results-group">
                        {t('titlebar.messages')}
                      </li>
                    )}
                    {option('titlebar-option-hit', <SearchHitContent hit={row.hit} q={paused} />)}
                  </Fragment>
                )
              }
              return (
                <Fragment key="all">
                  {hits.length === 0 && (
                    <>
                      <li role="presentation" className="titlebar-results-group">
                        {t('titlebar.messages')}
                      </li>
                      <li role="presentation" className="titlebar-results-note">
                        {waiting ? t('titlebar.searching') : peek.isError ? t('errors.unknown') : t('titlebar.noMessages')}
                      </li>
                    </>
                  )}
                  {option(
                    'titlebar-option-all',
                    <>
                      <SearchIcon />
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
