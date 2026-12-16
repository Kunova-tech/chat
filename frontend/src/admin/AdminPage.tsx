import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useSearchParams } from 'react-router'
import { useMe } from '../api/account'
import { useDepartments, useEmployees } from '../api/admin'
import { useAdminTeams } from '../api/teams'
import { useMobileShell } from '../app/mobile/useMobileShell'
import { Button } from '../ui/Button'
import { BuildingIcon, FolderIcon, PlusIcon, StickerIcon, UserIcon, UsersIcon } from '../ui/icons'
import { AdminStats } from './AdminStats'
import { DepartmentsTab } from './DepartmentsTab'
import { EmployeesTab } from './EmployeesTab'
import { StickersTab } from './StickersTab'
import { StorageTab } from './StorageTab'
import { TeamsTab } from './TeamsTab'
import '../styles/admin.css'

const TABS = ['employees', 'departments', 'teams', 'storage', 'stickers'] as const
type Tab = (typeof TABS)[number]

const TAB_ICONS: Record<Tab, ReactNode> = {
  employees: <UserIcon />,
  departments: <BuildingIcon />,
  teams: <UsersIcon />,
  storage: <FolderIcon />,
  stickers: <StickerIcon />,
}

/**
 * 管理后台。分页记在地址里：/admin 是员工（老链接 ?tab=employees 也是），?tab=departments 是部门，?tab=teams 是团队，
 * ?tab=storage 是空间（ADR-0029），?tab=stickers 是贴纸编辑（ADR-0032）；别的 tab 值当作员工。
 * 电脑上（2026-12 草图「管理 B」）：左边一栏是分页（带人数）和「还有几人没设密码」，右边一张卡片是分页内容；
 * 员工页是名单加详情（EmployeesTab 的 split）。手机上还是一行分页加数字卡片、员工表。
 * 新人不能自己申请，都在员工页由管理员添加（以前的「申请」页去掉了）
 */
export function AdminPage() {
  const { t } = useTranslation()
  const [params] = useSearchParams()
  const asked = params.get('tab')
  const tab: Tab = TABS.find((x) => x === asked) ?? 'employees'
  const employees = useEmployees().data
  const counts: Record<Tab, number | undefined> = {
    employees: employees?.length,
    departments: useDepartments().data?.length,
    teams: useAdminTeams().data?.length,
    storage: undefined,
    stickers: undefined,
  }
  const [adding, setAdding] = useState(false)
  const [creating, setCreating] = useState(false)
  const company = useMe().data?.companyName
  const mobile = useMobileShell()
  // 手机上分页条能左右滑：当前分页（比如「贴纸」）滑进来，不藏在右边
  const tabsRow = useRef<HTMLDivElement>(null)
  useEffect(() => {
    tabsRow.current?.querySelector('[aria-selected="true"]')?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' })
    // 人数到了以后前面的分页变宽，再滑一次
  }, [tab, mobile, counts.employees, counts.departments, counts.teams])
  const addLabel =
    tab === 'teams' ? t('admin.teams.create') : tab === 'departments' ? t('admin.departments.create') : t('admin.employees.add')
  const hasAdd = tab !== 'storage' && tab !== 'stickers'
  const add = () => (tab === 'employees' ? setAdding(true) : setCreating(true))

  const content =
    tab === 'stickers' ? (
      <StickersTab />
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
    // 员工、部门、团队、空间是名单加详情（「＋」在名单上面），贴纸上面一行标题
    const split = tab === 'employees' || tab === 'departments' || tab === 'teams' || tab === 'storage'
    // 还没改临时密码的人（停用的不算）：左栏下面提醒一下，点了只看这些人
    const waiting = employees?.filter((e) => e.status === 'active' && !e.passwordSet).length ?? 0
    return (
      <div className="admin-shell">
        <nav className="admin-nav" aria-label={t('admin.tabs')}>
          <h1 className="visually-hidden">{t('admin.title')}</h1>
          {company && <p className="admin-nav-company">{company}</p>}
          <div className="admin-nav-tabs" role="tablist" aria-orientation="vertical" aria-label={t('admin.tabs')}>
            {TABS.map((x) => (
              <Link
                key={x}
                to={x === 'employees' ? '/admin' : `/admin?tab=${x}`}
                role="tab"
                id={`admin-tab-${x}`}
                aria-selected={tab === x}
                aria-controls="admin-panel"
                className={`settings-nav-item admin-nav-tab${tab === x ? ' active' : ''}`}
                replace
              >
                {TAB_ICONS[x]}
                <span className="files-nav-label">{t(`admin.tab.${x}`)}</span>
                {counts[x] !== undefined && (
                  <span className="files-nav-count" aria-hidden="true">
                    {counts[x]}
                  </span>
                )}
              </Link>
            ))}
          </div>
          {waiting > 0 && (
            <Link to="/admin?state=waiting" className="admin-nav-waiting" replace>
              <span className="admin-nav-waiting-title">{t('admin.waitingNote', { count: waiting })}</span>
              <span className="admin-nav-waiting-sub">{t('admin.stats.waitingSub')}</span>
            </Link>
          )}
        </nav>
        <div
          className={`admin-body is-${tab}${split ? ' is-split' : ''}`}
          id="admin-panel"
          role="tabpanel"
          aria-labelledby={`admin-tab-${tab}`}
        >
          {!split && (
            <header className="admin-body-head">
              <h2>{t(`admin.tab.${tab}`)}</h2>
              {hasAdd && (
                <Button className="admin-add" onClick={add}>
                  <PlusIcon width={16} height={16} />
                  {addLabel}
                </Button>
              )}
            </header>
          )}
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
          {TABS.map((x) => (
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
      {/* 管的是哪家公司（线上原来就有这一行；超级管理员在几家公司之间来回时尤其要看清） */}
      {company && <p className="page-lead admin-lead">{t('admin.lead', { company })}</p>}
      <AdminStats />
      <div id="admin-panel" role="tabpanel" aria-labelledby={`admin-tab-${tab}`}>
        {content}
      </div>
    </div>
  )
}
