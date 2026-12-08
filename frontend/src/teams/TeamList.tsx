import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useNavigate } from 'react-router'
import { useMe } from '../api/account'
import { useConversations } from '../api/conversations'
import type { Team } from '../api/types'
import { RailBadge } from '../app/RailBadge'
import { useRailUnread } from '../app/useRailUnread'
import { ConvoMenu, type ConvoMenuItem } from '../chat/ConvoMenu'
import { TeamChannelsList } from '../chat/ConversationList'
import { BrowseChannelsDialog, NewChannelDialog } from '../chat/dialogs'
import { canCreateChannel, isManuallyOrdered } from '../chat/listRules'
import { useListOrder } from '../chat/pinnedOrder'
import { teamInitials } from '../lib/format'
import { ChevronDownIcon, CompassIcon, MoreIcon, PlusIcon, ShieldIcon, UndoIcon, UsersIcon } from '../ui/icons'
import { Sheet } from '../ui/Sheet'
import { initialOpen, readOpenTeams, writeOpenTeams } from './teamsOpenState'

/**
 * 我所在的团队列表：一个团队一行，点团队展开、收起它的频道，⋯ 里是成员、浏览频道、新建频道、管理团队。
 * 手机「团队」标签和电脑「团队」应用的左边栏共用这一份。
 * 手机的 ⋯ 是从底部升起的列表；电脑是贴着按钮的下拉菜单，当前打开的团队（focus）一直展开
 */
export function TeamList({ teams, variant, focus }: { teams: Team[]; variant: 'phone' | 'desktop'; focus?: string }) {
  const unread = useRailUnread(teams)
  const [saved] = useState(readOpenTeams)
  // 用户点过以后按用户的来；没点过时按默认（数据到了以后，有未读的团队会自己展开）
  const [chosen, setChosen] = useState<Set<string> | null>(null)
  const open = new Set(chosen ?? initialOpen(teams, unread.teams, saved, focus))
  if (variant === 'desktop' && focus) open.add(focus)

  const toggle = (id: string) => {
    const next = new Set(open)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    setChosen(next)
    writeOpenTeams([...next])
  }

  return (
    <>
      {teams.map((team) => (
        <TeamSection
          key={team.id}
          team={team}
          variant={variant}
          unread={unread.teams[team.id] ?? 0}
          expanded={open.has(team.id)}
          onToggle={() => toggle(team.id)}
        />
      ))}
    </>
  )
}

interface SectionProps {
  team: Team
  variant: 'phone' | 'desktop'
  unread: number
  expanded: boolean
  onToggle: () => void
}

function TeamSection({ team, variant, unread, expanded, onToggle }: SectionProps) {
  const { t } = useTranslation()
  const [actions, setActions] = useState<{ x: number; y: number } | true | null>(null)
  const [dialog, setDialog] = useState<'browse' | 'channel' | null>(null)
  const more = useRef<HTMLButtonElement>(null)
  const listId = `team-${team.id}-channels`
  const desktop = variant === 'desktop'

  const openActions = () => {
    const box = more.current?.getBoundingClientRect()
    // 电脑：菜单贴着 ⋯ 的下面，右边对齐；手机：从底部升起
    setActions(desktop && box ? { x: box.right, y: box.bottom + 4 } : true)
  }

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
          ref={more}
          type="button"
          className="icon-button team-more"
          aria-label={t('mobile.teams.actions', { name: team.name })}
          aria-haspopup={desktop ? 'menu' : undefined}
          aria-expanded={desktop ? actions !== null : undefined}
          // 菜单开着时再点 ⋯：只关菜单，不要被「点到外面」先关掉又重新打开
          onPointerDown={(e) => desktop && actions && e.stopPropagation()}
          onClick={() => (actions && desktop ? setActions(null) : openActions())}
        >
          <MoreIcon />
        </button>
      </div>
      {expanded && <TeamChannelsList team={team} id={listId} />}
      {desktop ? (
        actions && actions !== true && (
          <TeamMenu
            team={team}
            at={actions}
            onClose={(restoreFocus) => {
              setActions(null)
              if (restoreFocus) more.current?.focus()
            }}
            onPick={setDialog}
          />
        )
      ) : (
        <TeamActions
          team={team}
          open={actions !== null}
          onClose={() => setActions(null)}
          onPick={(which) => {
            setActions(null)
            setDialog(which)
          }}
        />
      )}
      <NewChannelDialog teamId={team.id} open={dialog === 'channel'} onClose={() => setDialog(null)} />
      <BrowseChannelsDialog teamId={team.id} open={dialog === 'browse'} onClose={() => setDialog(null)} />
    </section>
  )
}

/** 两种 ⋯ 菜单要的几样判断：自己给频道排过顺序时多一项「频道按名字排」，管理员多一项「管理团队」 */
function useTeamActionRules(team: Team) {
  const me = useMe().data
  const manual = isManuallyOrdered(useConversations(team.id).data ?? [])
  const channelOrder = useListOrder(team.id)
  return {
    canCreate: canCreateChannel(team, me?.role),
    manual,
    clearOrder: channelOrder.clear,
    isAdmin: me?.role === 'superadmin',
  }
}

/** 电脑上团队名右边 ⋯ 打开的下拉菜单 */
function TeamMenu({
  team,
  at,
  onClose,
  onPick,
}: {
  team: Team
  at: { x: number; y: number }
  onClose: (restoreFocus: boolean) => void
  onPick: (which: 'browse' | 'channel') => void
}) {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const rules = useTeamActionRules(team)
  const items: ConvoMenuItem[] = [
    { key: 'members', label: t('teams.nav.members'), icon: <UsersIcon />, onSelect: () => navigate(`/t/${team.id}/members`) },
    { key: 'browse', label: t('chat.browseChannels'), icon: <CompassIcon />, onSelect: () => onPick('browse') },
  ]
  if (rules.canCreate) items.push({ key: 'channel', label: t('chat.newChannel'), icon: <PlusIcon />, onSelect: () => onPick('channel') })
  if (rules.manual) items.push({ key: 'sort', label: t('mobile.teams.sortByName'), icon: <UndoIcon />, onSelect: rules.clearOrder })
  if (rules.isAdmin) {
    items.push({
      key: 'manage',
      label: t('mobile.teams.manage'),
      icon: <ShieldIcon />,
      onSelect: () => navigate(`/t/${team.id}/manage`),
    })
  }
  return <ConvoMenu x={at.x} y={at.y} alignRight label={t('mobile.teams.actions', { name: team.name })} items={items} onClose={onClose} />
}

/** 手机上团队名右边 ⋯ 打开的操作列表（从底部升起） */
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
  const rules = useTeamActionRules(team)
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
        {rules.canCreate && (
          <button type="button" className="me-row" onClick={() => onPick('channel')}>
            <PlusIcon />
            {t('chat.newChannel')}
          </button>
        )}
        {rules.manual && (
          <button
            type="button"
            className="me-row"
            onClick={() => {
              rules.clearOrder()
              onClose()
            }}
          >
            <UndoIcon />
            {t('mobile.teams.sortByName')}
          </button>
        )}
        {rules.isAdmin && (
          <Link to={`/t/${team.id}/manage`} className="me-row" onClick={onClose}>
            <ShieldIcon />
            {t('mobile.teams.manage')}
          </Link>
        )}
      </div>
    </Sheet>
  )
}
