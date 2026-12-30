import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, NavLink, useMatch, useParams } from 'react-router'
import { useDriveRecent, useDriveStarred, useTeamLibraries, type DriveUsage, type LocatedItem } from '../../api/drive'
import { formatSize } from '../../api/files'
import { ErrorNotice } from '../../ui/ErrorNotice'
import { ChevronRightIcon, FolderIcon, HashIcon } from '../../ui/icons'
import { fileTime } from '../fileKind'
import { DriveArt } from '../parts'
import { DrivePreview } from './DrivePreview'
import { OpenFile } from './OpenFile'
import { placeHref, placeText } from './place'
import { ChannelLibraryView } from './DriveViews'

/** 团队空间条：用了多少 / 一共多少（频道文件库共用，不算个人空间） */
function TeamSpace({ usage }: { usage: DriveUsage }) {
  const { t, i18n } = useTranslation()
  const size = (n: number) => formatSize(n, i18n.language)
  return (
    <div className="drive-space is-team">
      <p className="drive-space-line">
        <span className="drive-space-title">{t('drive.teamSpace')}</span>
        <span className="files-meta">{`${size(usage.used)} / ${size(usage.quota)}`}</span>
      </p>
      <div className="drive-bar" role="img" aria-label={t('drive.teamSpaceLabel', { used: size(usage.used), quota: size(usage.quota) })}>
        <i style={{ width: `${Math.min(100, (usage.used / Math.max(1, usage.quota)) * 100)}%` }} />
      </div>
    </div>
  )
}

/** 「文件」左栏里的「团队文件」：我在的、频道里放了文件的团队，点开是团队里我能看的频道 */
export function TeamFilesNav() {
  const { t } = useTranslation()
  const open = useMatch('/files/team/:teamId/*')?.params.teamId
  // 只列有文件的团队（文件库都空着的不占地方）；正在看的那个团队照样列出来，好知道自己在哪
  const teams = (useTeamLibraries().data ?? []).filter((team) => team.id === open || team.channels.some((c) => c.count > 0))
  if (teams.length === 0) return null
  return (
    <>
      <h3 className="files-nav-cap">{t('drive.teamFiles')}</h3>
      <ul className="settings-nav">
        {teams.map((team) => (
          <li key={team.id}>
            <NavLink to={`/files/team/${team.id}`} className="settings-nav-item files-nav-item">
              <span className="files-team-dot" aria-hidden="true">{team.name.slice(0, 1)}</span>
              <span className="files-nav-label name-clip">{team.name}</span>
            </NavLink>
          </li>
        ))}
      </ul>
    </>
  )
}

/** 一个团队的文件：每个我在的频道一个文件库，下面是团队空间 */
export function TeamLibraryView() {
  const { t } = useTranslation()
  const { teamId } = useParams()
  const teams = useTeamLibraries()
  const team = teams.data?.find((x) => x.id === teamId)
  if (teams.isError) return <ErrorNotice error={teams.error} />
  return (
    <section className="files-browser" aria-labelledby="drive-team-title">
      <div className="files-toolbar">
        <h1 id="drive-team-title" className="files-heading">{team?.name ?? t('drive.teamFiles')}</h1>
      </div>
      <p className="files-meta drive-lead">{t('drive.teamLead')}</p>
      {teams.isPending ? (
        <p className="files-status">{t('common.loading')}</p>
      ) : !team ? (
        <p className="files-status">{t('drive.teamGone')}</p>
      ) : (
        <>
          <ul className="files-groups">
            {team.channels.map((c) => (
              <li key={c.id}>
                <Link to={`/files/channel/${c.id}`} className="files-group">
                  <span className="pick-icon" aria-hidden="true">
                    <HashIcon width={16} height={16} />
                  </span>
                  <span className="files-group-text">
                    <span className="name-clip">{c.name}</span>
                    <span className="files-meta">{t('drive.itemCount', { count: c.count })}</span>
                  </span>
                  <ChevronRightIcon className="files-group-chevron" />
                </Link>
              </li>
            ))}
          </ul>
          <div className="drive-space-card">
            <TeamSpace usage={team.usage} />
            <p className="files-meta drive-space-aside">{t('drive.teamSpaceNote')}</p>
          </div>
        </>
      )}
    </section>
  )
}

/** /files/channel/:channelId */
export function ChannelLibraryRoute() {
  const { channelId = '' } = useParams()
  return <ChannelLibraryView key={channelId} channelId={channelId} />
}

/** 「我的文件」最上层上面一排「最近打开」：网盘和频道文件库里我最近打开看过的文件。没有时整段不出现 */
export function RecentOpened({ count }: { count: number }) {
  const { t } = useTranslation()
  const recent = useDriveRecent()
  const list = (recent.data ?? []).filter((x) => !x.item.folder).slice(0, count)
  return <DriveCards id="drive-recent-title" title={t('drive.recentOpened')} lead={t('drive.recentOpenedLead')} list={list} />
}

/** 「收藏」页上面：网盘和频道文件库里收藏的（ADR-0029）。没有时整段不出现 */
export function StarredDrive() {
  const { t } = useTranslation()
  const starred = useDriveStarred()
  return <DriveCards id="drive-starred-title" title={t('drive.starredTitle')} lead={t('drive.starredLead')} list={starred.data ?? []} />
}

/** 一排文件卡片：点了预览（不能预览的去它在的文件夹），下面写在哪 */
function DriveCards({ id, title, lead, list }: { id: string; title: string; lead: string; list: LocatedItem[] }) {
  const { t, i18n } = useTranslation()
  // 记的是哪个文件，不是第几个：列表重新拉过顺序会变（「最近打开」）
  const [openId, setOpenId] = useState<string | null>(null)
  const previewable = list.filter((x) => x.item.preview)
  const at = previewable.findIndex((p) => p.item.id === openId)
  if (list.length === 0) return null
  return (
    <section className="files-recent" aria-labelledby={id}>
      <div className="files-recent-head">
        <h2 id={id} className="files-heading">{title}</h2>
        <p className="files-recent-lead">{lead}</p>
      </div>
      <ul className="files-cards">
        {list.map((x) => {
          const open = () => setOpenId(x.item.id)
          const art = <DriveArt item={x.item} cover />
          return (
            <li key={x.item.id} className="files-card">
              {x.item.preview ? (
                <OpenFile item={x.item} className="files-card-preview" label={t('files.open', { name: x.item.name })} onOpen={open}>
                  {art}
                </OpenFile>
              ) : (
                <Link to={placeHref(x)} className="files-card-preview" aria-label={t('files.open', { name: x.item.name })}>
                  {art}
                </Link>
              )}
              <span className="files-card-body">
                <span className="files-card-name name-clip" title={x.item.name}>{x.item.name}</span>
                <span className="files-card-meta name-clip">{placeText(x, t)}</span>
                <span className="files-card-foot">
                  <span className="files-card-time">{x.openedAt ? fileTime(x.openedAt, i18n.language, t) : ''}</span>
                  <Link to={placeHref(x)} className="files-card-open">
                    <FolderIcon width={14} height={14} />
                    {t('drive.openFolder')}
                  </Link>
                </span>
              </span>
            </li>
          )
        })}
      </ul>
      {at >= 0 && (
        <DrivePreview
          items={previewable.map((p) => p.item)}
          index={at}
          where={previewable[at] ? placeText(previewable[at], t) : null}
          onIndex={(i) => setOpenId(previewable[i].item.id)}
          onClose={() => setOpenId(null)}
        />
      )}
    </section>
  )
}
