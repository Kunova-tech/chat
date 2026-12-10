import { Fragment, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { disableCompany, enableCompany, useCompanies, usePlatformAction, type PlatformCompany } from '../api/platform'
import { formatDateTime } from '../lib/format'
import { Button } from '../ui/Button'
import { Dialog } from '../ui/Dialog'
import { ErrorNotice } from '../ui/ErrorNotice'
import { CompanyAdminsPanel, type Notice } from './CompanyAdminsPanel'
import { CreateCompanyDialog } from './CreateCompanyDialog'
import '../styles/admin.css'
import '../styles/platform.css'

/**
 * 超级管理员的「公司」页（ADR-0025）：所有公司的名字、人数、状态，开新公司、停用、恢复，展开看它的管理员。
 * 只管公司和它的管理员：看不到员工名单，也进不去任何聊天。公司不能删，只能停用
 */
export function PlatformPage() {
  const { t, i18n } = useTranslation()
  const companies = useCompanies()
  const [creating, setCreating] = useState(false)
  const [expanded, setExpanded] = useState<string | null>(null)
  const [disabling, setDisabling] = useState<PlatformCompany | null>(null)
  const [notice, setNotice] = useState<Notice | null>(null)
  // 停用和恢复共用一个：停用的错误显示在弹窗里，恢复没有弹窗，显示在列表上面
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
      <p className="field-hint platform-privacy">{t('platform.privacy')}</p>

      <div role="status">{notice && <div className={`notice notice-${notice.tone}`}>{notice.text}</div>}</div>
      {!disabling && <ErrorNotice error={act.error} />}
      <ErrorNotice error={companies.error} />
      {companies.isPending && <p className="empty">{t('common.loading')}</p>}
      {companies.data?.length === 0 && <p className="empty">{t('platform.empty')}</p>}

      {companies.data && companies.data.length > 0 && (
        <table className="rows admin-table platform-table">
          <thead>
            <tr>
              <th scope="col">{t('platform.col.name')}</th>
              <th scope="col">{t('platform.col.employees')}</th>
              <th scope="col">{t('platform.col.admins')}</th>
              <th scope="col">{t('platform.col.created')}</th>
              <th scope="col">{t('platform.col.state')}</th>
              <th scope="col">
                <span className="visually-hidden">{t('common.actions')}</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {companies.data.map((c) => {
              const nameId = `company-${c.id}`
              const row = { 'aria-describedby': nameId }
              const isOpen = expanded === c.id
              return (
                <Fragment key={c.id}>
                  <tr className={[c.disabled && 'is-disabled', isOpen && 'is-open'].filter(Boolean).join(' ') || undefined}>
                    <td data-label={t('platform.col.name')}>
                      <div className="platform-company">
                        {/* 公司名的第一个字做个小方块，手机卡片上才显示 */}
                        <span className="platform-logo" aria-hidden="true">
                          {Array.from(c.name.trim())[0] ?? '?'}
                        </span>
                        <p className="admin-name name-wrap" id={nameId}>
                          {c.name}
                          {c.own && <span className="muted">{t('platform.own')}</span>}
                        </p>
                      </div>
                    </td>
                    <td data-label={t('platform.col.employees')}>{c.employeeCount}</td>
                    <td data-label={t('platform.col.admins')}>{c.adminCount}</td>
                    <td data-label={t('platform.col.created')} className="muted">
                      {formatDateTime(c.createdAt, i18n.language)}
                    </td>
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
                        {t('platform.admins')}
                      </Button>
                      {c.disabled ? (
                        <Button variant="quiet" size="small" {...row} busy={act.isPending} onClick={() => enable(c)}>
                          {t('platform.enable')}
                        </Button>
                      ) : (
                        // 自己所在的公司不能停用（停了自己也进不来了），服务器也会拒绝
                        !c.own && (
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
                        <CompanyAdminsPanel company={c} onNotice={setNotice} />
                      </td>
                    </tr>
                  )}
                </Fragment>
              )
            })}
          </tbody>
        </table>
      )}

      <CreateCompanyDialog
        open={creating}
        onClose={() => setCreating(false)}
        onCreated={(r) => {
          setExpanded(r.company.id)
          setNotice(
            r.mailSent
              ? { text: t('platform.created', { name: r.company.name, email: r.admin.email }), tone: 'ok' }
              : { text: t('platform.createdMailFailed', { name: r.company.name }), tone: 'error' },
          )
        }}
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
