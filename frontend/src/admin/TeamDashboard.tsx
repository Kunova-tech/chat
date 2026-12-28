import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router'
import { useMe } from '../api/account'
import { useAdminTeamFiles, type TeamFile } from '../api/drive'
import { formatSize } from '../api/files'
import { useAddMembers, useAdminTeamStats, useMembers, type AdminTeam, type TeamChannelStat } from '../api/teams'
import { useStatusOf } from '../chat/presence'
import { formatListTime } from '../lib/format'
import { TeamIconPicker } from '../teams/TeamIconPicker'
import { TeamManageBody } from '../teams/ManageTeamPage'
import { AddTeamMembersDialog } from '../teams/MembersPage'
import { Avatar } from '../ui/Avatar'
import { Button } from '../ui/Button'
import { Dialog } from '../ui/Dialog'
import { ErrorNotice } from '../ui/ErrorNotice'
import { ArrowRightIcon, HashIcon, PlusIcon, SettingsIcon } from '../ui/icons'
import { TeamDriveQuotaSection } from './DriveQuotaSection'

/** 成员墙最多画这么多个头像，多的写「还有 N 位」 */
const WALL = 16
const KINDS = ['video', 'image', 'document', 'other'] as const

/**
 * 电脑上管理后台「团队」页（2026-12 设计稿「团队 · 电脑」）：上面一排团队小胶囊和「新建团队」，下面是选中团队的看板。
 * 看板：团队图标、名字、人数和负责人（「设置」里是原来的管理团队：改名、换图标、成员、空间、删除；「加成员」直接加人），
 * 四个数字（成员和在线、7 天消息、频道、文件），左边频道（每周几条）和最近的文件，右边成员头像、团队空间、动态。
 * 管理员不在团队里时只看数字（ADR-0019）：频道和文件的位置写「你不是这个团队的成员」，可以把自己加进去
 */
export function TeamDashboard({
  teams,
  pickedId,
  onPick,
  onCreate,
  onRemoving,
  onDeleted,
}: {
  teams: AdminTeam[]
  pickedId: string | null
  onPick: (id: string) => void
  onCreate: () => void
  onRemoving: (team: AdminTeam) => void
  onDeleted: () => void
}) {
  const { t } = useTranslation()
  const team = teams.find((x) => x.id === pickedId) ?? teams[0] ?? null
  return (
    <div className="dash">
      <nav className="td-tabs" aria-label={t('admin.teams.dash.teamsLabel')}>
        <div className="td-tab-list">
          {teams.map((x) => (
            <button
              key={x.id}
              type="button"
              className="td-tab"
              aria-pressed={team?.id === x.id}
              onClick={() => onPick(x.id)}
            >
              {x.name}
            </button>
          ))}
        </div>
        <button type="button" className="td-tab td-tab-new" onClick={onCreate}>
          <PlusIcon width={15} height={15} aria-hidden="true" />
          {t('admin.teams.create')}
        </button>
      </nav>
      {team ? (
        <TeamOverview key={team.id} team={team} onRemoving={() => onRemoving(team)} onDeleted={onDeleted} />
      ) : (
        <p className="dash-empty">{t('admin.teams.dash.none')}</p>
      )}
    </div>
  )
}

