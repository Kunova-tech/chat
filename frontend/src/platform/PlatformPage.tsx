import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, Navigate, useLocation, useParams, useSearchParams } from 'react-router'
import { useAiosDirectory, useCompanies, type AiosMerchant, type AiosPlace } from '../api/platform'
import { useMobileShell } from '../app/mobile/useMobileShell'
import { formatDateTime } from '../lib/format'
import { Button } from '../ui/Button'
import { ErrorNotice } from '../ui/ErrorNotice'
import { ChevronRightIcon, LockIcon, PlusIcon, SearchIcon } from '../ui/icons'
import { companyGroups } from './aiosGroups'
import { type Notice } from './CompanyAdminsPanel'
import { CompanyList } from './CompanyList'
import { CompanyDetail, CompanyPage } from './CompanyPage'
import { CompanyLogo } from './CompanyLogo'
import { CreateCompanyDialog } from './CreateCompanyDialog'
import '../styles/admin.css'
import '../styles/platform.css'

/**
 * 超级管理员的「公司」（ADR-0025）：所有公司的名字、人数、状态，开新公司。看不到员工名单，也进不去任何聊天。
 * 2026-12 起放进管理后台，是那里的一个分页「所有公司」（/admin?tab=companies，CompaniesTab；?company=<id> 选中一家）。
 * 连着 AIOS 时（ADR-0042）公司都来自 AIOS 的集团和公司：名单按商户分段，还没开的旁边是「开通 chat」，没有「＋」。
 * 旧地址 /platform 跳过去；/platform/c/:companyId 电脑上也跳过去，手机上还是那家公司自己的页面（CompanyPage）
 */
export function PlatformPage() {
  const mobile = useMobileShell()
  const { companyId } = useParams()
  const location = useLocation()
  if (companyId && mobile) return <CompanyPage />
  const to = companyId ? `/admin?tab=companies&company=${encodeURIComponent(companyId)}` : '/admin?tab=companies'
  return <Navigate to={to} replace state={location.state} />
}

/** 删掉一家公司回到所有公司：说一声删了哪家（电脑上页面不重新挂载，跟着地址换） */
function useDeletedNotice() {
  const { t } = useTranslation()
  const location = useLocation()
  const deleted = (location.state as { deleted?: string } | null)?.deleted
  const said = (name?: string) => (name ? { text: t('platform.deleted', { name }), tone: 'ok' as const } : null)
  const [notice, setNotice] = useState<Notice | null>(() => said(deleted))
  const [seen, setSeen] = useState(location.key)
  if (seen !== location.key) {
    setSeen(location.key)
    if (deleted) setNotice(said(deleted))
  }
  return [notice, setNotice] as const
}

/**
 * 管理后台的「所有公司」分页（只有超级管理员）。split（电脑）：左边公司名单（搜索、隐私说明），右边选中那家的详情；
 * 不是 split（手机）：点一家进它自己的页面；没填 AIOS 时是一张公司表
 */
export function CompaniesTab({ split = false }: { split?: boolean }) {
  return split ? <CompaniesSplit /> : <CompaniesTable />
}

function CompaniesSplit() {
  const { t } = useTranslation()
  const companies = useCompanies()
  const [params] = useSearchParams()
  const companyId = params.get('company')
  const directory = useAiosDirectory()
  const configured = directory.data?.configured ?? false
  const [creating, setCreating] = useState<Creating | null>(null)
  const [query, setQuery] = useState('')
  const [notice, setNotice] = useDeletedNotice()
  const all = companies.data ?? []
  const everything = companyGroups(all, directory.data)
  const shown = companyGroups(all, directory.data, query)
  const first = everything.flatMap((g) => g.rows).find((r) => 'company' in r)
  const picked = companyId ? all.find((c) => c.id === companyId) : first && 'company' in first ? first.company : undefined

  return (
    <div className="employee-split">
      <section className="employee-list-pane" aria-label={t('platform.title')}>
        <div className="employee-list-tools">
          <span className="employee-search-box">
            <SearchIcon width={16} height={16} aria-hidden="true" />
            <input
              type="search"
              className="input employee-search"
              value={query}
              placeholder={t('platform.search')}
              aria-label={t('platform.search')}
              onChange={(e) => setQuery(e.target.value)}
            />
          </span>
          {directory.data && !configured && (
            <Button
              className="employee-add"
              aria-label={t('platform.create.open')}
              title={t('platform.create.open')}
              onClick={() => {
                setNotice(null)
                setCreating({})
              }}
            >
              <PlusIcon width={17} height={17} />
            </Button>
          )}
        </div>
        <div role="status">{notice && <div className={`notice notice-${notice.tone}`}>{notice.text}</div>}</div>
        <ErrorNotice error={companies.error} />
        {companies.isPending && <p className="empty">{t('common.loading')}</p>}
        {companies.data?.length === 0 && <p className="empty">{t('platform.empty')}</p>}
        {everything.length > 0 && shown.length === 0 && <p className="empty">{t('platform.noMatch')}</p>}
        <DirectoryProblem problem={directory.data?.problem} />
        {companies.data && (
          <CompanyList
            groups={shown}
            grouped={configured || all.some((c) => c.aios)}
            pickedId={picked?.id}
            to={(c) => `/admin?tab=companies&company=${c.id}`}
            onOpen={(merchant, place) => {
              setNotice(null)
              setCreating({ merchant, place })
            }}
          />
        )}
        <p className="platform-nav-privacy">
          <LockIcon width={14} height={14} aria-hidden="true" />
          {t('platform.privacy')}
        </p>
      </section>
      <div className="employee-detail-pane">
        {picked ? (
          <div className="platform-detail">
            <CompanyDetail key={picked.id} company={picked} split />
          </div>
        ) : (
          companies.data &&
          companyId && (
            <div className="platform-detail">
              <h2 className="page-title">{t('platform.missingTitle')}</h2>
              <p className="page-lead">{t('platform.missing')}</p>
            </div>
          )
        )}
      </div>
      <CreateDialog creating={creating} onClose={() => setCreating(null)} onNotice={setNotice} />
    </div>
  )
}

