import { useEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, NavLink, useLocation, useParams, useSearchParams } from 'react-router'
import { useFileOverview, type FileScope } from '../api/fileCenter'
import { MOBILE, useMediaQuery } from '../chat/useMediaQuery'
import { Avatar } from '../ui/Avatar'
import { ChevronRightIcon, FileIcon } from '../ui/icons'
import { FileBrowser } from './FileBrowser'
import { fileTime } from './fileKind'
import { WhereLabel } from './parts'
import { DriveFolderView, SharedWithMeView, SpaceBar, TrashView } from './drive/DriveViews'
import { DriveItemPreview } from './drive/DriveItemPreview'
import type { PreviewPanel } from './drive/DrivePreview'
import { NewMenu, UploadPanel } from './drive/NewMenu'
import { SameNameDialog } from './drive/SameNameDialog'
import { RecentFiles } from './RecentFiles'
import { ChannelLibraryRoute, RecentOpened, StarredDrive, TeamLibraryView } from './drive/TeamFiles'
import { useWhere } from './useWhere'
import '../styles/files.css'
import { ListEmpty } from '../ui/ListEmpty'

export type FilesView =
  | 'home' | 'received' | 'mine' | 'starred' | 'people' | 'person' | 'chats' | 'chat' | 'images' | 'videos' | 'drive' | 'shared' | 'trash' | 'team' | 'channel'

/**
 * 「文件」页（/files）：所有聊天和频道里发过的文件汇总在一处（设计稿「文件页（第一期）」）。
 * 电脑上左边是 FilesSidebar（AppShell 里），这里是右边的内容：首页是「最近收到」加「全部文件」，
 * 别的是一张按范围、按人、按聊天筛好的文件表；窄屏左栏藏起来，顶上换成一排按钮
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
  const { t } = useTranslation()
  const narrow = useMediaQuery(MOBILE)
  const { userId, conversationId, folderId } = useParams()
  const overview = useFileOverview().data
  const where = useWhere()
  switch (view) {
    case 'home':
      return (
        <>
          <RecentOpened count={4} />
          <RecentFiles count={narrow ? 6 : 4} />
          <FileBrowser title={t('files.all')} filter={{ scope: 'all' }} section />
        </>
      )
    case 'starred':
      return (
        <>
          <StarredDrive />
          <FileBrowser key={view} title={t('files.scopes.starred')} filter={{ scope: 'starred' }} heading="h1" section />
        </>
      )
    case 'received':
    case 'mine':
      return <FileBrowser key={view} title={t(`files.scopes.${view}`)} filter={{ scope: view as FileScope }} heading="h1" section />
    case 'images':
    case 'videos':
      return <FileBrowser key={view} title={t(`files.${view}`)} filter={{ scope: 'all' }} fixedType={view} heading="h1" section />
    case 'person': {
      const name = overview?.senders.find((s) => s.userId === userId)?.displayName ?? t('files.people')
      return <FileBrowser key={userId} title={t('files.fromPerson', { name })} filter={{ scope: 'all', sender: userId }} heading="h1" />
    }
    case 'chat': {
      const label = (conversationId && where(conversationId)?.label) || t('files.someChat')
      return (
        <FileBrowser key={conversationId} title={t('files.inChat', { name: label })} filter={{ scope: 'all', conversation: conversationId }} heading="h1" />
      )
    }
    case 'drive':
      return <DriveFolderView key={folderId ?? 'root'} folderId={folderId ?? null} />
    case 'team':
      return <TeamLibraryView />
    case 'channel':
      return <ChannelLibraryRoute />
    case 'shared':
      return <SharedWithMeView />
    case 'trash':
      return <TrashView />
    case 'people':
      return <PeopleList />
    case 'chats':
      return <ChatList />
  }
}

/** 「按同事看」：给我发过文件的人，点进去是这个人发的文件 */
function PeopleList() {
  const { t, i18n } = useTranslation()
  const overview = useFileOverview()
  const senders = overview.data?.senders ?? []
  return (
    <section className="files-browser" aria-labelledby="files-people-title">
      <h1 id="files-people-title" className="files-heading is-section">{t('files.people')}</h1>
      {overview.isPending ? (
        <p className="files-status">{t('common.loading')}</p>
      ) : senders.length === 0 ? (
        <ListEmpty icon={<FileIcon />}>{t('files.empty.received')}</ListEmpty>
      ) : (
        <ul className="files-groups">
          {senders.map((s) => (
            <li key={s.userId}>
              <Link to={`/files/people/${s.userId}`} className="files-group">
                <Avatar name={s.displayName ?? '?'} seed={s.userId} src={s.avatarUrl} size={36} />
                <span className="files-group-text">
                  <span className="name-clip">{s.displayName ?? t('chat.formerMember')}</span>
                  <span className="files-meta">
                    {t('files.groupMeta', { count: s.count, when: fileTime(s.latest, i18n.language, t) })}
                  </span>
                </span>
                <ChevronRightIcon className="files-group-chevron" />
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

/** 「按聊天和频道看」：有文件的聊天和频道，点进去是那里的文件 */
function ChatList() {
  const { t, i18n } = useTranslation()
  const overview = useFileOverview()
  const where = useWhere()
  const chats = overview.data?.conversations ?? []
  return (
    <section className="files-browser" aria-labelledby="files-chats-title">
      <h1 id="files-chats-title" className="files-heading is-section">{t('files.chats')}</h1>
      {overview.isPending ? (
        <p className="files-status">{t('common.loading')}</p>
      ) : chats.length === 0 ? (
        <ListEmpty icon={<FileIcon />}>{t('files.empty.all')}</ListEmpty>
      ) : (
        <ul className="files-groups">
          {chats.map((c) => (
            <li key={c.conversationId}>
              <Link to={`/files/chats/${c.conversationId}`} className="files-group">
                <span className="files-group-text">
                  <WhereLabel where={where(c.conversationId)} />
                  <span className="files-meta">
                    {t('files.groupMeta', { count: c.count, when: fileTime(c.latest, i18n.language, t) })}
                  </span>
                </span>
                <ChevronRightIcon className="files-group-chevron" />
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

/** 窄屏（手机）顶上一排：全部、收到的、我发的、收藏、图片、视频、同事、聊天 */
function MobileNav() {
  const { t } = useTranslation()
  // 一排放不下、能左右滑：当前分区（比如靠右的「回收站」「同事」）滑进来，不藏在右边看不到
  const row = useRef<HTMLElement>(null)
  const { pathname } = useLocation()
  useEffect(() => {
    row.current?.querySelector('.active')?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' })
  }, [pathname])
  const links: [string, string][] = [
    ['/files/drive', t('drive.mine')],
    ['/files/shared', t('drive.sharedWithMe')],
    ['/files', t('files.types.all')],
    ['/files/received', t('files.scopes.received')],
    ['/files/mine', t('files.scopes.mine')],
    ['/files/starred', t('files.scopes.starred')],
    ['/files/images', t('files.images')],
    ['/files/videos', t('files.videos')],
    ['/files/people', t('files.people')],
    ['/files/chats', t('files.chatsShort')],
    ['/files/trash', t('drive.trash')],
  ]
  return (
    <nav className="files-mobile-nav" aria-label={t('files.nav')} ref={row}>
      {links.map(([to, label]) => (
        <NavLink key={to} to={to} end={to === '/files'} className="files-chip">
          {label}
        </NavLink>
      ))}
    </nav>
  )
}
