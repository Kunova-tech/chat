import { useInfiniteQuery } from '@tanstack/react-query'
import { useContext, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'
import { Link, Navigate, useLocation, useSearchParams } from 'react-router'
import { api } from '../api/client'
import type { SearchHit, SearchPage as Page } from '../api/types'
import { Button } from '../ui/Button'
import { ErrorNotice } from '../ui/ErrorNotice'
import { SearchIcon } from '../ui/icons'
import { ListEmpty } from '../ui/ListEmpty'
import { hasDesktopTitleBar } from '../desktop/DesktopTitleBar'
import { SearchSlot } from '../app/mobile/searchSlot'
import { useMobileShell } from '../app/mobile/useMobileShell'
import '../styles/search.css'
import { PeopleResults } from './PeopleResults'
import { DriveResults } from './DriveResults'
import { SearchHitContent } from './SearchHitContent'
import { searchHitPath } from './searchHitPath'

/** 打字停多久才搜：边打字边发请求太浪费（和桌面版顶部的搜索框一样） */
const PAUSE_MS = 300

/** 搜索页：先列名字或邮箱对得上的同事，再列我所在的所有聊天和频道里的消息和文件。边打字边搜，不用按按钮 */
export function SearchPage() {
  const { t } = useTranslation()
  const [params, setParams] = useSearchParams()
  const q = (params.get('q') ?? '').trim()
  const [text, setText] = useState(q)
  const input = useRef<HTMLInputElement>(null)

  // 从别处（后退、前进）改了地址里的 q，输入框跟着变。是自己打字改的就不动：不然词尾正在打的空格会被吃掉
  const [lastQ, setLastQ] = useState(q)
  if (q !== lastQ) {
    setLastQ(q)
    if (q !== text.trim()) setText(q)
  }

  // 停一下就把词写进地址（替换当前这条历史，后退不用一个字一个字地退），结果跟着变；清空了就回到没搜的样子
  useEffect(() => {
    const next = text.trim()
    if (next === q) return
    const timer = setTimeout(() => setParams(next ? { q: next } : {}, { replace: true }), PAUSE_MS)
    return () => clearTimeout(timer)
  }, [text, q, setParams])

  const results = useInfiniteQuery({
    queryKey: ['search', q],
    queryFn: ({ pageParam }) =>
      api<Page>(`/api/search?q=${encodeURIComponent(q)}${pageParam ? `&before=${pageParam.messageId}&beforeAt=${encodeURIComponent(pageParam.createdAt)}` : ''}`),
    // 带上最后一条的时间：那条消息这时被删掉了（团队删了）也能接着翻
    initialPageParam: null as SearchHit | null,
    getNextPageParam: (last) => (last.hasMore ? (last.results.at(-1) ?? null) : null),
    enabled: q !== '',
  })
  const hits = results.data?.pages.flatMap((p) => p.results) ?? []

  // 手机：搜索框放进顶部栏（返回旁边），和标签页顶上的搜索框在同一个地方；说明文字不要
  const mobile = useMobileShell()
  const slot = useContext(SearchSlot)

  const form = (
    <form
      className="search-form"
      role="search"
      onSubmit={(e) => {
        e.preventDefault()
        // Enter 不用等停顿，马上搜
        const next = text.trim()
        if (next && next !== q) setParams({ q: next }, { replace: true })
        input.current?.select()
      }}
    >
      <label htmlFor="search-q" className="visually-hidden">
        {t('search.label')}
      </label>
      <span className="search-field">
        <SearchIcon className="search-field-icon" />
        <input
          id="search-q"
          ref={input}
          className="input"
          type="search"
          value={text}
          maxLength={100}
          placeholder={t('search.placeholder')}
          autoFocus
          autoComplete="off"
          onChange={(e) => setText(e.target.value)}
        />
      </span>
    </form>
  )
  return (
    <div className="page search-page">
      {/* 和别的页面一样不放大标题：顶上的搜索框就说明了这是哪儿（标题留给读屏） */}
      <h1 className="visually-hidden">{t('search.title')}</h1>
      {/* 桌面版顶部的标题栏里已经有搜索框，这里不再放第二个 */}
      {hasDesktopTitleBar ? null : mobile ? (
        slot && createPortal(form, slot)
      ) : (
        form
      )}

      {/* 还没输入时和别的空页面一样：图标加一句说明（手机上以前是一片空白） */}
      {!q && (
        <ListEmpty icon={<SearchIcon />}>{hasDesktopTitleBar ? t('titlebar.searchHint') : t('search.idle')}</ListEmpty>
      )}
      {q && <PeopleResults q={q} />}
      {q && <DriveResults q={q} />}
      {q && <h2 className="search-group-title">{t('search.messages')}</h2>}
      {results.error ? <ErrorNotice error={results.error} /> : null}
      {q && results.isPending && <p className="search-status">{t('common.loading')}</p>}
      {q && results.isSuccess && (
        <p className="search-status" role="status">
          {hits.length === 0
            ? t('search.empty', { q })
            : t(results.hasNextPage ? 'search.countMore' : 'search.count', { count: hits.length })}
        </p>
      )}
      {hits.length > 0 && (
        <ol className="search-results">
          {hits.map((hit) => (
            <SearchResult key={hit.messageId} hit={hit} q={q} />
          ))}
        </ol>
      )}
      {results.hasNextPage && (
        <Button variant="quiet" busy={results.isFetchingNextPage} onClick={() => void results.fetchNextPage()}>
          {t('search.more')}
        </Button>
      )}
    </div>
  )
}

function SearchResult({ hit, q }: { hit: SearchHit; q: string }) {
  const { t } = useTranslation()
  return (
    <li>
      <Link className="search-result" to={searchHitPath(hit)} title={t('search.open')}>
        <SearchHitContent hit={hit} q={q} />
      </Link>
    </li>
  )
}

/** 以前每个团队有自己的搜索页（/t/{团队}/search），现在搜索是全局的：旧地址带着搜索词跳过来 */
export function OldTeamSearch() {
  const { search } = useLocation()
  return <Navigate to={`/search${search}`} replace />
}
