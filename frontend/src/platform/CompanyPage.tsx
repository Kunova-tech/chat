import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useNavigate, useParams } from 'react-router'
import { deleteCompany, disableCompany, enableCompany, useCompanies, usePlatformAction, type PlatformCompany } from '../api/platform'
import { formatDateTime } from '../lib/format'
import { Button } from '../ui/Button'
import { Dialog } from '../ui/Dialog'
import { ErrorNotice } from '../ui/ErrorNotice'
import { TextField } from '../ui/Field'
import { ArrowLeftIcon } from '../ui/icons'
import { CompanyAdminsPanel, type Notice } from './CompanyAdminsPanel'
import { CompanyAios } from './CompanyAios'
import { CompanyLogo } from './CompanyLogo'
import '../styles/admin.css'
import '../styles/platform.css'

/**
 * 一家公司的页面（/platform/c/:companyId，超级管理员，手机上）：左上角回到管理后台的「所有公司」，下面是 CompanyDetail。
 * 电脑上这个地址跳到管理后台的「所有公司」并选中这家
 */
export function CompanyPage() {
  const { t } = useTranslation()
  const { companyId = '' } = useParams()
  const companies = useCompanies()
  const company = companies.data?.find((c) => c.id === companyId)

  const back = (
    <Link to="/admin?tab=companies" className="manage-back" data-app-back>
      <ArrowLeftIcon width={16} height={16} aria-hidden="true" />
      {t('platform.back')}
    </Link>
  )

  if (!company) {
    return (
      <div className="page manage-page platform-company-page">
        {back}
        <ErrorNotice error={companies.error} />
        {companies.isPending ? (
          <p className="empty">{t('common.loading')}</p>
        ) : (
          <>
            <h1 className="page-title">{t('platform.missingTitle')}</h1>
            <p className="page-lead">{t('platform.missing')}</p>
          </>
        )}
      </div>
    )
  }

  return (
    <div className="page manage-page platform-company-page">
      {back}
      <CompanyDetail key={company.id} company={company} />
    </div>
  )
}

/**
 * 一家公司的详情：上面公司名、状态和三个数字，中间是它的管理员（人多时能搜），
 * 最下面停用或恢复这家公司；停用了的还能永久删除。看不到员工名单和聊天。
 * split（电脑，设计稿 docs/mockups/companies-redesign.html「方案一」）：数字并进标题那一行，管理员排成表格，
 * 恢复和永久删除在最底下同一行
 */
