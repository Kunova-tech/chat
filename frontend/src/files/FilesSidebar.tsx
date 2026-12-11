import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { NavLink } from 'react-router'
import { useFileOverview } from '../api/fileCenter'
import { SidebarHeading } from '../app/SidebarHeading'
import { ChatIcon, DownloadIcon, FolderIcon, GalleryIcon, HomeIcon, StarIcon, TrashIcon, UploadIcon, UserIcon, UsersIcon, VideoIcon } from '../ui/icons'
import { SpaceBar } from './drive/DriveViews'
import { NewMenu } from './drive/NewMenu'
import { TeamFilesNav } from './drive/TeamFiles'
import { WhereLabel } from './parts'
import { useWhere } from './useWhere'

/** 「常去的聊天」显示几个 */
const FREQUENT = 3

/**
 * 「文件」的中间一栏（电脑上，设计稿「文件页 · 电脑版」）：首页、收到的、我发的、收藏（后面是个数），
 * 「按…看」：同事、聊天和频道、图片和视频，「常去的聊天」：文件最多的三个聊天
 */
export function FilesSidebar() {
  const { t } = useTranslation()
  const overview = useFileOverview().data
  const where = useWhere()
  const item = (to: string, label: ReactNode, icon: ReactNode, count?: number, end = false) => (
    <li>
      <NavLink to={to} end={end} className="settings-nav-item files-nav-item">
        {icon}
        <span className="files-nav-label">{label}</span>
        {count !== undefined && <span className="files-nav-count">{count}</span>}
      </NavLink>
    </li>
  )
  const frequent = (overview?.conversations ?? []).slice(0, FREQUENT)
  return (
    <aside className="sidebar files-sidebar" aria-label={t('files.title')}>
      <SidebarHeading title={t('files.title')} />
      <div className="drive-new-wrap">
        <NewMenu />
      </div>
      <nav aria-label={t('files.nav')} className="files-nav">
        <ul className="settings-nav">
          {item('/files', t('files.home'), <HomeIcon />, undefined, true)}
          {item('/files/drive', t('drive.mine'), <FolderIcon />)}
          {item('/files/shared', t('drive.sharedWithMe'), <UsersIcon />)}
          {item('/files/received', t('files.scopes.received'), <DownloadIcon />, overview?.received)}
          {item('/files/mine', t('files.scopes.mine'), <UploadIcon />, overview?.mine)}
          {item('/files/starred', t('files.scopes.starred'), <StarIcon />, overview?.starred)}
        </ul>
        <TeamFilesNav />
        <h3 className="files-nav-cap">{t('files.browseBy')}</h3>
        <ul className="settings-nav">
          {item('/files/people', t('files.people'), <UserIcon />)}
          {item('/files/chats', t('files.chats'), <ChatIcon />)}
          {item('/files/images', t('files.images'), <GalleryIcon />)}
          {item('/files/videos', t('files.videos'), <VideoIcon />)}
        </ul>
        {frequent.length > 0 && (
          <>
            <h3 className="files-nav-cap">{t('files.frequent')}</h3>
            <ul className="settings-nav">
              {frequent.map((c) => (
                <li key={c.conversationId}>
                  <NavLink to={`/files/chats/${c.conversationId}`} className="settings-nav-item files-nav-item files-nav-chat">
                    <WhereLabel where={where(c.conversationId)} />
                    <span className="files-nav-count">{c.count}</span>
                  </NavLink>
                </li>
              ))}
            </ul>
          </>
        )}
        <ul className="settings-nav files-nav-trash">{item('/files/trash', t('drive.trash'), <TrashIcon />)}</ul>
      </nav>
      <SpaceBar />
    </aside>
  )
}
