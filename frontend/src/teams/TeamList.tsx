import {
  closestCenter,
  DndContext,
  KeyboardSensor,
  MouseSensor,
  TouchSensor,
  useSensor,
  useSensors,
  type Announcements,
  type DragEndEvent,
  type UniqueIdentifier,
} from '@dnd-kit/core'
import {
  arrayMove,
  defaultAnimateLayoutChanges,
  horizontalListSortingStrategy,
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { useQueryClient } from '@tanstack/react-query'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useNavigate } from 'react-router'
import { useMe } from '../api/account'
import { useConversations } from '../api/conversations'
import { applyTeamOrder, saveTeamOrder } from '../api/teams'
import type { Team } from '../api/types'
import { RailBadge } from '../app/RailBadge'
import { useRailUnread } from '../app/useRailUnread'
import { ConvoMenu, type ConvoMenuItem } from '../chat/ConvoMenu'
import { TeamChannelsList } from '../chat/ConversationList'
import { swallowNextClick } from '../chat/swallowClick'
import { NewChannelDialog } from '../chat/dialogs'
import { AddTeamMembersDialog } from './MembersPage'
import { canCreateChannel, isManuallyOrdered } from '../chat/listRules'
import { useListOrder } from '../chat/pinnedOrder'
import { ChannelMatches } from './ChannelMatches'
import { CreateTeamButton } from './CreateTeamButton'
import { pickTeam, readCurrentTeam, writeCurrentTeam } from './currentTeam'
import { TeamTile } from './TeamTile'
import { MoreIcon, PlusIcon, SearchIcon, ShieldIcon, UndoIcon, UserPlusIcon, UsersIcon } from '../ui/icons'
import { Sheet } from '../ui/Sheet'

/**
 * 我所在的团队（2026-12 第二版草图 E）：一排团队头像，点一个，旁边的卡片就是它（名字、人数、⋯、频道）。
 * 电脑「团队」左边栏和手机「团队」标签共用：电脑上头像竖着排在卡片左边，手机上横着排在卡片上面（能左右滑）。
 * 选了哪个团队记在这台设备上；地址里的团队（打开了它的频道、从频道返回、点了通知）优先。
 * 手机的 ⋯ 是从底部升起的列表；电脑是贴着按钮的下拉菜单
 */
export function TeamList({
  teams,
  variant,
  focus,
  canCreate,
}: {
  teams: Team[]
  variant: 'phone' | 'desktop'
  focus?: string
  canCreate?: boolean
}) {
  const unread = useRailUnread(teams)
  const [saved] = useState(readCurrentTeam)
  const [chosen, setChosen] = useState<string | null>(null)
  // 打开了别的团队的频道（比如从搜索、动态跳过去）：卡片跟着换成那个团队；之后照样能点别的头像
  const [seenFocus, setSeenFocus] = useState(focus)
  if (focus !== seenFocus) {
    setSeenFocus(focus)
    if (focus) setChosen(focus)
  }
  const currentId = pickTeam(teams, chosen ?? saved, chosen ? undefined : focus)
  // 一开始默认的那个（第一个团队）定下来：之后把别的团队拖到最前面，卡片不跟着换
  if (chosen === null && currentId) setChosen(currentId)
  const current = teams.find((team) => team.id === currentId)

  // 手机：地址（/teams?open=）一直是正在看的团队。话题的返回、手机的返回手势都按地址回来，
  // 不跟着改的话，从频道返回后再点别的团队、打开它的话题，返回会回到前一个团队
  const navigate = useNavigate()
  useEffect(() => {
    if (variant === 'phone' && currentId && currentId !== focus) void navigate(`/teams?open=${currentId}`, { replace: true })
  }, [variant, currentId, focus, navigate])

  const choose = (id: string) => {
    setChosen(id)
    writeCurrentTeam(id)
  }

  return (
    <div className={`team-split is-${variant}`}>
      <TeamPicker
        teams={teams}
        variant={variant}
        currentId={currentId}
        unread={unread.teams}
        onChoose={choose}
        canCreate={canCreate}
      />
      {current && <TeamCard key={current.id} team={current} allTeams={teams} variant={variant} />}
    </div>
  )
}

/**
 * 团队头像那一排。团队可以拖着排顺序（只影响自己）：鼠标拖头像、手指长按拖、键盘空格拿起，和频道、话题一样
 */
