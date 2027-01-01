import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useMe } from '../api/account'
import {
  addCompanyAdmin,
  removeCompanyAdmin,
  sendAdminTempPassword,
  useCompanyAdmins,
  usePlatformAction,
  type CompanyAdmin,
  type NewAdmin,
  type PlatformCompany,
} from '../api/platform'
import { ConvoMenu } from '../chat/ConvoMenu'
import { formatDateTime } from '../lib/format'
import { PersonAvatar } from '../chat/PersonAvatar'
import { Button } from '../ui/Button'
import { MailIcon, MoreIcon, SearchIcon, ShieldIcon } from '../ui/icons'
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
 * 看不到别的员工，也没有改邮箱、停用这些（那是这家公司自己的管理员在管理后台做的）。
 * split（电脑）：排成表格，名字、邮箱、最后登录各一列，上面一行列名
 */
export function CompanyAdminsPanel({
  company,
  onNotice,
  split = false,
}: {
  company: PlatformCompany
  onNotice: (notice: Notice | null) => void
  split?: boolean
}) {
  const { t, i18n } = useTranslation()
  const admins = useCompanyAdmins(company.id)
  const [adding, setAdding] = useState(false)
  const [form, setForm] = useState<PersonForm>(emptyPerson)
  const [resending, setResending] = useState<CompanyAdmin | null>(null)
  const [query, setQuery] = useState('')
  // 「⋯」菜单开在谁那一行；要取消谁的管理员（确认框）
  const [menu, setMenu] = useState<{ admin: CompanyAdmin; x: number; y: number } | null>(null)
  const [removing, setRemoving] = useState<CompanyAdmin | null>(null)
  const menuButtons = useRef(new Map<string, HTMLButtonElement>())
  const meId = useMe().data?.id
  const ownCompany = !!admins.data?.some((a) => a.id === meId)
  const add = usePlatformAction(() =>
    addCompanyAdmin(company.id, {
      displayName: form.name.trim(),
      email: form.email.trim(),
      phone: form.phone.trim(),
      department: form.department.trim(),
    }),
  )
  const resend = usePlatformAction((admin: CompanyAdmin) => sendAdminTempPassword(company.id, admin.id))
  const remove = usePlatformAction((admin: CompanyAdmin) => removeCompanyAdmin(company.id, admin.id))
  // 能用的管理员只剩一个时不能取消他（服务器也会拒绝）：这家公司得留一个人管
  const activeAdmins = (admins.data ?? []).filter((a) => a.status === 'active').length
  const canRemove = (a: CompanyAdmin) =>
    !company.disabled && !a.platformAdmin && a.id !== meId && (a.status !== 'active' || activeAdmins > 1)
  // 只有还在用临时密码的能重发；换过自己密码的让他用「忘记密码」
  const canResend = (a: CompanyAdmin) => a.status === 'active' && !a.passwordSet && !company.disabled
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

  function confirmRemove() {
    if (!removing) return
    const admin = removing
    remove.mutate(admin, {
      onSuccess: () => {
        setRemoving(null)
        onNotice({ text: t('platform.companyAdmins.removed', { name: admin.displayName }), tone: 'ok' })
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
      {split && shown.length > 0 && (
        <div className="platform-admin platform-admins-cols" aria-hidden="true">
          <span>{t('platform.companyAdmins.col.name')}</span>
          <span>{t('platform.companyAdmins.col.email')}</span>
          <span>{t('platform.companyAdmins.col.lastSignIn')}</span>
        </div>
      )}
      {shown.length > 0 && (
        <ul className="platform-admins">
          {shown.map((a) => {
            const nameId = `company-admin-${a.id}`
            const active = a.status === 'active'
            return (
              <li key={a.id} className={`platform-admin${active ? '' : ' is-disabled'}`}>
                {/* 在线状态只有自己公司的查得到；别家公司的不带，免得人在线却显示离线 */}
                <PersonAvatar name={a.displayName} userId={a.id} size={36} active={active && ownCompany} />
                <div className="platform-admin-who">
                  <p className="admin-name name-wrap" id={nameId}>
                    {a.displayName}
                    {!active && <span className="badge">{t('platform.companyAdmins.disabled')}</span>}
                  </p>
                  <p className="admin-meta">{a.email}</p>
                  {split && a.passwordSet && a.lastSignInAt !== null ? (
                    // 列名已经写着「最后登录」，这里只写时间；读屏念全
                    <p className="admin-meta">
                      <span className="visually-hidden">{state(a)}</span>
                      <span aria-hidden="true">
                        <span className="platform-admin-prefix">{t('platform.companyAdmins.col.lastSignIn')} </span>
                        {formatDateTime(a.lastSignInAt, i18n.language)}
                      </span>
                    </p>
                  ) : (
                    <p className={`admin-meta${split && !a.passwordSet ? ' is-waiting' : ''}`}>{state(a)}</p>
                  )}
                </div>
                {/* 重发临时密码、取消管理员都收在「⋯」里（手机上一行放不下长按钮）；两样都做不了的没有「⋯」 */}
                {(canRemove(a) || canResend(a)) && (
                  <button
                    type="button"
                    className="icon-button platform-admin-more"
                    ref={(el) => {
                      if (el) menuButtons.current.set(a.id, el)
                      else menuButtons.current.delete(a.id)
                    }}
                    aria-label={t('platform.companyAdmins.more', { name: a.displayName })}
                    aria-haspopup="menu"
                    aria-expanded={menu?.admin.id === a.id}
                    onClick={(e) => {
                      const box = e.currentTarget.getBoundingClientRect()
                      setMenu({ admin: a, x: box.right, y: box.bottom + 4 })
                    }}
                  >
                    <MoreIcon width={18} height={18} />
                  </button>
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
          <PersonFields
            value={form}
            onChange={setForm}
            error={add.error}
            fields={company.aios ? { ...ADD_FIELDS, department: undefined } : ADD_FIELDS}
          />
          <p className="field-hint">{t('platform.companyAdmins.addHint')}</p>
          {!shownInFields(add.error, Object.values(ADD_FIELDS), t) && <ErrorNotice error={add.error} />}
        </div>
      </Dialog>

      {menu && (
        <ConvoMenu
          x={menu.x}
          y={menu.y}
          alignRight
          label={t('platform.companyAdmins.more', { name: menu.admin.displayName })}
          items={[
            ...(canResend(menu.admin)
              ? [
                  {
                    key: 'resend',
                    label: t('platform.companyAdmins.resend'),
                    icon: <MailIcon />,
                    onSelect: () => {
                      onNotice(null)
                      resend.reset()
                      setResending(menu.admin)
                    },
                  },
                ]
              : []),
            ...(canRemove(menu.admin)
              ? [
                  {
                    key: 'remove',
                    label: t('platform.companyAdmins.remove'),
                    danger: true,
                    icon: <ShieldIcon />,
                    onSelect: () => {
                      onNotice(null)
                      remove.reset()
                      setRemoving(menu.admin)
                    },
                  },
                ]
              : []),
          ]}
          onClose={(restoreFocus) => {
            if (restoreFocus) menuButtons.current.get(menu.admin.id)?.focus()
            setMenu(null)
          }}
        />
      )}

      <Dialog
        open={removing !== null}
        title={t('platform.companyAdmins.removeTitle', { name: removing?.displayName ?? '' })}
        onClose={() => setRemoving(null)}
        actions={
          <>
            <Button variant="quiet" onClick={() => setRemoving(null)}>
              {t('common.cancel')}
            </Button>
            <Button variant="danger" busy={remove.isPending} onClick={confirmRemove}>
              {t('platform.companyAdmins.removeConfirm')}
            </Button>
          </>
        }
      >
        <p className="dialog-text">{t('platform.companyAdmins.removeBody', { company: company.name })}</p>
        <ErrorNotice error={remove.error} />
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
