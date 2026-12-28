import { useEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { Navigate, NavLink, useLocation, useParams, useSearchParams } from 'react-router'
import { MOBILE, useMediaQuery } from '../chat/useMediaQuery'
import { DriveFolderView, SharedWithMeView, SpaceBar, TrashView } from './drive/DriveViews'
import { DriveItemPreview } from './drive/DriveItemPreview'
import type { PreviewPanel } from './drive/DrivePreview'
import { NewMenu, UploadPanel } from './drive/NewMenu'
import { SameNameDialog } from './drive/SameNameDialog'
import { ChannelLibraryRoute, RecentOpened, TeamLibraryView } from './drive/TeamFiles'
import { StarredView } from './StarredView'
import '../styles/files.css'

export type FilesView = 'starred' | 'drive' | 'shared' | 'trash' | 'team' | 'channel'

/**
 * 「文件」页：只有存进来的文件：我的文件、共享给我、收藏、团队文件、回收站。聊天里发的文件不在这里，
 * 在各个聊天自己的「文件」里；要留着就「存到我的文件」。
 * 电脑上左边是 FilesSidebar（AppShell 里），这里是右边的内容；窄屏左栏藏起来，顶上换成一排按钮
 */
export function FilesPage({ view }: { view: FilesView }) {
  const narrow = useMediaQuery(MOBILE)
  return (
    <div className="files-page">
      {narrow && <MobileNav />}
      <FilesContent view={view} />
      {narrow && view === 'drive' && <SpaceBar />}
      {narrow && <NewMenu floating />}
      <UploadPanel />
      <SameNameDialog />
      <OpenFromLink />
    </div>
  )
}

/** /files 就是「我的文件」；?open=…（「动态」里点评论）要跟着带过去 */
export function FilesHome() {
  const { search } = useLocation()
  return <Navigate to={{ pathname: '/files/drive', search }} replace />
}

/** 地址里带 ?open=文件&panel=comments（「动态」里点评论）：直接打开这个文件，关了去掉 */
function OpenFromLink() {
  const [params, setParams] = useSearchParams()
  const open = params.get('open')
  if (!open) return null
  const panel = params.get('panel')
  return (
    <DriveItemPreview
      key={open}
      itemId={open}
      panel={panel === 'comments' || panel === 'versions' ? (panel as PreviewPanel) : null}
      onClose={() => {
        const next = new URLSearchParams(params)
        next.delete('open')
        next.delete('panel')
        setParams(next, { replace: true })
      }}
    />
  )
}

function FilesContent({ view }: { view: FilesView }) {
  const { folderId } = useParams()
  switch (view) {
    case 'drive':
      return (
        <>
          {!folderId && <RecentOpened count={4} />}
          <DriveFolderView key={folderId ?? 'root'} folderId={folderId ?? null} />
        </>
      )
    case 'starred':
      return <StarredView />
    case 'team':
      return <TeamLibraryView />
    case 'channel':
      return <ChannelLibraryRoute />
    case 'shared':
      return <SharedWithMeView />
    case 'trash':
      return <TrashView />
  }
}

/** 窄屏（手机）顶上一排：我的文件、共享给我、收藏、回收站 */
function MobileNav() {
  const { t } = useTranslation()
  // 一排放不下、能左右滑：当前分区（比如靠右的「回收站」）滑进来，不藏在右边看不到
  const row = useRef<HTMLElement>(null)
  const { pathname } = useLocation()
  useEffect(() => {
    row.current?.querySelector('.active')?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' })
  }, [pathname])
  const links: [string, string][] = [
    ['/files/drive', t('drive.mine')],
    ['/files/shared', t('drive.sharedWithMe')],
    ['/files/starred', t('files.starredTab')],
    ['/files/trash', t('drive.trash')],
  ]
  return (
    <nav className="files-mobile-nav" aria-label={t('files.nav')} ref={row}>
      {links.map(([to, label]) => (
        <NavLink key={to} to={to} className="files-chip">
          {label}
        </NavLink>
      ))}
    </nav>
  )
}
