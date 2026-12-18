import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useQueryClient } from '@tanstack/react-query'
import { useEmployees } from '../api/admin'
import { addStickerEditor, editorsKey, removeStickerEditor, useStickerEditors } from '../api/stickers'
import { errorMessage } from '../lib/errors'
import { Avatar } from '../ui/Avatar'
import { ErrorNotice } from '../ui/ErrorNotice'
import { TextField } from '../ui/Field'
import { SearchIcon } from '../ui/icons'

/**
 * 管理后台的「贴纸」页（ADR-0032）：勾选谁是贴纸编辑。编辑和管理员能在贴纸面板里新建、发布、整理公司贴纸包，
 * 全公司的人都用得到。管理员本来就能管，不用勾。只列在职的员工，按名字或邮箱筛。
 * split（电脑，和别的分页一样的名单加详情）：左边搜索、筛选（全部 / 编辑 / 管理员）和名单，编辑、管理员带小标签；
 * 右边是选中的人，开关在这里
 */
const FILTERS = ['all', 'editors', 'admins'] as const
type Filter = (typeof FILTERS)[number]

export function StickersTab({ split = false }: { split?: boolean }) {
  const { t } = useTranslation()
  const client = useQueryClient()
  const employees = useEmployees()
  const editors = useStickerEditors()
  const [query, setQuery] = useState('')
  const [busy, setBusy] = useState<string | null>(null)
  const [note, setNote] = useState<string | null>(null)
  const [filter, setFilter] = useState<Filter>('all')
  const [pickedId, setPickedId] = useState<string | null>(null)
  if (employees.error || editors.error) return <ErrorNotice error={employees.error ?? editors.error} />
  if (!employees.data || !editors.data) return <p className="files-status">{t('common.loading')}</p>

  const chosen = new Set(editors.data)
  const q = query.trim().toLowerCase()
  const rows = employees.data
    .filter((e) => e.status === 'active')
    .filter((e) => q === '' || e.displayName.toLowerCase().includes(q) || e.email.toLowerCase().includes(q))
    // 编辑排在前面，其余按名字
    .sort((a, b) => Number(chosen.has(b.id)) - Number(chosen.has(a.id)) || a.displayName.localeCompare(b.displayName))

  async function toggle(id: string, on: boolean) {
    setBusy(id)
    setNote(null)
    try {
      await (on ? addStickerEditor(id) : removeStickerEditor(id))
    } catch (e) {
      setNote(errorMessage(e, t))
    } finally {
      await client.invalidateQueries({ queryKey: editorsKey })
      setBusy(null)
    }
  }

  if (split) {
    const inFilter = (e: (typeof rows)[number], f: Filter) =>
      f === 'all' ? true : f === 'admins' ? e.superadmin : !e.superadmin && chosen.has(e.id)
    const shown = rows.filter((e) => inFilter(e, filter))
    const picked = shown.find((e) => e.id === pickedId) ?? shown[0] ?? null
    const tagOf = (e: (typeof rows)[number]) =>
      e.superadmin ? 'admin' : chosen.has(e.id) ? 'editor' : null
    return (
      <div className="employee-split">
        <section className="employee-list-pane" aria-label={t('admin.stickers.listLabel')}>
          <div className="employee-list-tools">
            <span className="employee-search-box">
              <SearchIcon width={16} height={16} aria-hidden="true" />
              <input
                type="search"
                className="input employee-search"
                value={query}
                placeholder={t('admin.stickers.search')}
                aria-label={t('admin.stickers.search')}
                onChange={(e) => setQuery(e.target.value)}
              />
            </span>
          </div>
          <div className="employee-chips" role="group" aria-label={t('admin.stickers.filter')}>
            {FILTERS.map((f) => (
              <button key={f} type="button" className="employee-chip" aria-pressed={filter === f} onClick={() => setFilter(f)}>
                {t(`admin.stickers.filters.${f}`)}
                <span className="employee-chip-count">{rows.filter((e) => inFilter(e, f)).length}</span>
              </button>
            ))}
          </div>
          {shown.length === 0 && <p className="empty">{t('admin.stickers.none')}</p>}
          <ul className="employee-list">
            {shown.map((e) => {
              const tag = tagOf(e)
              return (
                <li key={e.id}>
                  <button
                    type="button"
                    className="employee-item"
                    aria-current={picked?.id === e.id ? 'true' : undefined}
                    onClick={() => {
                      setNote(null)
                      setPickedId(e.id)
                    }}
                  >
                    <Avatar name={e.displayName} seed={e.id} size={36} src={e.avatarUrl} />
                    <span className="employee-item-text">
                      <span className="employee-item-name">
                        <span className="admin-name-text name-clip">{e.displayName}</span>
                      </span>
                      <span className="employee-item-sub name-clip">{e.email}</span>
                    </span>
                    {tag && <span className={`employee-tag is-${tag}`}>{t(`admin.stickers.tag_${tag}`)}</span>}
                  </button>
                </li>
              )
            })}
          </ul>
        </section>
        <div className="employee-detail-pane">
          {picked && (
            <section className="employee-panel is-inline" aria-labelledby="stp-name">
              <header className="employee-panel-head">
                <Avatar name={picked.displayName} seed={picked.id} size={64} src={picked.avatarUrl} />
                <div className="employee-panel-who">
                  <h2 id="stp-name" className="name-wrap">
                    {picked.displayName}
                  </h2>
                  <p className="employee-panel-sub">{picked.email}</p>
                </div>
              </header>
              {note && (
                <p className="notice notice-error" role="alert">
                  {note}
                </p>
              )}
              <section className="employee-section" aria-labelledby="stp-role">
                <h3 id="stp-role">{t('admin.stickers.editor')}</h3>
                <p className="field-hint">{t('admin.stickers.explain')}</p>
                {picked.superadmin ? (
                  <p className="admin-meta">{t('admin.stickers.adminAlready')}</p>
                ) : (
                  <label className="switch-row stickers-detail-toggle">
                    <span className="switch-text">
                      <span className="switch-label">
                        {chosen.has(picked.id) ? t('admin.stickers.isEditor') : t('admin.stickers.notEditor')}
                      </span>
                    </span>
                    <input
                      type="checkbox"
                      role="switch"
                      className="switch"
                      checked={chosen.has(picked.id)}
                      disabled={busy === picked.id}
                      aria-label={t('admin.stickers.editorFor', { name: picked.displayName })}
                      onChange={(ev) => void toggle(picked.id, ev.target.checked)}
                    />
                  </label>
                )}
              </section>
            </section>
          )}
        </div>
      </div>
    )
  }

  return (
    <section className="admin-stickers" aria-label={t('admin.stickers.title')}>
      <p className="page-lead">{t('admin.stickers.lead', { count: chosen.size })}</p>
      <div className="admin-stickers-search">
        <TextField label={t('admin.stickers.search')} icon={<SearchIcon width={16} height={16} />} value={query}
          onChange={(e) => setQuery(e.target.value)} />
      </div>
      {note && <p className="notice notice-error" role="alert">{note}</p>}
      {rows.length === 0 ? (
        <p className="files-status">{t('admin.stickers.none')}</p>
      ) : (
        <ul className="admin-stickers-list">
          {rows.map((e) => (
            <li key={e.id} className="admin-stickers-row">
              <span className="admin-stickers-who">
                <span className="admin-stickers-name">{e.displayName}</span>
                <span className="admin-meta">{e.email}</span>
              </span>
              {e.superadmin ? (
                <span className="admin-meta">{t('admin.stickers.adminAlready')}</span>
              ) : (
                <label className="admin-stickers-toggle">
                  <span className="admin-meta">{t('admin.stickers.editor')}</span>
                  <input type="checkbox" role="switch" className="switch" checked={chosen.has(e.id)} disabled={busy === e.id}
                    aria-label={t('admin.stickers.editorFor', { name: e.displayName })}
                    onChange={(ev) => void toggle(e.id, ev.target.checked)} />
                </label>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
