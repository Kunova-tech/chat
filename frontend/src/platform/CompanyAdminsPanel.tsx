import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  addCompanyAdmin,
  sendAdminTempPassword,
  useCompanyAdmins,
  usePlatformAction,
  type CompanyAdmin,
  type NewAdmin,
  type PlatformCompany,
} from '../api/platform'
import { formatDateTime } from '../lib/format'
import { Avatar } from '../ui/Avatar'
import { Button } from '../ui/Button'
import { SearchIcon } from '../ui/icons'
import { Dialog } from '../ui/Dialog'
import { ErrorNotice } from '../ui/ErrorNotice'
import { emptyPerson, personReady, shownInFields, type PersonForm } from './person'
import { PersonFields } from './PersonFields'

export interface Notice {
  text: string
  tone: 'ok' | 'error'
}

const ADD_FIELDS = { name: 'displayName', email: 'email', phone: 'phone', department: 'department' }

/** 管理员超过这么多人，上面出现搜索框 */
const SEARCH_FROM = 7

/**
 * 公司页里的管理员一块：它的管理员（名字、邮箱、登录情况），添加管理员、给还没换密码的重发临时密码。
 * 看不到别的员工，也没有改邮箱、停用这些（那是这家公司自己的管理员在管理后台做的）
 */
