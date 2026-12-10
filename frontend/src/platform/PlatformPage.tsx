import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useLocation } from 'react-router'
import { useCompanies } from '../api/platform'
import { formatDateTime } from '../lib/format'
import { Button } from '../ui/Button'
import { ErrorNotice } from '../ui/ErrorNotice'
import { ChevronRightIcon } from '../ui/icons'
import { type Notice } from './CompanyAdminsPanel'
import { CompanyLogo } from './CompanyLogo'
import { CreateCompanyDialog } from './CreateCompanyDialog'
import '../styles/admin.css'
import '../styles/platform.css'

/**
 * 超级管理员的「公司」页（ADR-0025）：所有公司的名字、人数、状态，开新公司。
 * 点一家公司进它自己的页面（CompanyPage）管管理员、停用或恢复。看不到员工名单，也进不去任何聊天。公司不能删，只能停用
 */
export function PlatformPage() {
  const { t, i18n } = useTranslation()
  const companies = useCompanies()
  const [creating, setCreating] = useState(false)
  // 从公司页删掉一家公司回来：说一声删了哪家
  const deleted = (useLocation().state as { deleted?: string } | null)?.deleted
  const [notice, setNotice] = useState<Notice | null>(() =>
    deleted ? { text: t('platform.deleted', { name: deleted }), tone: 'ok' } : null,
  )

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
      <ErrorNotice error={companies.error} />
      {companies.isPending && <p className="empty">{t('common.loading')}</p>}
      {companies.data?.length === 0 && <p className="empty">{t('platform.empty')}</p>}

      {companies.data && companies.data.length > 0 && (
        <div className="admin-table-scroll">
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
              {companies.data.map((c) => (
                // 整行都能点（名字的链接盖住整行），进这家公司的页面
                <tr key={c.id} className={c.disabled ? 'is-disabled' : undefined}>
                  <td data-label={t('platform.col.name')}>
                    <div className="platform-company">
                      <CompanyLogo name={c.name} small />
                      <p className="admin-name name-wrap">
                        <Link to={`/platform/c/${c.id}`} className="platform-company-link">
                          {c.name}
                        </Link>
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
                  <td className="platform-go" aria-hidden="true">
                    <span className="platform-go-text">{t('platform.manage')}</span>
                    <ChevronRightIcon width={16} height={16} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <CreateCompanyDialog
        open={creating}
        onClose={() => setCreating(false)}
        onCreated={(r) => {
          setNotice(
            r.mailSent
              ? { text: t('platform.created', { name: r.company.name, email: r.admin.email }), tone: 'ok' }
              : { text: t('platform.createdMailFailed', { name: r.company.name }), tone: 'error' },
          )
        }}
      />
    </div>
  )
}