function TeamOverview({ team, onRemoving, onDeleted }: { team: AdminTeam; onRemoving: () => void; onDeleted: () => void }) {
  const { t, i18n } = useTranslation()
  const me = useMe().data
  const stats = useAdminTeamStats(team.id)
  const files = useAdminTeamFiles(team.id)
  const members = useMembers(team.id)
  const statusOf = useStatusOf()
  const add = useAddMembers(team.id)
  const [settings, setSettings] = useState(false)
  const [adding, setAdding] = useState(false)
  const [spacing, setSpacing] = useState(false)
  const size = (n: number) => formatSize(n, i18n.language)
  const list = members.data ?? []
  const names = new Map(list.map((m) => [m.userId, m.displayName]))
  const online = list.filter((m) => statusOf(m.userId) !== 'offline').length
  const leaders = team.leaders.map((l) => l.displayName).join(t('chat.nameSeparator'))
  const s = stats.data
  const f = files.data
  const week = s ? s.days.reduce((a, b) => a + b, 0) : 0
  const busiest = s ? Math.max(1, ...s.days) : 1

  return (
    <>
      <header className="td-head">
        {/* 点图标就能换（和「设置」里一样），右下角一个相机 */}
        <div className="td-icon">
          <TeamIconPicker team={team} />
        </div>
        <div className="td-head-text">
          <h2 className="td-title name-wrap">{team.name}</h2>
          <p className="dash-lead">
            {t('admin.teams.dash.members', { count: team.memberCount })}
            {' · '}
            {leaders ? t('admin.teams.dash.ledBy', { names: leaders }) : t('admin.teams.noLeader')}
          </p>
        </div>
        <div className="td-head-actions">
          <Button variant="quiet" onClick={() => setSettings(true)}>
            <SettingsIcon width={16} height={16} aria-hidden="true" />
            {t('admin.teams.dash.settings')}
          </Button>
          <Button onClick={() => setAdding(true)}>
            <PlusIcon width={16} height={16} aria-hidden="true" />
            {t('admin.teams.dash.addMembers')}
          </Button>
        </div>
      </header>

      <ErrorNotice error={stats.error ?? files.error ?? members.error} />

      <div className="dash-row td-body">
        <div className="dash-wide td-col">
          <section className="dash-stats td-stats" aria-label={t('admin.teams.dash.stats')}>
            <div className="dash-card dash-stat">
              <span className="dash-stat-label">{t('admin.teams.dash.statMembers')}</span>
              <strong className="dash-stat-value">{team.memberCount}</strong>
              {/* 名单没拉到时不写「0 人在线」 */}
              {members.data && (
                <span className="dash-stat-sub td-online">
                  <i className="td-online-dot" aria-hidden="true" />
                  {t('admin.teams.dash.online', { count: online })}
                </span>
              )}
            </div>
            <div className="dash-card dash-stat">
              <span className="dash-stat-label">{t('admin.teams.dash.statMessages')}</span>
              <strong className="dash-stat-value">{s ? week : '–'}</strong>
              {s && (
                <span className="td-spark" role="img" aria-label={t('admin.teams.dash.messagesByDay', { counts: s.days.join(', ') })}>
                  {s.days.map((n, i) => (
                    <span
                      key={i}
                      className={i === s.days.length - 1 ? 'is-today' : undefined}
                      style={{ height: `${Math.max(8, Math.round((n / busiest) * 100))}%` }}
                    />
                  ))}
                </span>
              )}
            </div>
            <div className="dash-card dash-stat">
              <span className="dash-stat-label">{t('admin.teams.dash.statChannels')}</span>
              <strong className="dash-stat-value">{s ? s.channels : '–'}</strong>
              {s && <span className="dash-stat-sub">{t('admin.teams.dash.activeChannels', { count: s.activeChannels })}</span>}
            </div>
            <div className="dash-card dash-stat">
              <span className="dash-stat-label">{t('admin.teams.dash.statFiles')}</span>
              <strong className="dash-stat-value">{f ? f.files : '–'}</strong>
              {f && <span className="dash-stat-sub">{t('admin.teams.dash.filesSize', { size: size(f.used) })}</span>}
            </div>
          </section>

          <section className="dash-card" aria-labelledby="td-channels">
            <div className="dash-card-head">
              <h3 id="td-channels" className="dash-card-title">
                {t('admin.teams.dash.channels')}
              </h3>
            </div>
            {s && s.channelList === null && (
              <NotMember busy={add.isPending} onJoin={me ? () => add.mutate([me.id]) : undefined} />
            )}
            {s?.channelList && s.channelList.length === 0 && <p className="dash-empty">{t('admin.teams.dash.noChannels')}</p>}
            {s?.channelList && s.channelList.length > 0 && <ChannelList teamId={team.id} channels={s.channelList} />}
          </section>

          <section className="dash-card" aria-labelledby="td-files">
            <div className="dash-card-head">
              <h3 id="td-files" className="dash-card-title">
                {t('admin.teams.dash.recentFiles')}
              </h3>
              {f?.recent && (
                <Link to={`/files/team/${team.id}`} className="dash-link">
                  {t('admin.teams.dash.openFiles')}
                  <ArrowRightIcon width={14} height={14} aria-hidden="true" />
                </Link>
              )}
            </div>
            {f && f.recent === null && <NotMember />}
            {f?.recent && f.recent.length === 0 && <p className="dash-empty">{t('admin.teams.dash.noFiles')}</p>}
            {f?.recent && f.recent.length > 0 && (
              <ul className="td-files">
                {f.recent.map((x) => (
                  <li key={x.id}>
                    <Link to={`/files/channel/${x.channelId}`} className="td-file">
                      <span className={`td-file-badge is-${kindOf(x)}`} aria-hidden="true">
                        {badgeOf(x)}
                      </span>
                      <span className="td-file-text">
                        <span className="td-file-name name-clip">{x.name}</span>
                        <span className="dash-sub name-clip">
                          {[channelLabel(x.channelName, x.parentName), x.createdByName, formatListTime(x.createdAt, i18n.language, t('chat.yesterday'))]
                            .filter(Boolean)
                            .join(' · ')}
                        </span>
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>

        <div className="dash-narrow td-col">
          <section className="dash-card" aria-labelledby="td-members">
            <div className="dash-card-head">
              <h3 id="td-members" className="dash-card-title">
                {t('admin.teams.dash.membersTitle')}
              </h3>
              <button type="button" className="dash-link" onClick={() => setSettings(true)}>
                {t('admin.teams.dash.manage')}
              </button>
            </div>
            <ul className="td-wall">
              {list.slice(0, WALL).map((m) => {
                const status = statusOf(m.userId)
                return (
                  <li key={m.userId} className={m.role === 'admin' ? 'is-leader' : undefined}>
                    <span className="td-face">
                      <Avatar name={m.displayName} seed={m.userId} size={48} src={m.avatarUrl} />
                      {status !== 'offline' && <i className={`td-dot is-${status}`} aria-hidden="true" />}
                    </span>
                    <span className="td-wall-name name-clip">{m.displayName}</span>
                    {m.role === 'admin' && <span className="td-wall-role">{t('admin.teams.dash.leader')}</span>}
                  </li>
                )
              })}
            </ul>
            {list.length > WALL && (
              <button type="button" className="dash-link td-wall-more" onClick={() => setSettings(true)}>
                {t('admin.teams.dash.moreMembers', { count: list.length - WALL })}
              </button>
            )}
          </section>

          <section className="dash-card" aria-labelledby="td-space">
            <div className="dash-card-head">
              <h3 id="td-space" className="dash-card-title">
                {t('admin.teams.dash.space')}
              </h3>
            </div>
            {f && <SpaceRing used={f.used} quota={f.quota} />}
            {f && f.used > 0 && (
              <p className="td-kinds">
                {KINDS.filter((k) => f.kinds[k] > 0)
                  .map((k) => t(`admin.teams.dash.kinds.${k}`, { percent: Math.round((f.kinds[k] / Math.max(1, f.used)) * 100) }))
                  .join(' · ')}
              </p>
            )}
            <Button variant="quiet" block onClick={() => setSpacing(true)}>
              {t('admin.teams.dash.adjustSpace')}
            </Button>
          </section>

          <section className="dash-card" aria-labelledby="td-activity">
            <div className="dash-card-head">
              <h3 id="td-activity" className="dash-card-title">
                {t('admin.teams.dash.activity')}
              </h3>
            </div>
            <Activity
              joins={list.map((m) => ({ id: m.userId, name: m.displayName, avatarUrl: m.avatarUrl, at: m.joinedAt }))}
              channels={s?.channelList ?? []}
              files={f?.recent ?? []}
              names={names}
              faces={new Map(list.map((m) => [m.userId, m.avatarUrl]))}
            />
          </section>
        </div>
      </div>

      {settings && (
        <Dialog
          open
          wide
          className="td-settings-dialog"
          title={t('admin.teams.dash.settingsTitle')}
          onClose={() => setSettings(false)}
          actions={
            <Button variant="quiet" onClick={() => setSettings(false)}>
              {t('common.close')}
            </Button>
          }
        >
          <div className="team-detail td-settings">
            <TeamManageBody
              team={team}
              inline
              onRemoving={onRemoving}
              onDeleted={() => {
                setSettings(false)
                onDeleted()
              }}
            />
          </div>
        </Dialog>
      )}
      <AddTeamMembersDialog teamId={team.id} teamName={team.name} open={adding} onClose={() => setAdding(false)} />
      {spacing && (
        <Dialog
          open
          title={t('admin.storage.adjustTitle', { name: team.name })}
          onClose={() => setSpacing(false)}
          actions={
            <Button variant="quiet" onClick={() => setSpacing(false)}>
              {t('common.close')}
            </Button>
          }
        >
          <TeamDriveQuotaSection teamId={team.id} />
        </Dialog>
      )}
    </>
  )
}

/** 管理员不在团队里：频道和文件的位置写一行说明；频道那张卡片上多一个「把我加进团队」 */
function NotMember({ onJoin, busy }: { onJoin?: () => void; busy?: boolean }) {
  const { t } = useTranslation()
  return (
    <div className="td-not-member">
      <p>{t('admin.teams.dash.notMember')}</p>
      {onJoin && (
        <Button size="small" variant="quiet" busy={busy} onClick={onJoin}>
          {t('admin.teams.dash.joinMyself')}
        </Button>
      )}
    </div>
  )
}

const channelLabel = (name?: string | null, parent?: string | null) => (parent ? `${parent} › ${name ?? ''}` : (name ?? ''))

function ChannelList({ teamId, channels }: { teamId: string; channels: TeamChannelStat[] }) {
  const { t } = useTranslation()
  const most = Math.max(1, ...channels.map((c) => c.weekMessages))
  return (
    <ul className="td-channels">
      {channels.map((c) => (
        <li key={c.id}>
          <Link to={`/t/${teamId}/c/${c.id}`} className="td-channel">
            <span className="td-channel-icon" aria-hidden="true">
              <HashIcon width={16} height={16} />
            </span>
            <span className="td-channel-text">
              <span className="td-channel-name name-clip">{channelLabel(c.name, c.parentName)}</span>
              <span className="dash-sub">
                {c.isDefault
                  ? t('admin.teams.dash.everyone')
                  : c.workgroup
                    ? t('admin.teams.dash.workgroup', { count: c.members })
                    : t('admin.teams.dash.channelMembers', { count: c.members })}
              </span>
            </span>
            <span className="admin-storage-bar sd-bar td-channel-bar" aria-hidden="true">
              <span style={{ width: `${Math.round((c.weekMessages / most) * 100)}%` }} />
            </span>
            <span className="td-channel-count">{t('admin.teams.dash.perWeek', { count: c.weekMessages })}</span>
          </Link>
        </li>
      ))}
    </ul>
  )
}

/** 团队空间的圆环：中间写用了多少、共多少 */
function SpaceRing({ used, quota }: { used: number; quota: number }) {
  const { t, i18n } = useTranslation()
  const r = 58
  const length = 2 * Math.PI * r
  const share = quota > 0 ? Math.min(1, used / quota) : used > 0 ? 1 : 0
  const level = share >= 0.9 ? ' is-full' : share >= 0.75 ? ' is-high' : ''
  const usedText = formatSize(used, i18n.language)
  const quotaText = formatSize(quota, i18n.language)
  return (
    <div className="td-ring">
      <svg width="150" height="150" viewBox="0 0 150 150" role="img" aria-label={t('admin.teams.dash.spaceLabel', { used: usedText, quota: quotaText })}>
        <circle className="td-ring-track" cx="75" cy="75" r={r} />
        <circle
          className={`td-ring-fill${level}`}
          cx="75"
          cy="75"
          r={r}
          strokeDasharray={`${Math.max(share * length, share > 0 ? 3 : 0)} ${length}`}
          transform="rotate(-90 75 75)"
        />
      </svg>
      <span className="td-ring-text" aria-hidden="true">
        <strong>{usedText}</strong>
        <span>{t('admin.teams.dash.spaceOf', { size: quotaText })}</span>
      </span>
    </div>
  )
}

/** 文件小方块上的字：扩展名（最多 4 个字母） */
const badgeOf = (f: TeamFile) => {
  const ext = f.name.includes('.') ? f.name.split('.').pop()! : ''
  return (ext || '·').slice(0, 4).toUpperCase()
}

const kindOf = (f: TeamFile) => {
  const mime = f.mimeType ?? ''
  if (mime.startsWith('video/')) return 'video'
  if (mime.startsWith('image/')) return 'image'
  if (mime === 'application/pdf') return 'pdf'
  return 'doc'
}

interface Entry {
  key: string
  who: string
  text: string
  at: string
}

/**
 * 动态：从已有的数据拼出来，新的在前、最多 5 条：谁加入了团队（成员名单的加入时间），
 * 谁建了频道或工作组（频道列表，只有管理员在团队里才有），谁传了文件（最近的文件，同一个人同一天合成一条）
 */
function Activity({ joins, channels, files, names, faces }: {
  joins: { id: string; name: string; avatarUrl: string | null; at: string }[]
  channels: TeamChannelStat[]
  files: TeamFile[]
  names: Map<string, string>
  faces: Map<string, string | null>
}) {
  const { t, i18n } = useTranslation()
  const entries: Entry[] = joins.map((j) => ({ key: `join-${j.id}`, who: j.id, text: t('admin.teams.dash.joined', { name: j.name }), at: j.at }))
  for (const c of channels) {
    const name = c.createdBy ? names.get(c.createdBy) : undefined
    if (!name || c.isDefault) continue
    const channel = channelLabel(c.name, c.parentName)
    entries.push({
      key: `channel-${c.id}`,
      who: c.createdBy!,
      text: c.workgroup ? t('admin.teams.dash.createdWorkgroup', { name, channel }) : t('admin.teams.dash.createdChannel', { name, channel }),
      at: c.createdAt,
    })
  }
  const uploads = new Map<string, { who: string; name: string; count: number; at: string }>()
  for (const f of files) {
    if (!f.createdBy || !f.createdByName) continue
    const key = `${f.createdBy}-${f.createdAt.slice(0, 10)}`
    const seen = uploads.get(key)
    if (seen) seen.count++
    else uploads.set(key, { who: f.createdBy, name: f.createdByName, count: 1, at: f.createdAt })
  }
  for (const [key, u] of uploads) {
    entries.push({ key: `files-${key}`, who: u.who, text: t('admin.teams.dash.uploaded', { name: u.name, count: u.count }), at: u.at })
  }
  entries.sort((a, b) => b.at.localeCompare(a.at))
  const shown = entries.slice(0, 5)
  if (shown.length === 0) return <p className="dash-empty">{t('admin.teams.dash.noActivity')}</p>
  return (
    <ul className="td-activity">
      {shown.map((e) => (
        <li key={e.key}>
          <Avatar name={names.get(e.who) ?? e.text} seed={e.who} size={30} src={faces.get(e.who)} />
          <span className="td-activity-text">
            <span>{e.text}</span>
            <span className="dash-sub">{formatListTime(e.at, i18n.language, t('chat.yesterday'))}</span>
          </span>
        </li>
      ))}
    </ul>
  )
}