function TeamPicker({
  teams,
  variant,
  currentId,
  unread,
  onChoose,
  canCreate,
}: {
  teams: Team[]
  variant: 'phone' | 'desktop'
  currentId?: string
  unread: Record<string, number>
  onChoose: (id: string) => void
  canCreate?: boolean
}) {
  const { t } = useTranslation()
  const client = useQueryClient()
  const [failed, setFailed] = useState(false)
  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 5 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 300, tolerance: 5 } }),
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
      keyboardCodes: { start: ['Space'], cancel: ['Escape'], end: ['Space', 'Enter'] },
    }),
  )
  const ids = teams.map((x) => x.id)
  const nameOf = (id: UniqueIdentifier) => teams.find((x) => x.id === id)?.name ?? ''
  const announcements: Announcements = {
    onDragStart: ({ active }) => t('chat.pinDrag.pickedUp', { name: nameOf(active.id) }),
    onDragOver: ({ active, over }) =>
      over && over.id !== active.id ? t('chat.pinDrag.movedOver', { name: nameOf(active.id), over: nameOf(over.id) }) : undefined,
    onDragEnd: ({ active }) => t('chat.pinDrag.dropped', { name: nameOf(active.id) }),
    onDragCancel: ({ active }) => t('chat.pinDrag.cancelled', { name: nameOf(active.id) }),
  }
  const onDragEnd = ({ active, over, activatorEvent }: DragEndEvent) => {
    swallowNextClick(activatorEvent)
    if (!over || over.id === active.id) return
    const from = ids.indexOf(String(active.id))
    const to = ids.indexOf(String(over.id))
    if (from < 0 || to < 0) return
    const order = arrayMove(ids, from, to)
    // 先在这台设备上排好，存不了再退回去
    const before = client.getQueryData<Team[]>(['teams'])
    applyTeamOrder(client, order)
    saveTeamOrder(order).catch(() => {
      client.setQueryData(['teams'], before)
      void client.invalidateQueries({ queryKey: ['teams'], exact: true })
      setFailed(true)
      window.setTimeout(() => setFailed(false), 4000)
    })
  }

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={closestCenter}
      accessibility={{ announcements, screenReaderInstructions: { draggable: t('chat.pinDrag.instructions') } }}
      onDragEnd={onDragEnd}
    >
      <div className="team-picker" role="group" aria-label={t('teams.myTeams')}>
        <SortableContext items={ids} strategy={variant === 'desktop' ? verticalListSortingStrategy : horizontalListSortingStrategy}>
          {teams.map((team) => (
            <TeamPick
              key={team.id}
              team={team}
              variant={variant}
              current={team.id === currentId}
              unread={unread[team.id] ?? 0}
              onChoose={() => onChoose(team.id)}
            />
          ))}
        </SortableContext>
        {canCreate && <CreateTeamButton compact />}
      </div>
      {failed && (
        <p className="convo-note" role="alert">
          {t('chat.pinMoveFailed')}
        </p>
      )}
    </DndContext>
  )
}

function TeamPick({
  team,
  variant,
  current,
  unread,
  onChoose,
}: {
  team: Team
  variant: 'phone' | 'desktop'
  current: boolean
  unread: number
  onChoose: () => void
}) {
  const { t } = useTranslation()
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: team.id,
    transition: { duration: 150, easing: 'ease' },
    animateLayoutChanges: (args) => !args.wasDragging && defaultAnimateLayoutChanges(args),
  })
  // 电脑上只上下挪，手机上只左右挪
  const shift = transform ? { ...transform, ...(variant === 'desktop' ? { x: 0 } : { y: 0 }), scaleX: 1, scaleY: 1 } : null
  return (
    <button
      ref={setNodeRef}
      type="button"
      className={`team-pick${current ? ' is-current' : ''}${isDragging ? ' is-dragging' : ''}`}
      {...attributes}
      role={undefined}
      {...listeners}
      aria-pressed={current}
      title={variant === 'desktop' ? team.name : undefined}
      style={{ transform: CSS.Transform.toString(shift) ?? undefined, transition, zIndex: isDragging ? 2 : undefined }}
      onClick={onChoose}
    >
      <span className="team-pick-face">
        <TeamTile team={team} className="team-tile" />
        <RailBadge count={unread} />
      </span>
      <span className={variant === 'desktop' ? 'visually-hidden' : 'team-pick-name name-clip'}>{team.name}</span>
      {unread > 0 && <span className="visually-hidden">{t('chat.unreadSuffix')}</span>}
    </button>
  )
}

