import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useAdminDriveUsage, type UsageEntry } from '../api/drive'
import { formatSize } from '../api/files'
import { Button } from '../ui/Button'
import { Dialog } from '../ui/Dialog'
import { ErrorNotice } from '../ui/ErrorNotice'
import { DriveQuotaSection, TeamDriveQuotaSection } from './DriveQuotaSection'
import { StorageDashboard } from './StorageDashboard'

const FILTERS = ['all', 'user', 'team', 'full'] as const
type Filter = (typeof FILTERS)[number]

/**
 * 管理后台的「空间」页（ADR-0029）。电脑上（split）是一页看板（StorageDashboard）。
 * 手机上：上面三张卡片（个人网盘、频道文件库、回收站和旧版本一共用了多少），
 * 下面每个人、每个团队用了多少，按满的程度排，快满了的（≥ 90%）标红。点「调整」改他的空间。
 */
export function StorageTab({ split = false }: { split?: boolean }) {
  const { t, i18n } = useTranslation()
  const usage = useAdminDriveUsage()
  const [filter, setFilter] = useState<Filter>('all')
  const [editing, setEditing] = useState<UsageEntry | null>(null)
  const data = usage.data
  const size = (n: number) => formatSize(n, i18n.language)
  if (usage.error) return <ErrorNotice error={usage.error} />
  if (!data) return <p className="files-status">{t('common.loading')}</p>
  const share = (r: UsageEntry) => (r.quota > 0 ? r.used / r.quota : 0)
  const matches = (r: UsageEntry, f: Filter) => (f === 'all' ? true : f === 'full' ? share(r) >= data.nearlyFull : r.type === f)
  const rows = data.rows.filter((r) => matches(r, filter))

  if (split) return <StorageDashboard data={data} />

  return (
    <section className="admin-storage" aria-label={t('admin.storage.title')}>
      <ul className="admin-storage-cards">
        <li className="admin-card">
          <span className="admin-storage-label">{t('admin.storage.personal')}</span>
          <strong>{size(data.personal)}</strong>
          <span className="admin-meta">{t('admin.storage.peopleLine', { count: data.people, full: data.peopleNearlyFull })}</span>
        </li>
        <li className="admin-card">
          <span className="admin-storage-label">{t('admin.storage.channel')}</span>
          <strong>{size(data.channel)}</strong>
          <span className="admin-meta">{t('admin.storage.teamsLine', { count: data.teams, full: data.teamsNearlyFull })}</span>
        </li>
        <li className="admin-card">
          <span className="admin-storage-label">{t('admin.storage.trash')}</span>
          <strong>{size(data.trashAndVersions)}</strong>
          <span className="admin-meta">{t('admin.storage.trashLine')}</span>
        </li>
      </ul>
      <div className="admin-storage-filters" role="group" aria-label={t('admin.storage.filter')}>
        {FILTERS.map((f) => (
          <button key={f} type="button" className="admin-storage-chip" aria-pressed={filter === f} onClick={() => setFilter(f)}>
            {t(`admin.storage.filters.${f}`)}
          </button>
        ))}
      </div>
      {rows.length === 0 ? (
        <p className="files-status">{t('admin.storage.none')}</p>
      ) : (
        <table className="admin-table admin-storage-table">
          <thead>
            <tr>
              <th scope="col">{t('admin.storage.columns.who')}</th>
              <th scope="col">{t('admin.storage.columns.used')}</th>
              <th scope="col">{t('admin.storage.columns.quota')}</th>
              <th scope="col">
                <span className="visually-hidden">{t('admin.storage.adjust')}</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => {
              const p = share(r)
              const level = p >= data.nearlyFull ? ' is-full' : p >= 0.75 ? ' is-high' : ''
              return (
                <tr key={`${r.type}-${r.id}`}>
                  <td>
                    <span className="admin-name name-clip">{r.name}</span>
                    <span className="admin-meta name-clip">
                      {r.type === 'team' ? t('admin.storage.teamDetail', { count: r.channels }) : r.detail || t('admin.storage.person')}
                    </span>
                  </td>
                  <td className="admin-storage-used">
                    <span className={`admin-storage-bar${level}`} aria-hidden="true">
                      <span style={{ width: `${Math.min(100, Math.round(p * 100))}%` }} />
                    </span>
                    <span className="admin-meta">
                      {t('admin.storage.usedOf', { used: size(r.used), quota: size(r.quota), percent: Math.round(p * 100) })}
                    </span>
                  </td>
                  <td>
                    <span className="admin-meta">{r.custom ? t('admin.storage.custom') : t('admin.storage.default')}</span>
                  </td>
                  <td className="admin-actions">
                    <Button size="small" variant="quiet" onClick={() => setEditing(r)}>
                      {t('admin.storage.adjust')}
                    </Button>
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      )}
      {editing && (
        <Dialog
          open
          title={t('admin.storage.adjustTitle', { name: editing.name })}
          onClose={() => setEditing(null)}
          actions={
            <Button variant="quiet" onClick={() => setEditing(null)}>
              {t('common.close')}
            </Button>
          }
        >
          {editing.type === 'team' ? <TeamDriveQuotaSection teamId={editing.id} /> : <DriveQuotaSection userId={editing.id} />}
        </Dialog>
      )}
    </section>
  )
}
