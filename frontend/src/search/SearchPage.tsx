import { useInfiniteQuery } from '@tanstack/react-query'
import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, Navigate, useLocation, useSearchParams } from 'react-router'
import { api } from '../api/client'
import type { SearchHit, SearchPage as Page } from '../api/types'
import { Button } from '../ui/Button'
import { ErrorNotice } from '../ui/ErrorNotice'
import { SearchIcon } from '../ui/icons'
import { hasDesktopTitleBar } from '../desktop/DesktopTitleBar'
import '../styles/search.css'
import { SearchHitContent } from './SearchHitContent'
import { searchHitPath } from './searchHitPath'

/** 搜索页：搜我所在的所有聊天和频道 */
export function SearchPage() {
  const { t } = useTranslation()
  const [params, setParams] = useSearchParams()
  const q = (params.get('q') ?? '').trim()
  const [text, setText] = useState(q)
  const input = useRef<HTMLInputElement>(null)

  // 从别处（后退、前进）改了地址里的 q，输入框跟着变
  const [lastQ, setLastQ] = useState(q)
  if (q !== lastQ) {
    setLastQ(q)
    setText(q)
  }

  const results = useInfiniteQuery({
    queryKey: ['search', q],
    queryFn: ({ pageParam }) =>
      api<Page>(`/api/search?q=${encodeURIComponent(q)}${pageParam ? `&before=${pageParam}` : ''}`),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => (last.hasMore ? (last.results.at(-1)?.messageId ?? null) : null),
    enabled: q !== '',
  })
  const hits = results.data?.pages.flatMap((p) => p.results) ?? []

  return (
    <div className="page search-page">
      <h1 className="page-title">{t('search.title')}</h1>
      <p className="page-lead">{t('search.lead')}</p>
      {/* 桌面版顶部的标题栏里已经有搜索框，这里不再放第二个 */}
      {hasDesktopTitleBar ? (
        !q && <p className="search-status">{t('titlebar.searchHint')}</p>
      ) : (
        <form
          className="search-form"
          role="search"
          onSubmit={(e) => {
            e.preventDefault()
            const next = text.trim()
            if (next) setParams({ q: next })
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
          <Button type="submit" disabled={!text.trim()}>
            {t('search.submit')}
          </Button>
        </form>
      )}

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
