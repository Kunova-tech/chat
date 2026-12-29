import { useEffect, useRef } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { Navigate, useLocation, useSearchParams } from 'react-router'
import { readReleases, useReleases, useUnreadReleases, type Release } from '../api/releases'
import { useMobileShell } from '../app/mobile/useMobileShell'
import { Button } from '../ui/Button'
import { formatDateTime } from '../lib/format'
import { ErrorNotice } from '../ui/ErrorNotice'
import { PageBack } from '../ui/PageBack'
import { NoticeList, ReleaseBody, useEnglish, wording } from './ReleaseNotes'

/**
 * 滚到点的那一版。只动装着它的那一栏：scrollIntoView 会把外面每一层都滚一下，连 overflow: hidden 的整页也被推上去、
 * 滚不回来（chat/flash.ts 踩过同样的坑）
 */
function scrollToRelease(target: HTMLElement) {
  let box = target.parentElement
  while (box && !/auto|scroll/.test(getComputedStyle(box).overflowY)) box = box.parentElement
  if (box) box.scrollTop += target.getBoundingClientRect().top - box.getBoundingClientRect().top - 8
}

/** 电脑上的一版：左边版本号和时间（一条时间线），右边写了什么；窄的时候版本号在上面 */
function ReleaseEntry({ release: r, latest }: { release: Release; latest: boolean }) {
  const { t, i18n } = useTranslation()
  const { title, ...rest } = wording(r.content, useEnglish())
  return (
    <article id={`release-${r.id}`} className={`release-entry${latest ? ' is-latest' : ''}`} aria-label={title ?? undefined}>
      <p className="release-side">
        <strong>{r.version}</strong>
        {latest && <span className="release-pill is-latest">{t('releases.latest')}</span>}
        <time dateTime={r.publishedAt}>{formatDateTime(r.publishedAt, i18n.language)}</time>
      </p>
      <div className="release-sheet">
        <h2>{title}</h2>
        <ReleaseBody {...rest} />
      </div>
    </article>
  )
}

/** 以前在「动态」里的地址（旧通知、收藏）：带着 ?v= 去新的 */
export function OldReleasesRedirect() {
  const { search } = useLocation()
  return <Navigate to={`/updates${search}`} replace />
}

/**
 * /updates：所有的更新内容，新的在前。手机上点铃铛就是这一页，和电脑的面板一样一条条展开；
 * 电脑上（铃铛里「看全部更新」、「关于」里点版本、点通知）每条都完整显示，所以打开就算都读了。
 * 标题和返回钉在上面，只有下面的内容滚。?v=<id> 是点的那一版：滚到它那里
 */
export function ReleasesPage() {
  const { t } = useTranslation()
  const client = useQueryClient()
  const mobile = useMobileShell()
  const [params] = useSearchParams()
  const releases = useReleases()
  const unread = useUnreadReleases()
  const asked = params.get('v')
  const list = releases.data ?? []
  const at = list.findIndex((r) => r.id === asked)

  useEffect(() => {
    const target = document.getElementById(`release-${asked}`)
    if (at >= 0 && target) scrollToRelease(target)
  }, [asked, at])

  // 点通知进来的刚发布的那一版，本机的列表里可能还没有：拉一次
  const { refetch } = releases
  const looked = useRef<string | null>(null)
  const missing = asked !== null && releases.data !== undefined && at < 0
  useEffect(() => {
    if (!missing || looked.current === asked) return
    looked.current = asked
    void refetch()
  }, [missing, asked, refetch])

  // 手机上只有点进来的那一条算读了，别的点开才算
  const seen = mobile ? (at >= 0 ? asked : null) : ''
  useEffect(() => {
    if (unread > 0 && seen !== null) readReleases(client, seen || undefined)
  }, [client, unread, seen])

  const status = (
    <>
      <ErrorNotice error={releases.error} />
      {releases.isPending && <p className="empty">{t('common.loading')}</p>}
      {releases.data?.length === 0 && <p className="empty">{t('releases.empty')}</p>}
    </>
  )
  if (mobile) {
    return (
      <div className="page releases-page">
        {status}
        {list.length > 0 && (
          <>
            <Button variant="text" size="small" className="news-all" disabled={unread === 0} onClick={() => readReleases(client)}>
              {t('activity.markAllRead')}
            </Button>
            <NoticeList key={at >= 0 ? asked : ''} releases={list} open={at >= 0 ? asked : null} />
          </>
        )}
      </div>
    )
  }
  return (
    <div className="releases-full">
      <header className="releases-top">
        <PageBack />
        <h1>{t('releases.title')}</h1>
      </header>
      <div className="releases-scroll">
        <div className="releases-column">
          {status}
          {list.map((r, i) => (
            <ReleaseEntry key={r.id} release={r} latest={i === 0} />
          ))}
        </div>
      </div>
    </div>
  )
}
