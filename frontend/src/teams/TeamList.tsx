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
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { useQueryClient } from '@tanstack/react-query'
import { useRef, useState } from 'react'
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
import { TeamTile } from './TeamTile'
import { ChevronDownIcon, MoreIcon, PlusIcon, ShieldIcon, UndoIcon, UserPlusIcon, UsersIcon } from '../ui/icons'
import { Sheet } from '../ui/Sheet'
import { initialOpen, readOpenTeams, writeOpenTeams } from './teamsOpenState'

/**
 * 我所在的团队列表：一个团队一行，点团队展开、收起它的频道，⋯ 里是成员、新建频道、管理团队。
 * 手机「团队」标签和电脑「团队」应用的左边栏共用这一份。
 * 手机的 ⋯ 是从底部升起的列表；电脑是贴着按钮的下拉菜单；当前打开的团队（focus）默认展开，也能收起
 */
export function TeamList({ teams, variant, focus }: { teams: Team[]; variant: 'phone' | 'desktop'; focus?: string }) {
  const { t } = useTranslation()
  const unread = useRailUnread(teams)
  const [saved] = useState(readOpenTeams)
  // 用户点过以后按用户的来；没点过时按默认（数据到了以后，有未读的团队会自己展开）
  const [chosen, setChosen] = useState<Set<string> | null>(null)
  // 电脑上打开了别的团队的频道（比如从搜索、动态跳过去）：那个团队展开一次；之后照样能点 ▾ 收起来
  const [seenFocus, setSeenFocus] = useState(focus)
  if (focus !== seenFocus) {
    setSeenFocus(focus)
    if (variant === 'desktop' && focus && chosen && !chosen.has(focus)) setChosen(new Set([...chosen, focus]))
  }
  const open = new Set(chosen ?? initialOpen(teams, unread.teams, saved, focus))

  const toggle = (id: string) => {
    const next = new Set(open)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    setChosen(next)
    writeOpenTeams([...next])
  }

  // 团队可以拖着排顺序（只影响自己）：鼠标拖团队那一行、手指长按拖、键盘空格拿起，和频道、话题一样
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
      <SortableContext items={ids} strategy={verticalListSortingStrategy}>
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
      </SortableContext>
      {failed && (
        <p className="convo-note" role="alert">
          {t('chat.pinMoveFailed')}
        </p>
      )}
    </DndContext>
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
  const [newChannel, setNewChannel] = useState(false)
  const [addingMembers, setAddingMembers] = useState(false)
  const more = useRef<HTMLButtonElement>(null)
  const listId = `team-${team.id}-channels`
  const desktop = variant === 'desktop'
  // 手机上团队名下面一行「12 人 · 4 个频道」（2026-12 改版草图）；频道列表和展开时用的是同一份缓存
  const channelCount = (useConversations(team.id).data ?? []).filter((c) => !c.parentId).length
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({
    id: team.id,
    transition: { duration: 150, easing: 'ease' },
    animateLayoutChanges: (args) => !args.wasDragging && defaultAnimateLayoutChanges(args),
  })
  // 只上下挪
  const shift = transform ? { ...transform, x: 0, scaleY: 1 } : null

  const openActions = () => {
    const box = more.current?.getBoundingClientRect()
    // 电脑：菜单贴着 ⋯ 的下面，右边对齐；手机：从底部升起
    setActions(desktop && box ? { x: box.right, y: box.bottom + 4 } : true)
  }

  return (
    <section
      ref={setNodeRef}
      className={`team-block${isDragging ? ' is-dragging' : ''}`}
      aria-label={team.name}
      style={{ transform: CSS.Transform.toString(shift) ?? undefined, transition, zIndex: isDragging ? 2 : undefined }}
    >
      <div className="team-row">
        <button
          ref={setActivatorNodeRef}
          type="button"
          className="team-toggle"
          {...attributes}
          role={undefined}
          {...listeners}
          aria-expanded={expanded}
          aria-controls={listId}
          onClick={onToggle}
        >
          <TeamTile team={team} className="team-tile" />
          {desktop ? (
            <span className="team-name name-clip" title={team.name}>
              {team.name}
            </span>
          ) : (
            <span className="team-name-lines">
              <span className="team-name name-clip" title={team.name}>
                {team.name}
              </span>
              <span className="team-meta">
                {t('teams.people', { count: team.memberCount })} · {t('teams.channelCount', { count: channelCount })}
              </span>
            </span>
          )}
          {unread > 0 && <span className="visually-hidden">{t('chat.unreadSuffix')}</span>}
          {/* 电脑上团队名后面写人数（草图）；收起时有未读才显示未读数 */}
          {desktop && <span className="team-count">{t('teams.people', { count: team.memberCount })}</span>}
          {(!desktop || !expanded) && <RailBadge count={unread} />}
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
      {/* 管理员在团队 ⋯ 里直接加人：只有管理员能管团队成员（ADR-0019），菜单里也只给管理员。打开时才挂上，不然每个团队一加载就去拉成员名单 */}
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
