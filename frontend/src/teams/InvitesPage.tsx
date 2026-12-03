import { useRef, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { Navigate } from 'react-router'
import { useCreateInvite, useInvites, useRevokeInvite, type CreateInviteInput } from '../api/teams'
import type { Invite } from '../api/types'
import { copyText } from '../lib/clipboard'
import { formatDateTime } from '../lib/format'
import { Button } from '../ui/Button'
import { Dialog } from '../ui/Dialog'
import { ErrorNotice } from '../ui/ErrorNotice'
import { CheckIcon, CopyIcon } from '../ui/icons'
import { useCurrentTeam } from './useCurrentTeam'

const EXPIRY = [
  { hours: 24, key: 'h24' },
  { hours: 24 * 7, key: 'd7' },
  { hours: 24 * 30, key: 'd30' },
] as const
const USES = [null, 1, 10, 50] as const

export function InvitesPage() {
  const { t } = useTranslation()
  const team = useCurrentTeam()!
  const isAdmin = team.role === 'admin'
  const invites = useInvites(team.id, isAdmin)
  const revoke = useRevokeInvite(team.id)
  const [creating, setCreating] = useState(false)
  const [revoking, setRevoking] = useState<Invite | null>(null)

  if (!isAdmin) return <Navigate to={`/t/${team.id}`} replace />

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1 className="page-title">{t('teams.invites.title')}</h1>
          <p className="page-lead">{t('teams.invites.lead')}</p>
        </div>
        <Button onClick={() => setCreating(true)}>{t('teams.invites.create')}</Button>
      </div>

      {invites.data?.length === 0 && <p className="empty">{t('teams.invites.empty')}</p>}
      <ul className="invite-list">
        {invites.data?.map((invite) => (
          <InviteRow key={invite.id} invite={invite} onRevoke={() => { revoke.reset(); setRevoking(invite) }} />
        ))}
      </ul>

      <CreateInviteDialog teamId={team.id} open={creating} onClose={() => setCreating(false)} />

      <Dialog
        open={revoking !== null}
        title={t('teams.invites.revokeTitle')}
        onClose={() => setRevoking(null)}
        actions={
          <>
            <Button variant="quiet" onClick={() => setRevoking(null)}>
              {t('common.cancel')}
            </Button>
            <Button
              variant="danger"
              busy={revoke.isPending}
              onClick={() => revoke.mutate(revoking!.id, { onSuccess: () => setRevoking(null) })}
            >
              {t('teams.invites.revokeConfirm')}
            </Button>
          </>
        }
      >
        <p className="dialog-text">{t('teams.invites.revokeBody')}</p>
        <ErrorNotice error={revoke.error} />
      </Dialog>
    </div>
  )
}

function InviteRow({ invite, onRevoke }: { invite: Invite; onRevoke: () => void }) {
  const { t, i18n } = useTranslation()
  const active = invite.status === 'active'
  return (
    <li className={`invite${active ? '' : ' is-inactive'}`}>
      <div className="invite-main">
        <p className="invite-title">
          <span className={`badge${active ? ' badge-active' : ''}`}>{t(`teams.invites.status.${invite.status}`)}</span>
          <span>{t(`teams.role.${invite.role}`)}</span>
        </p>
        <p className="invite-meta">
          <span>
            {invite.maxUses === null
              ? t('teams.invites.uses', { used: invite.usedCount })
              : t('teams.invites.usesOf', { used: invite.usedCount, max: invite.maxUses })}
          </span>
          <span>{t('teams.invites.expiresAt', { date: formatDateTime(invite.expiresAt, i18n.language) })}</span>
          <span>{t('teams.invites.createdBy', { name: invite.createdByName })}</span>
        </p>
      </div>
      {active && (
        <Button variant="quiet" size="small" onClick={onRevoke}>
          {t('teams.invites.revoke')}
        </Button>
      )}
    </li>
  )
}

