import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useDeleteTeam } from '../api/teams'
import { Button } from '../ui/Button'
import { Dialog } from '../ui/Dialog'
import { ErrorNotice } from '../ui/ErrorNotice'
import { TextField } from '../ui/Field'

/**
 * 删团队要先输入团队名：频道、频道消息和文件都会删掉，不能恢复（私聊和小群不受影响）。
 * onStart 在发出删除请求时调用，onDeleted 在删成功以后调用（页面跳走）
 */
export function DeleteTeamDialog({
  team,
  onClose,
  onStart,
  onDeleted,
}: {
  team: { id: string; name: string; memberCount: number }
  onClose: () => void
  onStart?: () => void
  onDeleted?: () => void
}) {
  const { t } = useTranslation()
  const remove = useDeleteTeam()
  const [typed, setTyped] = useState('')
  const matches = typed.trim() === team.name
  return (
    <Dialog
      open
      title={t('admin.teams.deleteTitle', { name: team.name })}
      onClose={onClose}
      actions={
        <>
          <Button variant="quiet" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button
            variant="danger"
            disabled={!matches}
            busy={remove.isPending}
            onClick={() => {
              onStart?.()
              remove.mutate(team.id, {
                onSuccess: () => {
                  onClose()
                  onDeleted?.()
                },
              })
            }}
          >
            {t('admin.teams.deleteConfirm')}
          </Button>
        </>
      }
    >
      <p className="dialog-text">{t('admin.teams.deleteBody', { count: team.memberCount })}</p>
      <TextField
        label={t('admin.teams.deleteType', { name: team.name })}
        value={typed}
        autoComplete="off"
        autoFocus
        onChange={(e) => setTyped(e.target.value)}
      />
      <ErrorNotice error={remove.error} />
    </Dialog>
  )
}
