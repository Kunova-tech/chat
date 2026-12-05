import { Fragment, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useMe } from '../api/account'
import {
  disableCompany,
  enableCompany,
  useCompanies,
  usePlatformAction,
  type PlatformCompany,
} from '../api/platform'
import { Button } from '../ui/Button'
import { Dialog } from '../ui/Dialog'
import { ErrorNotice } from '../ui/ErrorNotice'
import { CompanyDialog } from './CompanyDialog'
import { SuperadminsPanel, type Notice } from './SuperadminsPanel'
import '../styles/admin.css'
import '../styles/platform.css'

/** 平台后台：所有公司。只管公司和它的超级管理员，这里看不到也进不去任何聊天内容 */
export function PlatformPage() {
  const { t } = useTranslation()
  const me = useMe().data!
  const companies = useCompanies()
  const [creating, setCreating] = useState(false)
  const [expanded, setExpanded] = useState<string | null>(null)
  const [disabling, setDisabling] = useState<PlatformCompany | null>(null)
  const [notice, setNotice] = useState<Notice | null>(null)
  // 停用和恢复共用一个：错误显示在弹窗里（恢复没有弹窗，显示在列表上面）
  const act = usePlatformAction((job: () => Promise<unknown>) => job())

  function toggle(c: PlatformCompany) {
    setNotice(null)
    setExpanded(expanded === c.id ? null : c.id)
  }

  function enable(c: PlatformCompany) {
    act.reset()
    setNotice(null)
    act.mutate(() => enableCompany(c.id))
  }

  function confirmDisable() {
    if (!disabling) return
    act.mutate(() => disableCompany(disabling.id), { onSuccess: () => setDisabling(null) })
  }

  return (
    <div className="page admin-page platform-page">
      <div className="platform-head">
        <div>
          <h1 className="page-title">{t('platform.title')}</h1>
          <p className="page-lead">{t('platform.lead')}</p>
        </div>
        <Button
          onClick={() => {
            setNotice(null)
            setCreating(true)
          }}
        >
          {t('platform.create.open')}
        </Button>
      </div>

      <div role="status">{notice && <div className={`notice notice-${notice.tone}`}>{notice.text}</div>}</div>
      {!disabling && <ErrorNotice error={act.error} />}
      <ErrorNotice error={companies.error} />
      {companies.isPending && <p className="empty">{t('common.loading')}</p>}
      {companies.data?.length === 0 && <p className="empty">{t('platform.empty')}</p>}

      <table className="rows admin-table platform-table">
        <thead>
          <tr>
            <th scope="col">{t('platform.col.code')}</th>
            <th scope="col">{t('platform.col.name')}</th>
            <th scope="col">{t('platform.col.employees')}</th>
            <th scope="col">{t('platform.col.pending')}</th>
            <th scope="col">{t('platform.col.state')}</th>
            <th scope="col">
              <span className="visually-hidden">{t('common.actions')}</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {companies.data?.map((c) => {
            const nameId = `company-${c.id}`
            const row = { 'aria-describedby': nameId }
            const isOpen = expanded === c.id
            return (
              <Fragment key={c.id}>
                <tr className={c.disabled ? 'is-disabled' : undefined}>
                  <td data-label={t('platform.col.code')} className="admin-wrap">
                    {c.code}
                  </td>
                  <td data-label={t('platform.col.name')}>
                    <p className="admin-name name-wrap" id={nameId}>
                      {c.name}
                    </p>
                  </td>
                  <td data-label={t('platform.col.employees')}>{c.employeeCount}</td>
                  <td data-label={t('platform.col.pending')}>{c.pendingCount}</td>
                  <td data-label={t('platform.col.state')}>
                    <span className={`badge${c.disabled ? '' : ' badge-active'}`}>
                      {c.disabled ? t('platform.state.disabled') : t('platform.state.active')}
                    </span>
                  </td>
                  <td className="admin-actions">
                    <Button
                      variant="quiet"
                      size="small"
                      {...row}
                      aria-expanded={isOpen}
                      aria-controls={`panel-${c.id}`}
                      onClick={() => toggle(c)}
                    >
                      {t('platform.superadmins.button')}
                    </Button>
                    {c.disabled ? (
                      <Button variant="quiet" size="small" {...row} onClick={() => enable(c)}>
                        {t('platform.enable')}
                      </Button>
                    ) : (
                      // 自己所在的公司不能停用（停了就没人能管服务器了），服务器也会拒绝
                      c.code !== me.companyCode && (
                        <Button
                          variant="quiet"
                          size="small"
                          {...row}
                          onClick={() => {
                            act.reset()
                            setNotice(null)
                            setDisabling(c)
                          }}
                        >
                          {t('platform.disable')}
                        </Button>
                      )
                    )}
                  </td>
                </tr>
                {isOpen && (
                  <tr className="platform-panel-row">
                    <td colSpan={6} id={`panel-${c.id}`}>
                      <SuperadminsPanel company={c} onNotice={setNotice} />
                    </td>
                  </tr>
                )}
              </Fragment>
            )
          })}
        </tbody>
      </table>

      <CompanyDialog
        open={creating}
        onClose={() => setCreating(false)}
        onCreated={(admin, email) =>
          setNotice(
            admin.mailSent
              ? { text: t('platform.created', { email }), tone: 'ok' }
              : { text: t('platform.createMailFailed'), tone: 'error' },
          )
        }
      />

      <Dialog
        open={disabling !== null}
        title={t('platform.disableTitle', { name: disabling?.name ?? '' })}
        onClose={() => setDisabling(null)}
        actions={
          <>
            <Button variant="quiet" onClick={() => setDisabling(null)}>
              {t('common.cancel')}
            </Button>
            <Button variant="danger" busy={act.isPending} onClick={confirmDisable}>
              {t('platform.disableConfirm')}
            </Button>
          </>
        }
      >
        <p className="dialog-text">{t('platform.disableBody')}</p>
        <ErrorNotice error={act.error} />
      </Dialog>
    </div>
  )
}
