import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, Navigate, useSearchParams } from 'react-router'
import { useMe } from '../api/account'
import { useConversations } from '../api/conversations'
import { useTeams } from '../api/teams'
import type { Team } from '../api/types'
import { RailBadge } from '../app/RailBadge'
import { useMobileShell } from '../app/mobile/useMobileShell'
import { useRailUnread } from '../app/useRailUnread'
import { ConversationItem } from '../chat/ConversationList'
import { BrowseChannelsDialog, NewChannelDialog } from '../chat/dialogs'
import { canCreateChannel, isManuallyOrdered, sortChannels } from '../chat/listRules'
import { byPinPosition } from '../chat/pinnedOrder'
import { teamInitials } from '../lib/format'
import { ChevronDownIcon, CompassIcon, MoreIcon, PlusIcon, ShieldIcon, UsersIcon } from '../ui/icons'
import { Sheet } from '../ui/Sheet'
import { initialOpen, readOpenTeams, writeOpenTeams } from './teamsOpenState'

/**
 * 手机「团队」标签（/teams，照 Teams）：我所在的团队都在这一页，点团队展开、收起它的频道，⋯ 里是成员、浏览频道、新建频道、管理团队。
 * 电脑上团队在左边竖栏里，这个地址直接回「聊天」
 */
export function TeamsPage() {
  const { t } = useTranslation()
  const mobile = useMobileShell()
  const teams = useTeams()
  const list = teams.data ?? []
  const unread = useRailUnread(list)
  const [params] = useSearchParams()
  const focus = params.get('open') ?? undefined
  const [saved] = useState(readOpenTeams)
  // 用户点过以后按用户的来；没点过时按默认（数据到了以后，有未读的团队会自己展开）
  const [chosen, setChosen] = useState<Set<string> | null>(null)
  const open = chosen ?? initialOpen(list, unread.teams, saved, focus)

  if (!mobile) return <Navigate to="/chat" replace />
  if (teams.isSuccess && list.length === 0) {
    return <p className="page-lead teams-none">{t('mobile.teams.none')}</p>
  }

  const toggle = (id: string) => {
    const next = new Set(open)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    setChosen(next)
    writeOpenTeams([...next])
  }

  return (
    <div className="teams-page">
      {list.map((team) => (
        <TeamSection
          key={team.id}
          team={team}
          unread={unread.teams[team.id] ?? 0}
          expanded={open.has(team.id)}
          onToggle={() => toggle(team.id)}
        />
      ))}
    </div>
  )
}

function TeamSection({ team, unread, expanded, onToggle }: { team: Team; unread: number; expanded: boolean; onToggle: () => void }) {
  const { t } = useTranslation()
  const [actions, setActions] = useState(false)
  const [dialog, setDialog] = useState<'browse' | 'channel' | null>(null)
  const listId = `team-${team.id}-channels`

  return (
    <section className="team-block" aria-label={team.name}>
      <div className="team-row">
        <button type="button" className="team-toggle" aria-expanded={expanded} aria-controls={listId} onClick={onToggle}>
          <span className="team-tile" aria-hidden="true">
            {teamInitials(team.name)}
          </span>
          <span className="team-name name-clip" title={team.name}>
            {team.name}
          </span>
          {unread > 0 && <span className="visually-hidden">{t('chat.unreadSuffix')}</span>}
          <RailBadge count={unread} />
          <ChevronDownIcon className={`team-caret${expanded ? ' is-open' : ''}`} aria-hidden="true" />
        </button>
        <button
          type="button"
          className="icon-button team-more"
          aria-label={t('mobile.teams.actions', { name: team.name })}
          onClick={() => setActions(true)}
        >
          <MoreIcon />
        </button>
      </div>
      {expanded && <TeamChannels team={team} id={listId} />}
      <TeamActions
        team={team}
        open={actions}
        onClose={() => setActions(false)}
        onPick={(which) => {
          setActions(false)
          setDialog(which)
        }}
      />
      <NewChannelDialog teamId={team.id} open={dialog === 'channel'} onClose={() => setDialog(null)} />
      <BrowseChannelsDialog teamId={team.id} open={dialog === 'browse'} onClose={() => setDialog(null)} />
    </section>
  )
}

/** 一个团队的频道：置顶的在最前面（带图钉），然后照自己排的顺序（没排过默认频道在前，其余按名字）。这里不能拖，要排在电脑上排 */
function TeamChannels({ team, id }: { team: Team; id: string }) {
  const conversations = useConversations(team.id)
  const all = (conversations.data ?? []).filter((c) => c.type === 'channel')
  const pinned = all.filter((c) => c.pinned).sort(byPinPosition)
  const rest = sortChannels(
    all.filter((c) => !c.pinned),
    isManuallyOrdered(all),
  )
  return (
    <ul className="convo-list team-channels" id={id}>
      {pinned.map((c) => (
        <ConversationItem key={c.id} conversation={c} pinMark />
      ))}
      {rest.map((c) => (
        <ConversationItem key={c.id} conversation={c} />
      ))}
    </ul>
  )
}

/** 团队名右边 ⋯ 打开的操作列表（从底部升起） */
function TeamActions({
  team,
  open,
  onClose,
  onPick,
}: {
  team: Team
  open: boolean
  onClose: () => void
  onPick: (which: 'browse' | 'channel') => void
}) {
  const { t } = useTranslation()
  const me = useMe().data
  const label = t('mobile.teams.actions', { name: team.name })
  return (
    <Sheet open={open} onClose={onClose} side="bottom" label={label}>
      <p className="sheet-title name-clip">{team.name}</p>
      <div className="me-list">
        <Link to={`/t/${team.id}/members`} className="me-row" onClick={onClose}>
          <UsersIcon />
          {t('teams.nav.members')}
        </Link>
        <button type="button" className="me-row" onClick={() => onPick('browse')}>
          <CompassIcon />
          {t('chat.browseChannels')}
        </button>
        {canCreateChannel(team, me?.role) && (
          <button type="button" className="me-row" onClick={() => onPick('channel')}>
            <PlusIcon />
            {t('chat.newChannel')}
          </button>
        )}
        {me?.role === 'superadmin' && (
          <Link to="/admin?tab=teams" className="me-row" onClick={onClose}>
            <ShieldIcon />
            {t('mobile.teams.manage')}
          </Link>
        )}
      </div>
    </Sheet>
  )
}
