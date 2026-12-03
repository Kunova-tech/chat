import { useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useNavigate } from 'react-router'
import { useCreateTeam } from '../api/teams'
import { Button } from '../ui/Button'
import { ErrorNotice } from '../ui/ErrorNotice'
import { TextField } from '../ui/Field'

export function CreateTeamPage() {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const create = useCreateTeam()
  const [name, setName] = useState('')

  function submit(e: FormEvent) {
    e.preventDefault()
    create.mutate(name, { onSuccess: (team) => navigate(`/t/${team.id}`, { replace: true }) })
  }

  return (
    <div className="page page-narrow page-centered">
      <h1 className="page-title">{t('teams.createTitle')}</h1>
      <p className="page-lead">{t('teams.createSubtitle')}</p>
      <form className="form stack-lg" onSubmit={submit}>
        <ErrorNotice error={create.error} />
        <TextField
          label={t('teams.nameLabel')}
          placeholder={t('teams.namePlaceholder')}
          maxLength={80}
          value={name}
          onChange={(e) => setName(e.target.value)}
          autoFocus
          required
        />
        <Button type="submit" busy={create.isPending} disabled={!name.trim()}>
          {t('teams.createSubmit')}
        </Button>
      </form>
      <p className="muted small">
        <Link to="/welcome">{t('teams.orJoin')}</Link>
      </p>
    </div>
  )
}
