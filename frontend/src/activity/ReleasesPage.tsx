import { useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { useSearchParams } from 'react-router'
import { useReleases } from '../api/releases'
import { formatDate } from '../lib/format'
import { ReleaseNotes } from '../releases/ReleaseNotes'
import { ErrorNotice } from '../ui/ErrorNotice'

/**
 * /activity/updates：所有的更新内容，新的在前（动态里点一条更新、「关于」里点版本进来）。
 * ?v=<id> 是点的那一版：滚到它那里
 */
export function ReleasesPage() {
  const { t, i18n } = useTranslation()
  const [params] = useSearchParams()
  const releases = useReleases()
  const asked = params.get('v')
  const list = releases.data ?? []
  const found = list.some((r) => r.id === asked)

  useEffect(() => {
    if (found) document.getElementById(`release-${asked}`)?.scrollIntoView?.({ block: 'start' })
  }, [asked, found])

  return (
    <div className="page releases-page">
      <h1 className="page-title">{t('releases.title')}</h1>
      <ErrorNotice error={releases.error} />
      {releases.isPending && <p className="empty">{t('common.loading')}</p>}
      {releases.data?.length === 0 && <p className="empty">{t('releases.empty')}</p>}
      {list.map((r, i) => (
        <ReleaseNotes
          key={r.id}
          id={`release-${r.id}`}
          version={r.version}
          date={formatDate(r.publishedAt, i18n.language)}
          items={r.items}
          mark={i === 0 ? t('releases.latest') : undefined}
        />
      ))}
    </div>
  )
}
