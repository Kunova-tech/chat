import { useState, type ReactNode } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { readReleases, type Release, type ReleaseContent } from '../api/releases'
import { formatDateTime } from '../lib/format'
import { ChevronDownIcon, GiftIcon } from '../ui/icons'
import { RichText } from './richText'
import '../styles/releases.css'

/** 按语言挑：英文的标题和正文都写了才显示英文，不然整篇中文，不混着来 */
export function wording(content: ReleaseContent, english: boolean) {
  const en = english && !!content.titleEn && !!content.bodyEn
  return en
    ? { en, title: content.titleEn, section: content.sectionEn, body: content.bodyEn, closing: content.closingEn }
    : { en, title: content.title, section: content.section, body: content.body, closing: content.closing }
}

export const useEnglish = () => useTranslation().i18n.language.startsWith('en')

/** 一篇的内容：列表小标题、正文、结束语。小标题和结束语没写就用默认的那句 */
export function ReleaseBody({ en, section, body, closing, placeholder }: {
  en: boolean
  section: string | null
  body: string | null
  closing: string | null
  placeholder?: string
}) {
  const { i18n } = useTranslation()
  const words = i18n.getFixedT(en ? 'en' : 'zh')
  return (
    <>
      <p className="release-section">{section || words('releases.section')}</p>
      {body ? <RichText html={body} /> : <p className="release-ghost">{placeholder}</p>}
      <p className="release-closing">{closing || words('releases.closing')}</p>
    </>
  )
}

/** 整张卡片（管理后台的列表、「更新内容」整页）：最新一条左边绿色，其余紫色，草稿黄色 */
export function ReleaseCard({ content, version, latest, draft, date, publisher, actions, id }: {
  content: ReleaseContent
  version: string
  latest?: boolean
  draft?: boolean
  date: string
  publisher?: string | null
  actions?: ReactNode
  id?: string
}) {
  const { t, i18n } = useTranslation()
  const { title, ...rest } = wording(content, useEnglish())
  return (
    <article className={`release-card${latest ? ' is-latest' : ''}${draft ? ' is-draft' : ''}`} id={id} aria-label={title ?? t('updates.untitled')}>
      <header className="release-head">
        <h2>{title ?? t('updates.untitled')}</h2>
        <span className="release-pill">{draft ? t('updates.draft') : version}</span>
        {latest && <span className="release-pill is-latest">{t('releases.latest')}</span>}
        {actions && <span className="release-actions">{actions}</span>}
      </header>
      <div className="release-inner">
        <ReleaseBody {...rest} placeholder={t('updates.noBody')} />
      </div>
      <p className="release-meta">
        {publisher && <span>{t('updates.by', { name: publisher })}</span>}
        <time dateTime={date}>{formatDateTime(date, i18n.language)}</time>
      </p>
    </article>
  )
}

/**
 * 铃铛里的一条条（电脑的面板、手机的整页）：没读的紫底加圆点，点标题展开、收起，点过才算读了。
 * 一打开最新那条就展开着；open 是点通知进来的那一条
 */
export function NoticeList({ releases, open }: { releases: Release[]; open?: string | null }) {
  const { t, i18n } = useTranslation()
  const client = useQueryClient()
  const english = useEnglish()
  const [opened, setOpened] = useState(() => new Set([open ?? releases[0]?.id]))
  const press = (r: Release) => {
    const next = new Set(opened)
    // 展开着、还没读的：点一下先算读了，不收起来
    if (opened.has(r.id) && r.read) next.delete(r.id)
    else next.add(r.id)
    setOpened(next)
    readReleases(client, r.id)
  }
  return (
    <ul className="news-list">
      {releases.map((r) => {
        const { title, ...rest } = wording(r.content, english)
        const expanded = opened.has(r.id)
        return (
          <li key={r.id} id={`release-${r.id}`} className={`news${r.read ? '' : ' is-unread'}`}>
            <button type="button" className="news-head" aria-expanded={expanded} onClick={() => press(r)}>
              <span className="release-gift" aria-hidden="true">
                <GiftIcon />
              </span>
              <span className="news-text">
                <span className="news-title">
                  {title}
                  {!r.read && <span className="visually-hidden">（{t('activity.unread')}）</span>}
                </span>
                <span className="news-when">
                  {r.version} · {formatDateTime(r.publishedAt, i18n.language)}
                </span>
              </span>
              {!r.read && <span className="news-dot" aria-hidden="true" />}
              <ChevronDownIcon className="news-chevron" />
            </button>
            {expanded && (
              <div className="news-body">
                <ReleaseBody {...rest} />
              </div>
            )}
          </li>
        )
      })}
    </ul>
  )
}