/** 正在开哪一家：AIOS 的哪个集团或公司；没填 AIOS 的服务器是空的 */
interface Creating {
  merchant?: AiosMerchant
  place?: AiosPlace
}

/** 拿不到 AIOS 的商户名单：开好的公司照样能管，只是暂时看不到还能开通哪些 */
function DirectoryProblem({ problem }: { problem: string | null | undefined }) {
  const { t } = useTranslation()
  if (!problem) return null
  return (
    <p className="platform-directory-problem" role="status">
      {t('platform.aios.two', { first: t(`errors.aios_${problem}`), second: t('platform.aios.directoryProblem') })}
    </p>
  )
}

function CreateDialog({ creating, onClose, onNotice }: { creating: Creating | null; onClose: () => void; onNotice: (n: Notice) => void }) {
  const { t } = useTranslation()
  return (
    <CreateCompanyDialog
      key={creating?.place?.id}
      open={creating !== null}
      merchant={creating?.merchant}
      place={creating?.place}
      onClose={onClose}
      onCreated={(r) =>
        onNotice(
          r.mailSent
            ? { text: t('platform.created', { name: r.company.name, email: r.admin.email }), tone: 'ok' }
            : { text: t('platform.createdMailFailed', { name: r.company.name }), tone: 'error' },
        )
      }
    />
  )
}

/** 手机上：连着 AIOS 时和电脑一样的名单，没填 AIOS 时是公司表。点一家进它自己的页面 */
function CompaniesTable() {
  const { t, i18n } = useTranslation()
  const companies = useCompanies()
  const directory = useAiosDirectory()
  const configured = directory.data?.configured ?? false
  const grouped = configured || (companies.data ?? []).some((c) => c.aios)
  const [creating, setCreating] = useState<Creating | null>(null)
  const [notice, setNotice] = useDeletedNotice()

  return (
    <div className="platform-page">
      <div className="platform-head">
        {/* 隐私小字放在「开新公司」左边 */}
        <p className="field-hint platform-privacy">{t('platform.privacy')}</p>
        {directory.data && !configured && (
          <Button
            onClick={() => {
              setNotice(null)
              setCreating({})
            }}
          >
            {t('platform.create.open')}
          </Button>
        )}
      </div>

      <div role="status">{notice && <div className={`notice notice-${notice.tone}`}>{notice.text}</div>}</div>
      <ErrorNotice error={companies.error} />
      {companies.isPending && <p className="empty">{t('common.loading')}</p>}
      {companies.data?.length === 0 && <p className="empty">{t('platform.empty')}</p>}

      <DirectoryProblem problem={directory.data?.problem} />
      {companies.data && grouped && (
        <CompanyList
          groups={companyGroups(companies.data, directory.data)}
          grouped
          to={(c) => `/platform/c/${c.id}`}
          onOpen={(merchant, place) => {
            setNotice(null)
            setCreating({ merchant, place })
          }}
        />
      )}
      {companies.data && !grouped && companies.data.length > 0 && (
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

      <CreateDialog creating={creating} onClose={() => setCreating(null)} onNotice={setNotice} />
    </div>
  )
}
