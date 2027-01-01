import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useSearchParams } from 'react-router'
import { useMe } from '../api/account'
import { useDepartments, useEmployees } from '../api/admin'
import { useAios } from '../api/aios'
import { useCompanies } from '../api/platform'
import { needsDecision } from '../platform/aiosGroups'
import { useAdminTeams } from '../api/teams'
import { useMobileShell } from '../app/mobile/useMobileShell'
import { Button } from '../ui/Button'
import { BuildingIcon, FolderIcon, GiftIcon, GlobeIcon, PlusIcon, UserIcon, UsersIcon } from '../ui/icons'
import { CompaniesTab } from '../platform/PlatformPage'
import { DepartmentsTab } from './DepartmentsTab'
import { EmployeesTab } from './EmployeesTab'
import { StorageTab } from './StorageTab'
import { TeamsTab } from './TeamsTab'
import { UpdatesTab } from './UpdatesTab'
import '../styles/admin.css'

/** 自己公司的分页（公司管理员） */
const COMPANY_TABS = ['employees', 'departments', 'teams', 'storage'] as const
type Tab = (typeof COMPANY_TABS)[number] | 'companies' | 'updates'

const TAB_ICONS: Record<Tab, ReactNode> = {
  employees: <UserIcon />,
  departments: <BuildingIcon />,
  teams: <UsersIcon />,
  storage: <FolderIcon />,
  companies: <GlobeIcon />,
  updates: <GiftIcon />,
}

/**
 * 管理后台。分页记在地址里：/admin 是员工（老链接 ?tab=employees 也是），?tab=departments 是部门，?tab=teams 是团队，
 * ?tab=storage 是空间（ADR-0029）；别的 tab 值当作员工（老链接 ?tab=stickers 也是：贴纸编辑的开关并进了员工详情的「角色」）。
 * 电脑上（2026-12 草图「管理 B」）：左边一栏是分页（带人数）和「还有几人没设密码」，右边一张卡片是分页内容；
 * 员工页是名单加详情（EmployeesTab 的 split）。手机上还是一行分页加数字卡片、员工表。
 * 新人不能自己申请，都在员工页由管理员添加（以前的「申请」页去掉了）。
 * 超级管理员多一个「所有公司」（?tab=companies，原来单独的「公司」页），电脑上在左栏一条分隔线下面：上面的分页只管自己公司，
 * 它管的是所有公司，分开放免得搞混。「更新内容」（?tab=updates）也在那下面。
 * 只是超级管理员、不是公司管理员的人只有这两项（自己公司的数据也不去查，查了是 404）
 */