export function CompanyAdminsPanel({
  company,
  onNotice,
}: {
  company: PlatformCompany
  onNotice: (notice: Notice | null) => void
}) {
  const { t, i18n } = useTranslation()
  const admins = useCompanyAdmins(company.id)
  const [adding, setAdding] = useState(false)
  const [form, setForm] = useState<PersonForm>(emptyPerson)
  const [resending, setResending] = useState<CompanyAdmin | null>(null)
  const [query, setQuery] = useState('')
  const add = usePlatformAction(() =>
    addCompanyAdmin(company.id, {
      displayName: form.name.trim(),
      email: form.email.trim(),
      phone: form.phone.trim(),
      department: form.department.trim(),
    }),
  )
  const resend = usePlatformAction((admin: CompanyAdmin) => sendAdminTempPassword(company.id, admin.id))
  const title = t('platform.companyAdmins.title', { name: company.name })

  function openAdd() {
    onNotice(null)
    add.reset()
    setForm(emptyPerson)
    setAdding(true)
  }

  function added(r: NewAdmin) {
    setAdding(false)
    const values = { name: r.admin.displayName, email: r.admin.email }
    onNotice(
      r.mailSent
        ? { text: t('platform.companyAdmins.added', values), tone: 'ok' }
        : { text: t('platform.companyAdmins.addedMailFailed', values), tone: 'error' },
    )
  }

  function confirmResend() {
    if (!resending) return
    const admin = resending
    resend.mutate(admin, {
      onSuccess: (r) => {
        setResending(null)
        onNotice(
          r.mailSent
            ? { text: t('platform.companyAdmins.resent', { email: admin.email }), tone: 'ok' }
            : { text: t('platform.companyAdmins.mailFailed'), tone: 'error' },
        )
      },
    })
  }

  const q = query.trim().toLowerCase()
  const shown = (admins.data ?? []).filter(
    (a) => !q || a.displayName.toLowerCase().includes(q) || a.email.toLowerCase().includes(q),
  )

  const state = (a: CompanyAdmin) =>
    !a.passwordSet
      ? t('platform.companyAdmins.noPassword')
      : a.lastSignInAt === null
        ? t('platform.companyAdmins.neverSignedIn')
        : t('platform.companyAdmins.lastSignIn', { time: formatDateTime(a.lastSignInAt, i18n.language) })

  return (
    <section className="platform-panel" aria-label={title}>
      <div className="platform-panel-head">
        <h2 className="platform-panel-title">
          {t('platform.companyAdmins.heading')}
          {admins.data && <span className="platform-panel-count">{admins.data.length}</span>}
        </h2>
        {/* 停用的公司不能加管理员（服务器回 409 company_disabled），先恢复 */}
        {!company.disabled && (
          <Button variant="quiet" size="small" onClick={openAdd}>
            {t('platform.companyAdmins.add')}
          </Button>
        )}
      </div>
      <ErrorNotice error={admins.error} />
      {admins.isPending && <p className="empty">{t('common.loading')}</p>}
      {admins.data?.length === 0 && <p className="empty">{t('platform.companyAdmins.empty')}</p>}
      {admins.data && admins.data.length >= SEARCH_FROM && (
        <label className="platform-admin-search">
          <SearchIcon width={16} height={16} aria-hidden="true" />
          <input
            type="search"
            className="input"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t('platform.companyAdmins.search')}
            aria-label={t('platform.companyAdmins.search')}
          />
        </label>
      )}
      {admins.data && admins.data.length > 0 && q && shown.length === 0 && (
        <p className="empty">{t('platform.companyAdmins.noMatch')}</p>
      )}
      {shown.length > 0 && (
        <ul className="platform-admins">
          {shown.map((a) => {
            const nameId = `company-admin-${a.id}`
            const active = a.status === 'active'
            return (
              <li key={a.id} className={`platform-admin${active ? '' : ' is-disabled'}`}>
                <Avatar name={a.displayName} seed={a.id} size={36} />
                <div className="platform-admin-who">
                  <p className="admin-name name-wrap" id={nameId}>
                    {a.displayName}
                    {!active && <span className="badge">{t('platform.companyAdmins.disabled')}</span>}
                  </p>
                  <p className="admin-meta">{a.email}</p>
                  <p className="admin-meta">{state(a)}</p>
                </div>
                {/* 只有还在用临时密码的能重发；换过自己密码的让他用「忘记密码」 */}
                {active && !a.passwordSet && !company.disabled && (
                  <Button
                    variant="quiet"
                    size="small"
                    aria-describedby={nameId}
                    onClick={() => {
                      onNotice(null)
                      resend.reset()
                      setResending(a)
                    }}
                  >
                    {t('platform.companyAdmins.resend')}
                  </Button>
                )}
              </li>
            )
          })}
        </ul>
      )}

      <Dialog
        open={adding}
        title={t('platform.companyAdmins.addTitle', { name: company.name })}
        onClose={() => setAdding(false)}
        className="add-employee-dialog"
        actions={
          <>
            <Button variant="quiet" onClick={() => setAdding(false)}>
              {t('common.cancel')}
            </Button>
            <Button
              busy={add.isPending}
              disabled={!personReady(form)}
              onClick={() => add.mutate(undefined, { onSuccess: added })}
            >
              {t('platform.companyAdmins.addConfirm')}
            </Button>
          </>
        }
      >
        <div className="admin-form admin-form-two">
          <PersonFields value={form} onChange={setForm} error={add.error} fields={ADD_FIELDS} />
          <p className="field-hint">{t('platform.companyAdmins.addHint')}</p>
          {!shownInFields(add.error, Object.values(ADD_FIELDS), t) && <ErrorNotice error={add.error} />}
        </div>
      </Dialog>

      <Dialog
        open={resending !== null}
        title={t('platform.companyAdmins.resendTitle', { name: resending?.displayName ?? '' })}
        onClose={() => setResending(null)}
        actions={
          <>
            <Button variant="quiet" onClick={() => setResending(null)}>
              {t('common.cancel')}
            </Button>
            <Button busy={resend.isPending} onClick={confirmResend}>
              {t('platform.companyAdmins.resendConfirm')}
            </Button>
          </>
        }
      >
        <p className="dialog-text">{t('platform.companyAdmins.resendBody', { email: resending?.email ?? '' })}</p>
        <ErrorNotice error={resend.error} />
      </Dialog>
    </section>
  )
}
