import { useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { useCreateTeam, useRenameTeam } from '../api/teams'
import { fieldError } from '../lib/errors'
import { Button } from '../ui/Button'
import { Dialog } from '../ui/Dialog'
import { ErrorNotice } from '../ui/ErrorNotice'
import { TextField } from '../ui/Field'

/** 管理员建团队或改团队名：只填名字。建好以后在「成员」里加人、设负责人 */
export function TeamDialog({ team, onClose }: { team: { id: string; name: string } | null; onClose: () => void }) {
  const { t } = useTranslation()
  const create = useCreateTeam()
  const rename = useRenameTeam()
  const action = team ? rename : create
  const [name, setName] = useState(team?.name ?? '')

  const submit = (e: FormEvent) => {
    e.preventDefault()
    const value = name.trim()
    if (!value) return
    if (team) rename.mutate({ teamId: team.id, name: value }, { onSuccess: onClose })
    else create.mutate(value, { onSuccess: onClose })
  }

  return (
    <Dialog open title={team ? t('admin.teams.renameTitle', { name: team.name }) : t('admin.teams.createTitle')} onClose={onClose}>
      <form className="admin-form" onSubmit={submit} noValidate>
        {!team && <p className="dialog-text">{t('admin.teams.createLead')}</p>}
        <TextField
          label={t('admin.teams.name')}
          placeholder={t('admin.teams.namePlaceholder')}
          value={name}
          maxLength={80}
          required
          autoFocus
          onChange={(e) => setName(e.target.value)}
          error={fieldError(action.error, 'name', t)}
        />
        {!fieldError(action.error, 'name', t) && <ErrorNotice error={action.error} />}
        <div className="dialog-actions">
          <Button type="button" variant="quiet" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" busy={action.isPending} disabled={!name.trim()}>
            {team ? t('admin.teams.save') : t('admin.teams.createSubmit')}
          </Button>
        </div>
      </form>
    </Dialog>
  )
}