export function AdminPage() {
  const { t } = useTranslation()
  const [params] = useSearchParams()
  const asked = params.get('tab')
  const me = useMe().data
  const companyAdmin = me?.role === 'superadmin'
  const platformAdmin = me?.platformAdmin === true
  const ownTabs: readonly Tab[] = companyAdmin ? COMPANY_TABS : []
  const tabs: Tab[] = [...ownTabs, ...(platformAdmin ? (['companies', 'updates'] as const) : [])]
  const tab: Tab = tabs.find((x) => x === asked) ?? tabs[0] ?? 'employees'
  const employees = useEmployees(companyAdmin).data
  const departments = useDepartments(companyAdmin).data
  const followsAios = !!useAios(companyAdmin).data?.link
  // AIOS 删了、里面还有人的部门：「部门」旁边一个点，提醒去处理
  const toSort = departments?.some((d) => d.aiosGone) ?? false
  // 有公司的商户在 AIOS 停用了：「所有公司」旁边一个点，由超级管理员决定
  const toDecide = useCompanies(platformAdmin).data?.some(needsDecision) ?? false
  const counts: Record<Tab, number | undefined> = {
    employees: employees?.length,
    departments: departments?.length,
    teams: useAdminTeams(companyAdmin).data?.length,
    storage: undefined,
    companies: undefined,
    updates: undefined,
  }
  const [adding, setAdding] = useState(false)
  const [creating, setCreating] = useState(false)
  const company = me?.companyName
  const mobile = useMobileShell()
  // 还没改临时密码的人（停用的不算）：电脑在左栏下面、手机在分页下面提醒一下，点了只看这些人
  const waiting = employees?.filter((e) => e.status === 'active' && !e.passwordSet).length ?? 0
  const waitingNote = waiting > 0 && (
    <Link to="/admin?state=waiting" className="admin-nav-waiting" replace>
      <span className="admin-nav-waiting-title">{t('admin.waitingNote', { count: waiting })}</span>
      <span className="admin-nav-waiting-sub">{t('admin.stats.waitingSub')}</span>
    </Link>
  )
  // 手机上分页条能左右滑：当前分页（比如「空间」）滑进来，不藏在右边
  const tabsRow = useRef<HTMLDivElement>(null)
  useEffect(() => {
    tabsRow.current?.querySelector('[aria-selected="true"]')?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' })
    // 人数到了以后前面的分页变宽，再滑一次
  }, [tab, mobile, counts.employees, counts.departments, counts.teams])
  const addLabel =
    tab === 'teams' ? t('admin.teams.create') : tab === 'departments' ? t('admin.departments.create') : t('admin.employees.add')
  // 部门跟着 AIOS 时在 AIOS 新建（ADR-0042）
  const hasAdd = tab !== 'storage' && tab !== 'companies' && tab !== 'updates' && !(tab === 'departments' && followsAios)
  const add = () => (tab === 'employees' ? setAdding(true) : setCreating(true))

  const content =
    tab === 'companies' ? (
      <CompaniesTab split={!mobile} />
    ) : tab === 'updates' ? (
      <UpdatesTab />
    ) : tab === 'storage' ? (
      <StorageTab split={!mobile} />
    ) : tab === 'teams' ? (
      <TeamsTab creating={creating} onCreating={setCreating} split={!mobile} />
    ) : tab === 'departments' ? (
      <DepartmentsTab creating={creating} onCreating={setCreating} split={!mobile} />
    ) : (
      <EmployeesTab adding={adding} onAdding={setAdding} split={!mobile} />
    )

  if (!mobile) {
    // 每个分页都是名单加详情（「＋」在名单上面，各分页自己画）
    return (
      <div className="admin-shell">
        <nav className="admin-nav" aria-label={t('admin.tabs')}>
          <h1 className="visually-hidden">{t('admin.title')}</h1>
          {companyAdmin && company && <p className="admin-nav-company">{company}</p>}
          <div className="admin-nav-tabs" role="tablist" aria-orientation="vertical" aria-label={t('admin.tabs')}>
            {tabs.map((x) => (
              <Link
                key={x}
                to={x === 'employees' ? '/admin' : `/admin?tab=${x}`}
                role="tab"
                id={`admin-tab-${x}`}
                aria-selected={tab === x}
                aria-controls="admin-panel"
                className={`settings-nav-item admin-nav-tab${tab === x ? ' active' : ''}${
                  x === 'companies' && companyAdmin ? ' is-platform' : ''
                }`}
                replace
              >
                {TAB_ICONS[x]}
                <span className="files-nav-label">{t(`admin.tab.${x}`)}</span>
                {x === 'departments' && toSort && <span className="aios-dot" role="img" aria-label={t('admin.aios.dot')} title={t('admin.aios.dot')} />}
                {x === 'companies' && toDecide && (
                  <span className="aios-dot" role="img" aria-label={t('platform.aios.dot')} title={t('platform.aios.dot')} />
                )}
                {counts[x] !== undefined && (
                  <span className="files-nav-count" aria-hidden="true">
                    {counts[x]}
                  </span>
                )}
              </Link>
            ))}
          </div>
          {companyAdmin && waitingNote}
        </nav>
        <div
          className={`admin-body is-${tab} is-split`}
          id="admin-panel"
          role="tabpanel"
          aria-labelledby={`admin-tab-${tab}`}
        >
          {content}
        </div>
      </div>
    )
  }

  return (
    <div className="page admin-page">
      <header className="admin-head">
        <h1 className="page-title">{t('admin.title')}</h1>
        <div className="admin-tabs" role="tablist" aria-label={t('admin.tabs')} ref={tabsRow}>
          {tabs.map((x) => (
            <Link
              key={x}
              to={x === 'employees' ? '/admin' : `/admin?tab=${x}`}
              role="tab"
              id={`admin-tab-${x}`}
              aria-selected={tab === x}
              aria-controls="admin-panel"
              replace
            >
              {t(`admin.tab.${x}`)}
              {counts[x] !== undefined && (
                <span className="admin-tab-count" aria-hidden="true">
                  {counts[x]}
                </span>
              )}
            </Link>
          ))}
        </div>
        {/* 每个分页右上角都有一个同样大小的按钮，切换时标题和下面的内容不跳 */}
        <Button className="admin-add" style={hasAdd ? undefined : { visibility: 'hidden' }} onClick={add}>
          <PlusIcon width={16} height={16} />
          {/* 手机上三个分页加按钮一行放不下：只留 +，字给读屏念 */}
          <span className="admin-add-label">{addLabel}</span>
        </Button>
      </header>
      {/* 和电脑一样不放说明和数字卡片；有人没设密码时分页下面一条提醒（只在员工页） */}
      {tab === 'employees' && companyAdmin && waitingNote}
      <div id="admin-panel" role="tabpanel" aria-labelledby={`admin-tab-${tab}`}>
        {content}
      </div>
    </div>
  )
}
