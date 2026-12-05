import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useMe } from '../api/account'
import type { Employee } from '../api/admin'
import {
  changeSuperadminEmail,
  designateSuperadmin,
  resendSuperadminPassword,
  useEmployeeSearch,
  usePlatformAction,
  useSuperadmins,
  type PlatformCompany,
} from '../api/platform'
import { fieldError } from '../lib/errors'
import { Button } from '../ui/Button'
import { Dialog } from '../ui/Dialog'
import { ErrorNotice } from '../ui/ErrorNotice'
import { TextField } from '../ui/Field'
import { NewSuperadminDialog } from './CompanyDialog'

export interface Notice {
  text: string
  tone: 'ok' | 'error'
}

type Pending = { kind: 'email' | 'resend'; admin: Employee }
/** 从员工里指定：先搜人（designate），点了某个人再问一下（confirmDesignate） */
type Choice = { id: string; displayName: string }
type Mode = Pending | { kind: 'designate' } | { kind: 'confirmDesignate'; choice: Choice } | { kind: 'new' } | null

/** 搜索框停手 300 毫秒才算数，不然每敲一个字发一次请求 */
function useDebounced(value: string, ms: number) {
  const [debounced, setDebounced] = useState(value)
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), ms)
    return () => clearTimeout(timer)
  }, [value, ms])
  return debounced
}

