import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useQueryClient } from '@tanstack/react-query'
import { useEmployees } from '../api/admin'
import { addStickerEditor, editorsKey, removeStickerEditor, useStickerEditors } from '../api/stickers'
import { errorMessage } from '../lib/errors'
import { ErrorNotice } from '../ui/ErrorNotice'
import { TextField } from '../ui/Field'
import { SearchIcon } from '../ui/icons'

/**
 * 管理后台的「贴纸」页（ADR-0032）：勾选谁是贴纸编辑。编辑和管理员能在贴纸面板里新建、发布、整理公司贴纸包，
 * 全公司的人都用得到。管理员本来就能管，不用勾。只列在职的员工，按名字或邮箱筛
 */
export function StickersTab() {
  const { t } = useTranslation()
  const client = useQueryClient()
  const employees = useEmployees()
  const editors = useStickerEditors()
  const [query, setQuery] = useState('')
  const [busy, setBusy] = useState<string | null>(null)
  const [note, setNote] = useState<string | null>(null)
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
