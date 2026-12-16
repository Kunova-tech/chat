import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useAdminDriveUsage, type UsageEntry } from '../api/drive'
import { formatSize } from '../api/files'
import { Avatar } from '../ui/Avatar'
import { Button } from '../ui/Button'
import { SearchIcon } from '../ui/icons'
import { Dialog } from '../ui/Dialog'
import { ErrorNotice } from '../ui/ErrorNotice'
import { DriveQuotaSection, TeamDriveQuotaSection } from './DriveQuotaSection'

const FILTERS = ['all', 'user', 'team', 'full'] as const
type Filter = (typeof FILTERS)[number]

/**
 * 管理后台的「空间」页（ADR-0029）：上面三张卡片（个人网盘、频道文件库、回收站和旧版本一共用了多少），
 * 下面每个人、每个团队用了多少，按满的程度排，快满了的（≥ 90%）标红。点「调整」改他的空间。
 * split（电脑，和员工、部门、团队一样的名单加详情）：左边上面是三个总数，下面搜索、筛选和名单（每行一条用量条），
 * 右边是选中的人或团队：用了多少、空间多大，直接在这里调（不弹窗）
 */
export function StorageTab({ split = false }: { split?: boolean }) {
  const { t, i18n } = useTranslation()
  const usage = useAdminDriveUsage()
  const [filter, setFilter] = useState<Filter>('all')
  const [editing, setEditing] = useState<UsageEntry | null>(null)
  const [query, setQuery] = useState('')
  const [pickedKey, setPickedKey] = useState<string | null>(null)
  const data = usage.data
  const size = (n: number) => formatSize(n, i18n.language)
  if (usage.error) return <ErrorNotice error={usage.error} />
  if (!data) return <p className="files-status">{t('common.loading')}</p>
  const share = (r: UsageEntry) => (r.quota > 0 ? r.used / r.quota : 0)
  const matches = (r: UsageEntry, f: Filter) => (f === 'all' ? true : f === 'full' ? share(r) >= data.nearlyFull : r.type === f)
  const rows = data.rows.filter((r) => matches(r, filter))
  const levelOf = (p: number) => (p >= data.nearlyFull ? ' is-full' : p >= 0.75 ? ' is-high' : '')
  const detailOf = (r: UsageEntry) =>
    r.type === 'team' ? t('admin.storage.teamDetail', { count: r.channels }) : r.detail || t('admin.storage.person')
  const bar = (r: UsageEntry) => (
    <span className={`admin-storage-bar${levelOf(share(r))}`} aria-hidden="true">
      <span style={{ width: `${Math.min(100, Math.round(share(r) * 100))}%` }} />
    </span>
  )
  const keyOf = (r: UsageEntry) => `${r.type}-${r.id}`

  if (split) {
    const q = query.trim().toLowerCase()
    const shown = rows.filter((r) => !q || r.name.toLowerCase().includes(q))
    const picked = shown.find((r) => keyOf(r) === pickedKey) ?? shown[0] ?? null
    const totals = [
      { key: 'personal', value: data.personal, line: t('admin.storage.peopleLine', { count: data.people, full: data.peopleNearlyFull }) },
      { key: 'channel', value: data.channel, line: t('admin.storage.teamsLine', { count: data.teams, full: data.teamsNearlyFull }) },
      { key: 'trash', value: data.trashAndVersions, line: t('admin.storage.trashLine') },
    ] as const
    return (
      <div className="employee-split">
        <section className="employee-list-pane" aria-label={t('admin.storage.listLabel')}>
          <dl className="storage-totals">
            {totals.map((x) => (
              <div key={x.key} className="storage-total" title={x.line}>
                <dt>{t(`admin.storage.${x.key}`)}</dt>
                <dd>{size(x.value)}</dd>
              </div>
            ))}
          </dl>
          <div className="employee-list-tools">
            <span className="employee-search-box">
              <SearchIcon width={16} height={16} aria-hidden="true" />
              <input
                type="search"
                className="input employee-search"
                value={query}
                placeholder={t('admin.storage.search')}
                aria-label={t('admin.storage.search')}
                onChange={(e) => setQuery(e.target.value)}
              />
            </span>
          </div>
          <div className="employee-chips" role="group" aria-label={t('admin.storage.filter')}>
            {FILTERS.map((f) => (
              <button key={f} type="button" className="employee-chip" aria-pressed={filter === f} onClick={() => setFilter(f)}>
                {t(`admin.storage.filters.${f}`)}
                <span className="employee-chip-count">{data.rows.filter((r) => matches(r, f)).length}</span>
              </button>
            ))}
          </div>
          {shown.length === 0 && <p className="empty">{t('admin.storage.none')}</p>}
          <ul className="employee-list">
            {shown.map((r) => (
              <li key={keyOf(r)}>
                <button
                  type="button"
                  className="employee-item storage-item"
                  aria-current={picked && keyOf(picked) === keyOf(r) ? 'true' : undefined}
                  onClick={() => setPickedKey(keyOf(r))}
                >
                  <Avatar name={r.name} seed={r.id} size={36} />
                  <span className="employee-item-text">
                    <span className="employee-item-name">
                      <span className="admin-name-text name-clip">{r.name}</span>
                    </span>
                    {bar(r)}
                    <span className="employee-item-sub name-clip">
                      {t('admin.storage.usedOf', { used: size(r.used), quota: size(r.quota), percent: Math.round(share(r) * 100) })}
                    </span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </section>
        <div className="employee-detail-pane">
          {picked && (
            <section className="employee-panel is-inline" aria-labelledby="sp-name">
              <header className="employee-panel-head">
                <Avatar name={picked.name} seed={picked.id} size={64} />
                <div className="employee-panel-who">
                  <h2 id="sp-name" className="name-wrap">
                    {picked.name}
                  </h2>
                  <p className="employee-panel-sub">{detailOf(picked)}</p>
                </div>
              </header>
              <dl className="employee-facts">
                <div className="employee-fact">
                  <dt>{t('admin.storage.columns.used')}</dt>
                  <dd>{size(picked.used)}</dd>
                </div>
                <div className="employee-fact">
                  <dt>{t('admin.storage.columns.quota')}</dt>
                  <dd>
                    {size(picked.quota)}
                    <span className="storage-fact-note">
                      {picked.custom ? t('admin.storage.custom') : t('admin.storage.default')}
                    </span>
                  </dd>
                </div>
                <div className="employee-fact">
                  <dt>{t('admin.storage.share')}</dt>
                  <dd>
                    {Math.round(share(picked) * 100)}%{bar(picked)}
                  </dd>
                </div>
              </dl>
              {picked.type === 'team' ? (
                <TeamDriveQuotaSection key={keyOf(picked)} teamId={picked.id} />
              ) : (
                <DriveQuotaSection key={keyOf(picked)} userId={picked.id} />
              )}
            </section>
          )}
        </div>
      </div>
    )
  }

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
        <Dialog open title={t('admin.storage.adjustTitle', { name: editing.name })} onClose={() => setEditing(null)}>
          {editing.type === 'team' ? <TeamDriveQuotaSection teamId={editing.id} /> : <DriveQuotaSection userId={editing.id} />}
        </Dialog>
      )}
    </section>
  )
}