/** 展开一家公司：它的超级管理员列表，改邮箱、重发临时密码、新建、从员工里指定 */
export function SuperadminsPanel({
  company,
  onNotice,
}: {
  company: PlatformCompany
  onNotice: (notice: Notice | null) => void
}) {
  const { t } = useTranslation()
  const me = useMe().data!
  const admins = useSuperadmins(company.id)
  const [mode, setMode] = useState<Mode>(null)
  const [text, setText] = useState('')
  const [search, setSearch] = useState('')
  const debounced = useDebounced(search, 300).trim()
  const choices = useEmployeeSearch(company.id, debounced)
  const act = usePlatformAction((job: () => Promise<unknown>) => job())

  const close = () => setMode(null)

  function open(next: Exclude<Mode, null>) {
    act.reset()
    onNotice(null)
    setText(next.kind === 'email' ? next.admin.email : '')
    setSearch('')
    setMode(next)
  }

  function run(job: () => Promise<unknown>, done: (result: unknown) => void) {
    act.mutate(job, {
      onSuccess: (result) => {
        close()
        done(result)
      },
    })
  }

  function saveEmail(admin: Employee) {
    const email = text.trim().toLowerCase()
    run(
      () => changeSuperadminEmail(company.id, admin.id, email),
      () => onNotice({ text: t('platform.superadmins.emailChanged', { email }), tone: 'ok' }),
    )
  }

  function resend(admin: Employee) {
    run(
      () => resendSuperadminPassword(company.id, admin.id),
      (r) =>
        onNotice(
          (r as { mailSent: boolean }).mailSent
            ? { text: t('admin.employees.resent', { email: admin.email }), tone: 'ok' }
            : { text: t('platform.mailFailed'), tone: 'error' },
        ),
    )
  }

  function designate(choice: Choice) {
    run(
      () => designateSuperadmin(company.id, choice.id),
      () => onNotice({ text: t('platform.superadmins.designated', { name: choice.displayName }), tone: 'ok' }),
    )
  }

  const kind = mode?.kind
  const target = mode && 'admin' in mode ? mode.admin : null
  const chosen = mode?.kind === 'confirmDesignate' ? mode.choice : null
  const name = target?.displayName ?? ''
  const titles: Record<string, string> = {
    email: t('platform.superadmins.emailTitle', { name }),
    resend: t('platform.superadmins.resendTitle', { name }),
    designate: t('platform.superadmins.designate'),
    confirmDesignate: t('platform.superadmins.designateTitle', { name: chosen?.displayName ?? '', company: company.name }),
  }
  // 只有还没登录过、还在用临时密码的超级管理员能改邮箱（建的时候填错了）；登录过的服务器也拒绝
  const canChangeEmail = (a: Employee) => a.lastSignInAt === null && a.mustChangePassword

  const state = (a: Employee) =>
    a.lastSignInAt === null
      ? t('admin.employees.neverSignedIn')
      : a.mustChangePassword
        ? t('admin.employees.mustChange')
        : null

  return (
    <section className="platform-panel" aria-label={t('platform.superadmins.title', { name: company.name })}>
      <div className="platform-panel-head">
        <h2 className="platform-panel-title">{t('platform.superadmins.title', { name: company.name })}</h2>
        <div className="admin-actions">
          <Button variant="quiet" size="small" onClick={() => open({ kind: 'designate' })}>
            {t('platform.superadmins.designate')}
          </Button>
          <Button variant="quiet" size="small" onClick={() => open({ kind: 'new' })}>
            {t('platform.superadmins.new')}
          </Button>
        </div>
      </div>
      <ErrorNotice error={admins.error} />
      {admins.isPending && <p className="empty">{t('common.loading')}</p>}
      {admins.data?.length === 0 && <p className="empty">{t('platform.superadmins.empty')}</p>}
      <ul className="platform-admins">
        {admins.data?.map((a) => {
          const nameId = `superadmin-${a.id}`
          const row = { 'aria-describedby': nameId }
          const pendingState = state(a)
          return (
            <li key={a.id} className={`platform-admin${a.status === 'active' ? '' : ' is-disabled'}`}>
              <div className="platform-admin-who">
                <p className="admin-name name-wrap" id={nameId}>
                  {a.displayName}
                  {a.id === me.id && <span className="muted">{t('common.you')}</span>}
                </p>
                <p className="admin-meta">{a.username ?? t('admin.employees.noUsername')}</p>
                <p className="admin-meta">{a.email}</p>
                <p className="admin-badges">
                  {a.status !== 'active' && <span className="badge">{t('admin.employees.disabled')}</span>}
                  {pendingState && <span className="badge">{pendingState}</span>}
                </p>
              </div>
              <div className="admin-actions">
                {canChangeEmail(a) && (
                  <Button variant="quiet" size="small" {...row} onClick={() => open({ kind: 'email', admin: a })}>
                    {t('platform.superadmins.changeEmail')}
                  </Button>
                )}
                {a.id !== me.id && a.status === 'active' && (
                  <Button variant="quiet" size="small" {...row} onClick={() => open({ kind: 'resend', admin: a })}>
                    {t('platform.superadmins.resend')}
                  </Button>
                )}
              </div>
            </li>
          )
        })}
      </ul>

      <Dialog
        open={kind === 'email' || kind === 'resend' || kind === 'designate' || kind === 'confirmDesignate'}
        title={kind ? (titles[kind] ?? '') : ''}
        onClose={close}
        actions={
          <>
            <Button variant="quiet" onClick={close}>
              {kind === 'designate' ? t('common.close') : t('common.cancel')}
            </Button>
            {kind === 'email' && target && (
              <Button busy={act.isPending} disabled={!/^\S+@\S+$/.test(text.trim())} onClick={() => saveEmail(target)}>
                {t('admin.employees.save')}
              </Button>
            )}
            {kind === 'resend' && target && (
              <Button variant="danger" busy={act.isPending} onClick={() => resend(target)}>
                {t('admin.employees.resendConfirm')}
              </Button>
            )}
            {chosen && (
              <Button busy={act.isPending} onClick={() => designate(chosen)}>
                {t('platform.superadmins.designateConfirm')}
              </Button>
            )}
          </>
        }
      >
        {kind === 'email' && (
          <TextField
            label={t('platform.superadmins.newEmail')}
            type="email"
            value={text}
            maxLength={254}
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            hint={t('platform.superadmins.emailHint')}
            error={fieldError(act.error, 'email', t)}
            onChange={(e) => setText(e.target.value)}
          />
        )}
        {kind === 'resend' && <p className="dialog-text">{t('admin.employees.resendBody', { email: target?.email })}</p>}
        {kind === 'designate' && (
          <div className="admin-form">
            <TextField
              label={t('platform.superadmins.search')}
              value={search}
              autoComplete="off"
              hint={t('platform.superadmins.searchHint')}
              onChange={(e) => setSearch(e.target.value)}
            />
            {debounced !== '' && choices.isPending && <p className="empty">{t('common.loading')}</p>}
            {debounced !== '' && choices.data?.length === 0 && <p className="empty">{t('platform.superadmins.noMatch')}</p>}
            <ul className="platform-choices">
              {debounced !== '' &&
                choices.data?.map((c) => (
                  <li key={c.id}>
                    <button
                      type="button"
                      className="platform-choice"
                      disabled={act.isPending}
                      onClick={() => open({ kind: 'confirmDesignate', choice: c })}
                    >
                      <span className="admin-name name-wrap">{c.displayName}</span>
                      <span className="admin-meta">{c.username ?? t('admin.employees.noUsername')}</span>
                    </button>
                  </li>
                ))}
            </ul>
            <ErrorNotice error={choices.error} />
          </div>
        )}
        {chosen && <p className="dialog-text">{t('platform.superadmins.designateBody')}</p>}
        {kind !== 'new' && <ErrorNotice error={act.error} />}
      </Dialog>

      <NewSuperadminDialog
        open={kind === 'new'}
        companyId={company.id}
        companyCode={company.code}
        onClose={close}
        onCreated={(admin, email) =>
          onNotice(
            admin.mailSent
              ? { text: t('platform.created', { email }), tone: 'ok' }
              : { text: t('platform.mailFailed'), tone: 'error' },
          )
        }
      />
    </section>
  )
}