export function CompanyDetail({ company, split = false }: { company: PlatformCompany; split?: boolean }) {
  const { t, i18n } = useTranslation()
  const companyId = company.id
  const [notice, setNotice] = useState<Notice | null>(null)
  const [disabling, setDisabling] = useState(false)
  const act = usePlatformAction((job: () => Promise<unknown>) => job())

  function enable() {
    act.reset()
    setNotice(null)
    act.mutate(() => enableCompany(companyId))
  }

  function askDisable() {
    act.reset()
    setNotice(null)
    setDisabling(true)
  }

  function confirmDisable() {
    act.mutate(() => disableCompany(companyId), { onSuccess: () => setDisabling(false) })
  }

  const facts = (
    <dl className={split ? 'platform-head-facts' : 'platform-facts'}>
      <div>
        <dt>{t('platform.col.employees')}</dt>
        <dd>{company.employeeCount}</dd>
      </div>
      <div>
        <dt>{t('platform.col.admins')}</dt>
        <dd>{company.adminCount}</dd>
      </div>
      <div>
        <dt>{t('platform.col.created')}</dt>
        <dd className="platform-fact-small">{formatDateTime(company.createdAt, i18n.language)}</dd>
      </div>
    </dl>
  )

  return (
    <>
      <div className="manage-head platform-company-head">
        <CompanyLogo name={company.name} />
        <div className="manage-head-text">
          <h1 className="manage-title name-wrap">{company.name}</h1>
          <p className="manage-meta">
            <span className={`badge${company.disabled ? '' : ' badge-active'}`}>
              {company.disabled ? t('platform.state.disabled') : t('platform.state.active')}
            </span>
            {company.own && <span>{t('platform.own')}</span>}
          </p>
        </div>
        {split && facts}
      </div>

      {!split && facts}

      <div role="status">{notice && <div className={`notice notice-${notice.tone}`}>{notice.text}</div>}</div>
      {!disabling && <ErrorNotice error={act.error} />}

      <CompanyAios company={company} onDisable={askDisable} />

      <CompanyAdminsPanel company={company} onNotice={setNotice} split={split} />

      {/* 自己所在的公司不能停用（停了自己也进不来了），服务器也会拒绝 */}
      {company.disabled ? (
        <>
          <section className="manage-card" aria-labelledby="company-state-title">
            <div className="manage-row">
              <div className="manage-row-text">
                <h2 id="company-state-title" className="manage-card-title">
                  {t('platform.enableTitle')}
                </h2>
                <p className="manage-card-hint">{t('platform.enableBody')}</p>
              </div>
              {split && !company.own && <DeleteCompany company={company} bare />}
              <Button busy={act.isPending} onClick={enable}>
                {t('platform.enable')}
              </Button>
            </div>
          </section>
          {/* 只有停用了的公司能永久删除（服务器也要求先停用）；自己所在的公司本来就停用不了 */}
          {!split && !company.own && <DeleteCompany company={company} />}
        </>
      ) : (
        !company.own && (
          <section className="manage-card manage-danger" aria-labelledby="company-state-title">
            <div className="manage-row">
              <div className="manage-row-text">
                <h2 id="company-state-title" className="manage-card-title manage-danger-title">
                  {t('platform.dangerTitle')}
                </h2>
                <p className="manage-card-hint">{t('platform.disableBody')}</p>
              </div>
              <Button variant="quiet" className="danger-outline" onClick={askDisable}>
                {t('platform.disable')}
              </Button>
            </div>
          </section>
        )
      )}

      <Dialog
        open={disabling}
        title={t('platform.disableTitle', { name: company.name })}
        onClose={() => setDisabling(false)}
        actions={
          <>
            <Button variant="quiet" onClick={() => setDisabling(false)}>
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
    </>
  )
}

/** 永久删除：红边卡片（bare 只要按钮）；确认框里要打一遍公司名才能删，删完回到所有公司并说一声 */
function DeleteCompany({ company, bare = false }: { company: PlatformCompany; bare?: boolean }) {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const [open, setOpen] = useState(false)
  const [typed, setTyped] = useState('')
  const remove = usePlatformAction(() => deleteCompany(company.id))
  const matches = typed.trim() === company.name.trim()

  function close() {
    setOpen(false)
    setTyped('')
  }

  const openButton = (
    <Button
      variant="quiet"
      className="danger-outline"
      onClick={() => {
        remove.reset()
        setOpen(true)
      }}
    >
      {t('platform.deleteOpen')}
    </Button>
  )

  return (
    <>
      {bare ? (
        openButton
      ) : (
        <section className="manage-card manage-danger" aria-labelledby="company-delete-title">
          <div className="manage-row">
            <div className="manage-row-text">
              <h2 id="company-delete-title" className="manage-card-title manage-danger-title">
                {t('platform.deleteTitle')}
              </h2>
              <p className="manage-card-hint">{t('platform.deleteBody')}</p>
            </div>
            {openButton}
          </div>
        </section>
      )}

      <Dialog
        open={open}
        title={t('platform.deleteAsk', { name: company.name })}
        onClose={close}
        actions={
          <>
            <Button variant="quiet" onClick={close}>
              {t('common.cancel')}
            </Button>
            <Button
              variant="danger"
              disabled={!matches}
              busy={remove.isPending}
              onClick={() =>
                remove.mutate(undefined, {
                  onSuccess: () => navigate('/admin?tab=companies', { replace: true, state: { deleted: company.name } }),
                })
              }
            >
              {t('platform.deleteConfirm')}
            </Button>
          </>
        }
      >
        <p className="dialog-text">{t('platform.deleteWarn', { employees: company.employeeCount })}</p>
        <TextField
          label={t('platform.deleteType')}
          hint={company.name}
          value={typed}
          onChange={(e) => setTyped(e.target.value)}
          autoComplete="off"
          spellCheck={false}
        />
        <ErrorNotice error={remove.error} />
      </Dialog>
    </>
  )
}
