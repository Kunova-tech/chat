import { useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useNavigate } from 'react-router'
import { useMe } from '../api/account'
import { useTeams } from '../api/teams'
import { Button } from '../ui/Button'
import { TextField } from '../ui/Field'
import { LinkIcon, PlusIcon } from '../ui/icons'

/** 从粘贴的内容里取出邀请令牌：完整链接（任何域名）或者 /invite/xxx */
function inviteToken(input: string): string | null {
  const match = /\/invite\/([A-Za-z0-9_-]{16,128})/.exec(input.trim())
  return match ? match[1] : null
}

/** 还没有团队时的首页：加入别人的团队，或者自己建一个 */
export function WelcomePage() {
  const { t } = useTranslation()
  const me = useMe().data!
  const navigate = useNavigate()
  const hasTeams = (useTeams().data?.length ?? 0) > 0
  const [link, setLink] = useState('')
  const [invalid, setInvalid] = useState(false)

  const submit = (e: FormEvent) => {
    e.preventDefault()
    const token = inviteToken(link)
    if (!token) return setInvalid(true)
    navigate(`/invite/${token}`)
  }

  return (
    <div className="page page-narrow page-centered welcome">
      <h1 className="page-title">{t('teams.welcome.title', { name: me.displayName })}</h1>
      <p className="page-lead">{t(hasTeams ? 'teams.welcome.leadHasTeams' : 'teams.welcome.lead')}</p>

      <section className="welcome-option" aria-labelledby="welcome-join">
        <span className="welcome-icon" aria-hidden="true">
          <LinkIcon />
        </span>
        <div className="welcome-body">
          <h2 id="welcome-join" className="welcome-title">
            {t('teams.welcome.joinTitle')}
          </h2>
          <form className="welcome-form" onSubmit={submit}>
            <TextField
              label={t('teams.welcome.joinLabel')}
              hint={t('teams.welcome.joinHint')}
              placeholder={t('teams.welcome.joinPlaceholder')}
              value={link}
              error={invalid ? t('teams.welcome.joinInvalid') : undefined}
              onChange={(e) => {
                setLink(e.target.value)
                setInvalid(false)
              }}
            />
            <Button type="submit" disabled={!link.trim()}>
              {t('teams.welcome.joinSubmit')}
            </Button>
          </form>
        </div>
      </section>

      <section className="welcome-option" aria-labelledby="welcome-create">
        <span className="welcome-icon" aria-hidden="true">
          <PlusIcon />
        </span>
        <div className="welcome-body">
          <h2 id="welcome-create" className="welcome-title">
            {t('teams.welcome.createTitle')}
          </h2>
          <p className="muted small">{t('teams.welcome.createHint')}</p>
          <Link to="/teams/new" className="btn btn-quiet welcome-create">
            {t('teams.welcome.createLink')}
          </Link>
        </div>
      </section>
    </div>
  )
}
