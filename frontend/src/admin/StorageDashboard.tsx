import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useMe } from '../api/account'
import type { AdminDriveUsage, UsageEntry } from '../api/drive'
import { formatSize } from '../api/files'
import { useAdminTeams } from '../api/teams'
import { PersonAvatar } from '../chat/PersonAvatar'
import { Avatar } from '../ui/Avatar'
import { Button } from '../ui/Button'
import { Dialog } from '../ui/Dialog'
import { SearchIcon } from '../ui/icons'
import { DriveQuotaSection, TeamDriveQuotaSection } from './DriveQuotaSection'

const FILTERS = ['all', 'user', 'team', 'full'] as const
type Filter = (typeof FILTERS)[number]
/** 「快满了」从这么满开始列（90% 以上标红，75% 以上标黄，和名单里的条一样） */
const HIGH = 0.75
/** 名单先显示这么多行，「显示全部」再展开 */
const FIRST_ROWS = 10

/**
 * 电脑上管理后台的「空间」页（2026-12 设计稿「空间 · 电脑」）：一页看板。
 * 上面四个数字（一共用了多少和三部分各占多少、个人网盘、频道文件库、回收站和旧版本），
 * 中间左边是「快满了」（用了 75% 以上的人和团队，每行一个「调整」），右边是「用量分布」（按用了多少分几档，从名单算），
 * 下面是所有人和团队的表（筛选、按名字找、调整）。调整还是弹窗，里面是原来的空间表单。
 * 头像：个人用后端给的 avatarUrl，团队用团队名单里的图标
 */