function CreateInviteDialog({ teamId, open, onClose }: { teamId: string; open: boolean; onClose: () => void }) {
  const { t } = useTranslation()
  const create = useCreateInvite(teamId)
  const [form, setForm] = useState<CreateInviteInput>({ role: 'member', expiresInHours: 24 * 7, maxUses: null })
  // copied：真的复制上了；manual：浏览器不让复制，已选中链接，请用户自己按 Ctrl+C
  const [copied, setCopied] = useState<'copied' | 'manual' | null>(null)
  const linkInput = useRef<HTMLInputElement>(null)
  const url = create.data?.url

  function close() {
    create.reset()
    setCopied(null)
    onClose()
  }

  function submit(e: FormEvent) {
    e.preventDefault()
    create.mutate(form)
  }

  async function copy() {
    if (!url) return
    if (await copyText(url)) return setCopied('copied')
    setCopied('manual')
    linkInput.current?.focus()
    linkInput.current?.select()
  }

  if (url) {
    return (
      <Dialog
        open={open}
        title={t('teams.invites.readyTitle')}
        onClose={close}
        actions={<Button onClick={close}>{t('teams.invites.done')}</Button>}
      >
        <p className="dialog-text">{t('teams.invites.readyBody')}</p>
        <div className="copy-field">
          <input
            ref={linkInput}
            className="input"
            readOnly
            value={url}
            aria-label={t('teams.invites.title')}
            aria-describedby={copied === 'manual' ? 'invite-copy-manual' : undefined}
            onFocus={(e) => e.target.select()}
          />
          <Button variant="quiet" onClick={copy}>
            {copied === 'copied' ? <CheckIcon /> : <CopyIcon />}
            {copied === 'copied' ? t('teams.invites.copied') : t('teams.invites.copy')}
          </Button>
        </div>
        {copied === 'manual' && (
          <p className="field-hint" id="invite-copy-manual" role="status">
            {t('teams.invites.copyManual')}
          </p>
        )}
      </Dialog>
    )
  }

  return (
    <Dialog open={open} title={t('teams.invites.dialogTitle')} onClose={close}>
      <form className="form" onSubmit={submit}>
        <ErrorNotice error={create.error} />
        <fieldset className="choice">
          <legend className="field-label">{t('teams.invites.roleLabel')}</legend>
          <div className="role-options">
            {(['member', 'guest'] as const).map((role) => (
              <label key={role} className="role-option">
                <input
                  type="radio"
                  name="role"
                  checked={form.role === role}
                  onChange={() => setForm({ ...form, role })}
                />
                <span className="role-option-name">{t(`teams.role.${role}`)}</span>
                <span className="role-option-hint">
                  {role === 'member' ? t('teams.invites.roleMemberHint') : t('teams.invites.roleGuestHint')}
                </span>
              </label>
            ))}
          </div>
        </fieldset>
        <fieldset className="choice">
          <legend className="field-label">{t('teams.invites.expiresLabel')}</legend>
          <div className="segmented">
            {EXPIRY.map((option) => (
              <label key={option.key}>
                <input
                  type="radio"
                  name="expires"
                  checked={form.expiresInHours === option.hours}
                  onChange={() => setForm({ ...form, expiresInHours: option.hours })}
                />
                {t(`teams.invites.expires.${option.key}`)}
              </label>
            ))}
          </div>
        </fieldset>
        <fieldset className="choice">
          <legend className="field-label">{t('teams.invites.maxUsesLabel')}</legend>
          <div className="segmented">
            {USES.map((uses) => (
              <label key={uses ?? 'unlimited'}>
                <input
                  type="radio"
                  name="uses"
                  checked={form.maxUses === uses}
                  onChange={() => setForm({ ...form, maxUses: uses })}
                />
                {uses === null ? t('teams.invites.unlimited') : t('teams.invites.times', { count: uses })}
              </label>
            ))}
          </div>
        </fieldset>
        <div className="dialog-actions">
          <Button type="button" variant="quiet" onClick={close}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" busy={create.isPending}>
            {t('teams.invites.createSubmit')}
          </Button>
        </div>
      </form>
    </Dialog>
  )
}
