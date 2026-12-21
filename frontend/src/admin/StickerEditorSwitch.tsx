import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useQueryClient } from '@tanstack/react-query'
import type { Employee } from '../api/admin'
import { addStickerEditor, editorsKey, removeStickerEditor, useStickerEditors } from '../api/stickers'
import { errorMessage } from '../lib/errors'
import { Switch } from '../ui/Switch'

/**
 * 员工详情里的「贴纸编辑」开关（ADR-0032，原来管理后台单独的「贴纸」分页并进了员工页）：
 * 编辑和管理员能在贴纸面板里新建、发布、整理公司贴纸包。管理员本来就能管，开关是开着的、拨不动；
 * 停用的人不能新设为编辑（已经是的可以取消）。马上生效，不用保存
 */
export function StickerEditorSwitch({ employee: e }: { employee: Employee }) {
  const { t } = useTranslation()
  const client = useQueryClient()
  const editors = useStickerEditors()
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState<string | null>(null)
  const isEditor = editors.data?.includes(e.id) ?? false
  const active = e.status === 'active'

  async function toggle(on: boolean) {
    setBusy(true)
    setNote(null)
    try {
      await (on ? addStickerEditor(e.id) : removeStickerEditor(e.id))
    } catch (err) {
      setNote(errorMessage(err, t))
    } finally {
      await client.invalidateQueries({ queryKey: editorsKey })
      setBusy(false)
    }
  }

  return (
    <>
      <Switch
        label={t('admin.stickers.editor')}
        hint={t(e.superadmin ? 'admin.stickers.adminAlready' : 'admin.stickers.explain')}
        checked={e.superadmin || isEditor}
        disabled={e.superadmin || busy || !editors.data || (!active && !isEditor)}
        onChange={(on) => void toggle(on)}
      />
      {(note || editors.error) && (
        <p className="notice notice-error" role="alert">
          {note ?? errorMessage(editors.error, t)}
        </p>
      )}
    </>
  )
}