export function StorageDashboard({ data }: { data: AdminDriveUsage }) {
  const { t, i18n } = useTranslation()
  const company = useMe().data?.companyName
  const icons = new Map((useAdminTeams().data ?? []).map((x) => [x.id, x.iconUrl ?? null]))
  const [filter, setFilter] = useState<Filter>('all')
  const [query, setQuery] = useState('')
  const [showAll, setShowAll] = useState(false)
  const [editing, setEditing] = useState<UsageEntry | null>(null)
  const size = (n: number) => formatSize(n, i18n.language)
  const share = (r: UsageEntry) => (r.quota > 0 ? r.used / r.quota : r.used > 0 ? 1 : 0)
  const percent = (r: UsageEntry) => Math.round(share(r) * 100)
  const level = (r: UsageEntry) => (share(r) >= data.nearlyFull ? ' is-full' : share(r) >= HIGH ? ' is-high' : '')
  const matches = (r: UsageEntry, f: Filter) => (f === 'all' ? true : f === 'full' ? share(r) >= data.nearlyFull : r.type === f)
  const keyOf = (r: UsageEntry) => `${r.type}-${r.id}`
  const face = (r: UsageEntry, px: number) =>
    r.type === 'team' ? (
      <Avatar name={r.name} seed={r.id} size={px} src={icons.get(r.id)} />
    ) : (
      <PersonAvatar name={r.name} userId={r.id} size={px} src={r.avatarUrl} />
    )
  const detailOf = (r: UsageEntry) =>
    r.type === 'team' ? t('admin.storage.teamDetail', { count: r.channels }) : r.detail || t('admin.storage.person')
  const bar = (r: UsageEntry) => (
    <span className={`admin-storage-bar sd-bar${level(r)}`} aria-hidden="true">
      <span style={{ width: `${Math.min(100, percent(r))}%` }} />
    </span>
  )

  const total = data.personal + data.channel
  // 三段各占多少：回收站和旧版本本来算在个人和频道里，画的时候从两边扣出来（按比例），三段加起来是总数
  const trash = Math.min(data.trashAndVersions, total)
  const live = Math.max(total - trash, 0)
  const parts = [
    { key: 'personal', value: total > 0 ? (live * data.personal) / total : 0 },
    { key: 'channel', value: total > 0 ? (live * data.channel) / total : 0 },
    { key: 'trash', value: trash },
  ] as const
  const partShare = (v: number) => (total > 0 ? Math.round((v / total) * 100) : 0)

  const attention = data.rows.filter((r) => share(r) >= HIGH)
  const people = data.rows.filter((r) => r.type === 'user').length
  const teams = data.rows.filter((r) => r.type === 'team').length
  const buckets = [
    { key: 'full', level: ' is-full', count: data.rows.filter((r) => share(r) >= data.nearlyFull).length },
    { key: 'high', level: ' is-high', count: data.rows.filter((r) => share(r) >= HIGH && share(r) < data.nearlyFull).length },
    { key: 'mid', level: '', count: data.rows.filter((r) => share(r) >= 0.25 && share(r) < HIGH).length },
    { key: 'low', level: '', count: data.rows.filter((r) => r.used > 0 && share(r) < 0.25).length },
    { key: 'empty', level: ' is-empty', count: data.rows.filter((r) => r.used === 0).length },
  ]
  const most = Math.max(1, ...buckets.map((b) => b.count))
  const custom = data.rows.filter((r) => r.custom).length

  const q = query.trim().toLowerCase()
  const listed = data.rows.filter((r) => matches(r, filter) && (!q || r.name.toLowerCase().includes(q)))
  const shown = showAll || q ? listed : listed.slice(0, FIRST_ROWS)

  return (
    <div className="dash">
      <header className="dash-head">
        <div>
          <h2 className="dash-title">{t('admin.storage.title')}</h2>
          <p className="dash-lead">{t('admin.storage.lead', { company: company ?? '' })}</p>
        </div>
      </header>

      <section className="dash-stats" aria-label={t('admin.storage.totals')}>
        <div className="dash-card dash-stat">
          <span className="dash-stat-label">{t('admin.storage.totalUsed')}</span>
          <strong className="dash-stat-value">{size(total)}</strong>
          <span className="sd-split" aria-hidden="true">
            {parts.map((p) => (
              <span key={p.key} className={`sd-split-${p.key}`} style={{ flexGrow: p.value }} />
            ))}
          </span>
          <span className="sd-legend">
            {parts.map((p) => (
              <span key={p.key}>
                <i className={`sd-dot sd-split-${p.key}`} aria-hidden="true" />
                {t(`admin.storage.legend.${p.key}`, { percent: partShare(p.value) })}
              </span>
            ))}
          </span>
        </div>
        <div className="dash-card dash-stat">
          <span className="dash-stat-label">{t('admin.storage.personal')}</span>
          <strong className="dash-stat-value sd-personal">{size(data.personal)}</strong>
          <span className="dash-stat-sub">
            {t('admin.storage.peopleCount', { count: data.people })}
            {' · '}
            {data.peopleNearlyFull > 0 ? (
              <span className="sd-warn-text">{t('admin.storage.peopleFull', { count: data.peopleNearlyFull })}</span>
            ) : (
              t('admin.storage.noneFull')
            )}
          </span>
        </div>
        <div className="dash-card dash-stat">
          <span className="dash-stat-label">{t('admin.storage.channel')}</span>
          <strong className="dash-stat-value sd-channel">{size(data.channel)}</strong>
          <span className="dash-stat-sub">
            {t('admin.storage.teamsCount', { count: data.teams })}
            {' · '}
            {data.teamsNearlyFull > 0 ? (
              <span className="sd-warn-text">{t('admin.storage.teamsFull', { count: data.teamsNearlyFull })}</span>
            ) : (
              t('admin.storage.noneFull')
            )}
          </span>
        </div>
        <div className="dash-card dash-stat">
          <span className="dash-stat-label">{t('admin.storage.trash')}</span>
          <strong className="dash-stat-value">{size(data.trashAndVersions)}</strong>
          <span className="dash-stat-sub">{t('admin.storage.trashLine')}</span>
        </div>
      </section>

      <div className="dash-row">
        <section className="dash-card dash-wide" aria-labelledby="sd-attention">
          <div className="dash-card-head">
            <h3 id="sd-attention" className="dash-card-title">
              {t('admin.storage.attention')}
            </h3>
            <span className="dash-card-note">{t('admin.storage.attentionHint', { count: attention.length })}</span>
          </div>
          {attention.length === 0 ? (
            <p className="dash-empty">{t('admin.storage.attentionNone')}</p>
          ) : (
            <ul className="sd-attention">
              {attention.map((r) => (
                <li key={keyOf(r)} className={`sd-attention-row${level(r)}`}>
                  {face(r, 36)}
                  <span className="sd-attention-main">
                    <span className="sd-name name-clip">{r.name}</span>
                    {bar(r)}
                  </span>
                  <span className="sd-attention-num">
                    <strong className={`sd-percent${level(r)}`}>{percent(r)}%</strong>
                    <span>
                      {size(r.used)} / {size(r.quota)}
                    </span>
                  </span>
                  <Button size="small" variant="quiet" onClick={() => setEditing(r)} aria-label={t('admin.storage.adjustTitle', { name: r.name })}>
                    {t('admin.storage.adjust')}
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="dash-card dash-narrow" aria-labelledby="sd-buckets">
          <div className="dash-card-head">
            <h3 id="sd-buckets" className="dash-card-title">
              {t('admin.storage.distribution')}
            </h3>
            <span className="dash-card-note">{t('admin.storage.distributionHint', { people, teams })}</span>
          </div>
          <ul className="sd-buckets">
            {buckets.map((b) => (
              <li key={b.key}>
                <span className="sd-bucket-label">{t(`admin.storage.buckets.${b.key}`)}</span>
                <span className={`admin-storage-bar sd-bar${b.level}`} aria-hidden="true">
                  <span style={{ width: `${Math.round((b.count / most) * 100)}%` }} />
                </span>
                <span className="sd-bucket-count">{b.count}</span>
              </li>
            ))}
          </ul>
          <p className="sd-defaults">
            <span>
              <strong>{data.rows.length - custom}</strong> {t('admin.storage.defaultCount')}
            </span>
            <span>
              <strong>{custom}</strong> {t('admin.storage.customCount')}
            </span>
          </p>
        </section>
      </div>

      <section className="dash-card sd-all" aria-labelledby="sd-all">
        <div className="dash-card-head sd-all-head">
          <h3 id="sd-all" className="dash-card-title">
            {t('admin.storage.allTitle')}
          </h3>
          <div className="sd-tools">
            <div className="employee-chips" role="group" aria-label={t('admin.storage.filter')}>
              {FILTERS.map((f) => (
                <button key={f} type="button" className="employee-chip" aria-pressed={filter === f} onClick={() => setFilter(f)}>
                  {t(`admin.storage.filters.${f}`)}
                  <span className="employee-chip-count">{data.rows.filter((r) => matches(r, f)).length}</span>
                </button>
              ))}
            </div>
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
        </div>
        {listed.length === 0 ? (
          <p className="dash-empty">{t('admin.storage.none')}</p>
        ) : (
          <div className="sd-table-scroll">
            <table className="sd-table">
              <thead>
                <tr>
                  <th scope="col" style={{ width: '34%' }}>
                    {t('admin.storage.columns.who')}
                  </th>
                  <th scope="col" style={{ width: '38%' }}>
                    {t('admin.storage.columns.used')}
                  </th>
                  <th scope="col" style={{ width: '16%' }}>
                    {t('admin.storage.columns.quota')}
                  </th>
                  <th scope="col" style={{ width: '12%' }}>
                    <span className="visually-hidden">{t('admin.storage.adjust')}</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {shown.map((r) => (
                  <tr key={keyOf(r)}>
                    <th scope="row">
                      <span className="sd-who">
                        {face(r, 32)}
                        <span className="sd-who-text">
                          <span className="sd-name name-clip">{r.name}</span>
                          <span className="sd-sub name-clip">{detailOf(r)}</span>
                        </span>
                      </span>
                    </th>
                    <td>
                      <span className="sd-used">
                        {bar(r)}
                        <span className="sd-used-text">
                          {size(r.used)} / {size(r.quota)} · <span className={`sd-percent${level(r)}`}>{percent(r)}%</span>
                        </span>
                      </span>
                    </td>
                    <td className="sd-quota">
                      {size(r.quota)} ·{' '}
                      <span className={r.custom ? 'sd-custom' : undefined}>
                        {r.custom ? t('admin.storage.custom') : t('admin.storage.default')}
                      </span>
                    </td>
                    <td className="sd-action">
                      <Button size="small" variant="quiet" onClick={() => setEditing(r)} aria-label={t('admin.storage.adjustTitle', { name: r.name })}>
                        {t('admin.storage.adjust')}
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {!q && listed.length > FIRST_ROWS && (
          <button type="button" className="dash-link sd-more" onClick={() => setShowAll(!showAll)}>
            {showAll ? t('admin.storage.showLess') : t('admin.storage.showAll', { count: listed.length })}
          </button>
        )}
      </section>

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
    </div>
  )
}