/** 选中的团队：名字、「12 人 · 4 个频道」、⋯，电脑上还有「找频道」，下面是频道 */
function TeamCard({ team, allTeams, variant }: { team: Team; allTeams: Team[]; variant: 'phone' | 'desktop' }) {
  const { t } = useTranslation()
  const [actions, setActions] = useState<{ x: number; y: number } | true | null>(null)
  const [newChannel, setNewChannel] = useState(false)
  const [addingMembers, setAddingMembers] = useState(false)
  const [query, setQuery] = useState('')
  const q = query.trim().toLowerCase()
  const more = useRef<HTMLButtonElement>(null)
  const desktop = variant === 'desktop'
  // 频道数和频道列表用的是同一份缓存
  const channelCount = (useConversations(team.id).data ?? []).filter((c) => c.type === 'channel' && !c.parentId).length

  const openActions = () => {
    const box = more.current?.getBoundingClientRect()
    // 电脑：菜单贴着 ⋯ 的下面，右边对齐；手机：从底部升起
    setActions(desktop && box ? { x: box.right, y: box.bottom + 4 } : true)
  }

  return (
    <section className="team-card" aria-label={team.name}>
      <div className="team-card-head">
        <div className="team-card-title">
          <h3 className="team-name name-clip" title={team.name}>
            {team.name}
          </h3>
          <span className="team-meta">
            {t('teams.people', { count: team.memberCount })} · {t('teams.channelCount', { count: channelCount })}
          </span>
        </div>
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
      {/* 「找频道」找的是所有团队的频道（结果后面写是哪个团队的）；手机顶部栏有全局搜索，不放 */}
      {desktop && (
        <label className="sidebar-find">
          <SearchIcon aria-hidden="true" />
          <input
            type="search"
            value={query}
            placeholder={t('teams.findChannel')}
            aria-label={t('teams.findChannel')}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => e.key === 'Escape' && setQuery('')}
          />
        </label>
      )}
      <div className="team-card-body">
        {q ? <ChannelMatches teams={allTeams} q={q} /> : <TeamChannelsList team={team} id={`team-${team.id}-channels`} />}
      </div>
      {desktop ? (
        actions &&
        actions !== true && (
          <TeamMenu
            team={team}
            at={actions}
            onClose={(restoreFocus) => {
              setActions(null)
              if (restoreFocus) more.current?.focus()
            }}
            onNewChannel={() => setNewChannel(true)}
            onAddMembers={() => setAddingMembers(true)}
          />
        )
      ) : (
        <TeamActions
          team={team}
          open={actions !== null}
          onClose={() => setActions(null)}
          onNewChannel={() => {
            setActions(null)
            setNewChannel(true)
          }}
          onAddMembers={() => {
            setActions(null)
            setAddingMembers(true)
          }}
        />
      )}
      <NewChannelDialog teamId={team.id} open={newChannel} onClose={() => setNewChannel(false)} />
      {/* 管理员在团队 ⋯ 里直接加人：只有管理员能管团队成员（ADR-0019），菜单里也只给管理员。打开时才挂上，不然一加载就去拉成员名单 */}
      {addingMembers && (
        <AddTeamMembersDialog teamId={team.id} teamName={team.name} open onClose={() => setAddingMembers(false)} />
      )}
    </section>
  )
}

/**
 * 两种 ⋯ 菜单要的几样判断：自己给频道排过顺序时多一项「频道按名字排」。
 * 第一项：管理员是「管理团队」（成员表、改名、删团队都在那里），别人是「成员」（只能看）。
 * 两项去的地方对管理员来说一样，所以只放一项
 */
function useTeamActionRules(team: Team) {
  const me = useMe().data
  // 话题有自己的顺序，只看频道本身排过没有
  const manual = isManuallyOrdered((useConversations(team.id).data ?? []).filter((c) => !c.parentId))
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
  onNewChannel,
  onAddMembers,
}: {
  team: Team
  at: { x: number; y: number }
  onClose: (restoreFocus: boolean) => void
  onNewChannel: () => void
  onAddMembers: () => void
}) {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const rules = useTeamActionRules(team)
  const items: ConvoMenuItem[] = [
    rules.isAdmin
      ? { key: 'manage', label: t('mobile.teams.manage'), icon: <ShieldIcon />, onSelect: () => navigate(`/t/${team.id}/manage`) }
      : { key: 'members', label: t('teams.nav.members'), icon: <UsersIcon />, onSelect: () => navigate(`/t/${team.id}/members`) },
  ]
  if (rules.isAdmin) items.push({ key: 'add', label: t('teams.members.add'), icon: <UserPlusIcon />, onSelect: onAddMembers })
  if (rules.canCreate) items.push({ key: 'channel', label: t('chat.newChannel'), icon: <PlusIcon />, onSelect: onNewChannel })
  if (rules.manual) items.push({ key: 'sort', label: t('mobile.teams.sortByName'), icon: <UndoIcon />, onSelect: rules.clearOrder })
  return <ConvoMenu x={at.x} y={at.y} alignRight label={t('mobile.teams.actions', { name: team.name })} items={items} onClose={onClose} />
}

/** 手机上团队名右边 ⋯ 打开的操作列表（从底部升起） */
function TeamActions({
  team,
  open,
  onClose,
  onNewChannel,
  onAddMembers,
}: {
  team: Team
  open: boolean
  onClose: () => void
  onNewChannel: () => void
  onAddMembers: () => void
}) {
  const { t } = useTranslation()
  const rules = useTeamActionRules(team)
  const label = t('mobile.teams.actions', { name: team.name })
  return (
    <Sheet open={open} onClose={onClose} side="bottom" label={label}>
      <p className="sheet-title name-clip">{team.name}</p>
      <div className="me-list">
        {rules.isAdmin ? (
          <Link to={`/t/${team.id}/manage`} className="me-row" onClick={onClose}>
            <ShieldIcon />
            {t('mobile.teams.manage')}
          </Link>
        ) : (
          <Link to={`/t/${team.id}/members`} className="me-row" onClick={onClose}>
            <UsersIcon />
            {t('teams.nav.members')}
          </Link>
        )}
        {rules.isAdmin && (
          <button type="button" className="me-row" onClick={onAddMembers}>
            <UserPlusIcon />
            {t('teams.members.add')}
          </button>
        )}
        {rules.canCreate && (
          <button type="button" className="me-row" onClick={onNewChannel}>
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
      </div>
    </Sheet>
  )
}
