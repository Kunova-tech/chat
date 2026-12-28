import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { NavLink } from 'react-router'
import { SidebarHeading } from '../app/SidebarHeading'
import { FolderIcon, StarIcon, TrashIcon, UsersIcon } from '../ui/icons'
import { SpaceBar } from './drive/DriveViews'
import { NewMenu } from './drive/NewMenu'
import { TeamFilesNav } from './drive/TeamFiles'

/** 「文件」的中间一栏（电脑上）：我的文件、共享给我、收藏，有文件的团队，回收站，最下面是空间 */
export function FilesSidebar() {
  const { t } = useTranslation()
  const item = (to: string, label: string, icon: ReactNode) => (
    <li>
      <NavLink to={to} className="settings-nav-item files-nav-item">
        {icon}
        <span className="files-nav-label">{label}</span>
      </NavLink>
    </li>
  )
  return (
    <aside className="sidebar files-sidebar" aria-label={t('files.title')}>
      <SidebarHeading title={t('files.title')} />
      <div className="drive-new-wrap">
        <NewMenu />
      </div>
      <nav aria-label={t('files.nav')} className="files-nav">
        <ul className="settings-nav">
          {item('/files/drive', t('drive.mine'), <FolderIcon />)}
          {item('/files/shared', t('drive.sharedWithMe'), <UsersIcon />)}
          {item('/files/starred', t('files.starredTab'), <StarIcon />)}
        </ul>
        <TeamFilesNav />
        <ul className="settings-nav files-nav-trash">{item('/files/trash', t('drive.trash'), <TrashIcon />)}</ul>
      </nav>
      <SpaceBar />
    </aside>
  )
}
