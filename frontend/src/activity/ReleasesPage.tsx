import { useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { useSearchParams } from 'react-router'
import { useReleases } from '../api/releases'
import { formatDate } from '../lib/format'
import { ReleaseNotes } from '../releases/ReleaseNotes'
import { ErrorNotice } from '../ui/ErrorNotice'

/**
 * 滚到点的那一版。只动装着它的那一栏：scrollIntoView 会把外面每一层都滚一下，连 overflow: hidden 的整页也被推上去、
 * 滚不回来（chat/flash.ts 踩过同样的坑）
 */
function scrollToRelease(target: HTMLElement) {
  let box = target.parentElement
  while (box && !/auto|scroll/.test(getComputedStyle(box).overflowY)) box = box.parentElement
  if (box) box.scrollTop += target.getBoundingClientRect().top - box.getBoundingClientRect().top - 8
}

/**
 * /activity/updates：所有的更新内容，新的在前（动态里点一条更新、「关于」里点版本进来）。
 * ?v=<id> 是点的那一版：滚到它那里（最新的一版本来就在最上面，回到顶上，标题也看得到）
 */
export function ReleasesPage() {
  const { t, i18n } = useTranslation()
  const [params] = useSearchParams()
  const releases = useReleases()
  const asked = params.get('v')
  const list = releases.data ?? []
  const at = list.findIndex((r) => r.id === asked)

  useEffect(() => {
    const target = document.getElementById(`release-${asked}`)
    if (at >= 0 && target) scrollToRelease(at === 0 ? (target.closest<HTMLElement>('.releases-page') ?? target) : target)
  }, [asked, at])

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
