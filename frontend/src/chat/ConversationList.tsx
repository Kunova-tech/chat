import {
  closestCenter,
  DndContext,
  KeyboardSensor,
  MouseSensor,
  TouchSensor,
  useDroppable,
  useSensor,
  useSensors,
  type Announcements,
  type Active,
  type CollisionDetection,
  type DragEndEvent,
  type DragStartEvent,
  type DraggableAttributes,
  type DraggableSyntheticListeners,
  type Over,
  type UniqueIdentifier,
} from '@dnd-kit/core'
import {
  arrayMove,
  defaultAnimateLayoutChanges,
  rectSortingStrategy,
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { createContext, memo, startTransition, useContext, useEffect, useId, useLayoutEffect, useRef, useState, useSyncExternalStore, type MouseEvent, type ReactNode, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'
import { NavLink, useMatch, useNavigate } from 'react-router'
import { useTopicBackState } from './topicBack'
import { useMe } from '../api/account'
import { useChats, useOpenSelf } from '../api/chats'
import { useQueryClient } from '@tanstack/react-query'
import { applyTopicOrder, conversationPath, listKeyOf, pinConversation, saveTopicOrder, upsertConversation, useConversations, usePresenceOf } from '../api/conversations'
import type { Conversation, Team } from '../api/types'
import { useMobileShell } from '../app/mobile/useMobileShell'
import { formatListTime } from '../lib/format'
import { Button } from '../ui/Button'
import { ConversationAvatar, NotesAvatar } from './ConversationAvatar'
import { BellOffIcon, ChatIcon, ChevronDownIcon, GripIcon, LockIcon, MoreIcon, PhoneIcon, PinIcon, PlusIcon, SearchIcon, SquarePenIcon, TrashIcon, UserPlusIcon, UsersIcon } from '../ui/icons'
import { useCachedActiveCall } from '../api/calls'
import { haptic } from '../native/haptic'
import { swallowNextClick } from './swallowClick'
import { NewChannelDialog, PeopleDialog } from './dialogs'
import { conversationTitle, othersIn, usePeopleMap } from './names'
import { presenceDotClass, presenceLabel } from './presence'
import {
  canCreateChannel,
  canManageChannel,
  canManageTopic,
  canOpenSubtopic,
  canOpenTopic,
  canOpenWorkgroup,
  CHAT_FILTERS,
  isManuallyOrdered,
  sortChannels,
  sortRecent,
  allUnder,
  outsideChannels,
  topicsOf,
  type ChatFilter,
} from './listRules'
import { topicWords, useCollapsedTopics, useTopicActions } from './topicHooks'
import { ChannelIcon } from './ChannelIcon'
import { TopicDialog } from './topics'
import { NewChatDialog } from './NewChatDialog'
import { ClearHistoryDialog } from './ClearHistoryDialog'
import { ConvoMenu, type ConvoMenuItem } from './ConvoMenu'
import { ConvoPreview } from './ConvoPreview'
import { landingOn } from './dropPlacement'
import { longPressPoint } from './longPress'
import { useIsPhoneDragged, usePhoneDrag, usePhoneDragState, withSlot, type DragList, type DragSpot, type PhoneDragStore } from './phoneDrag'
import { byPinPosition, rightAway, useListOrder, useMovePinned, useUnpin } from './pinnedOrder'

/** 页面别处（比如「聊天」首页的空白提示）要打开「新聊天」时发这个事件，侧栏的聊天列表接住 */
export const NEW_CHAT_EVENT = 'chat:new-chat'

/** 团队侧栏里的频道列表（团队只放频道）。手机上作为团队首页单独显示 */
export function ConversationList({ team }: { team: Team }) {
  const { t } = useTranslation()
  const me = useMe().data
  const conversations = useConversations(team.id)
  const [newChannel, setNewChannel] = useState(false)
  const everything = conversations.data ?? []
  // 话题挂在所属频道下面；自己置顶了的话题也放进最上面的「置顶」
  const all = everything.filter((c) => !c.parentId || c.pinned)
  const topics = useTopicsState(team, everything)
  // 置顶的单独放最上面，下面的分组里就不再出现
  const pinned = all.filter((c) => c.pinned).sort(byPinPosition)
  // 手动排过（每个人自己的顺序）就按排的，没排过默认频道在前、其余按名字
  const manual = isManuallyOrdered(all)
  const channels = sortChannels(
    all.filter((c) => !c.pinned && c.type === 'channel'),
    manual,
  )
  const channelOrder = useListOrder(team.id)

  return (
    <div className="convo-list">
      <TopicsContext.Provider value={topics}>
      <PinnedDnd teamId={team.id} all={all} pinned={pinned} rest={channels} restOrderable manual={manual} restSort={byChannelDefault}>
        <PinnedSection list={pinned} />
        <DropZone id={RECENT_ZONE} labelledBy="channels-heading">
          <div className="convo-section-head" data-drag-flip="">
            <h2 id="channels-heading">{t('chat.channels')}</h2>
            <span className="convo-section-actions">
              {manual && (
                <button type="button" className="convo-sort-reset" onClick={channelOrder.clear}>
                  {t('chat.sortByName')}
                </button>
              )}
              {canCreateChannel(team, me?.role) && (
                <button
                  type="button"
                  className="icon-button icon-button-small"
                  title={t('chat.newChannel')}
                  aria-label={t('chat.newChannel')}
                  onClick={() => setNewChannel(true)}
                >
                  <PlusIcon />
                </button>
              )}
            </span>
          </div>
          <SortableContext items={channels.map((c) => c.id)} strategy={verticalListSortingStrategy}>
            <RestList list={channels} />
          </SortableContext>
        </DropZone>
      </PinnedDnd>
      <OutsideChannels />
      </TopicsContext.Provider>

      <NewChannelDialog teamId={team.id} open={newChannel} onClose={() => setNewChannel(false)} />
    </div>
  )
}

/**
 * 手机「团队」页里展开的一个团队的频道：置顶的在前（名字后面带图钉），然后照自己排的顺序。
 * 和「聊天」页一样长按拖着排、拖进拖出置顶，长按不动弹出菜单。置顶是空的时候没有「放到这里置顶」的框
 * （这里没有分组标题，框会盖住第一个频道），要置顶用菜单
 */
export function TeamChannelsList({ team, id }: { team: Team; id: string }) {
  const { t } = useTranslation()
  const conversations = useConversations(team.id)
  const everything = conversations.data ?? []
  // 话题不单独排，挂在所属频道下面；自己置顶了的话题和置顶的频道排在一起
  const all = everything.filter((c) => c.type === 'channel' && (!c.parentId || c.pinned))
  const topics = useTopicsState(team, everything)
  const pinned = all.filter((c) => c.pinned).sort(byPinPosition)
  const manual = isManuallyOrdered(all)
  const rest = sortChannels(
    all.filter((c) => !c.pinned),
    manual,
  )
  return (
    <div className="convo-list team-channels" id={id}>
      <TopicsContext.Provider value={topics}>
      <PinnedDnd teamId={team.id} all={all} pinned={pinned} rest={rest} restOrderable manual={manual} restSort={byChannelDefault}>
        {pinned.length > 0 && (
          <PhonePinnedRows list={pinned} label={t('chat.pinned')} />
        )}
        <DropZone id={RECENT_ZONE} label={t('chat.channels')}>
          <SortableContext items={rest.map((c) => c.id)} strategy={verticalListSortingStrategy}>
            <RestList list={rest} />
          </SortableContext>
        </DropZone>
      </PinnedDnd>
      <OutsideChannels />
      </TopicsContext.Provider>
    </div>
  )
}

/** 频道、话题右边只有一个标记：有人 @ 我是红色「@2」（几条 @ 我的），只是有新消息是紫色的未读数。鼠标移上去时它不动，⋯ 出来在它左边（宽的多让一点） */
function ChannelBadge({ conversation: c }: { conversation: Conversation }) {
  const { t } = useTranslation()
  const short = (n: number) => (n > 99 ? '99+' : n)
  if (c.mentionCount > 0) {
    return (
      <span className={`convo-badge is-mention${c.mentionCount > 9 ? ' is-wide' : ''}`} title={t('chat.needsYou')}>
        <span aria-hidden="true">@{short(c.mentionCount)}</span>
        <span className="visually-hidden">{t('chat.needsYouCount', { count: c.mentionCount })}</span>
      </span>
    )
  }
  if (c.unreadCount === 0) return null
  return (
    <span className={`convo-badge${c.unreadCount > 99 ? ' is-wide' : ''}`}>
      {short(c.unreadCount)}
      <span className="visually-hidden">{t('chat.unreadSuffix')}</span>
    </span>
  )
}

/** 团队频道列表里话题要用的东西：每个频道下面的话题、哪些频道收起了话题、能不能开和管 */
interface TopicsState {
  team: Team
  all: Conversation[]
  isCollapsed: (channelId: string) => boolean
  toggle: (channelId: string) => void
}

const TopicsContext = createContext<TopicsState | null>(null)

function useTopicsState(team: Team, all: Conversation[]): TopicsState {
  const { isCollapsed, toggle } = useCollapsedTopics()
  return { team, all, isCollapsed, toggle }
}

/**
 * 频道下面的分支：每个话题一行，和别的频道靠左对齐（图标、名字、未读），频道自己画成上面的小标题，最下面「＋ 新话题」（能开的话）。
 * 话题那一行电脑上鼠标移上去右边出现 ⋯（能管的人：编辑、关闭、删除）
 */
/**
 * 频道下面的话题：可以拖着排顺序（只影响自己，只在这个频道里面挪），和频道一样鼠标拖、手指长按拖、键盘空格拿起。
 * 自己有一份拖动区域，和频道、置顶的拖动分开：话题拖不出自己的频道。
 * 下面不放「新话题」一行（占地方）：开话题用频道的 ⋯、顶部的「话题」按钮。
 * 话题、工作组下面的子话题（ADR-0037）也用它：channel 是上一级，root 是最上面的频道，缩进一格。
 * 手指长按没动就松开：打开那一行的菜单（和频道、聊天一样）
 */
function TopicBranch({ channel, topics, root }: { channel: Conversation; topics: Conversation[]; root?: Conversation }) {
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
  const maxMove = useRef({ x: 0, y: 0 })
  const [menuRequest, setMenuRequest] = useState<DndState['menuRequest']>(null)
  const ids = topics.map((x) => x.id)
  const nameOf = (id: UniqueIdentifier) => topics.find((x) => x.id === id)?.name ?? ''
  const announcements: Announcements = {
    onDragStart: ({ active }) => t('chat.pinDrag.pickedUp', { name: nameOf(active.id) }),
    onDragOver: ({ active, over }) =>
      over && over.id !== active.id ? t('chat.pinDrag.movedOver', { name: nameOf(active.id), over: nameOf(over.id) }) : undefined,
    onDragEnd: ({ active }) => t('chat.pinDrag.dropped', { name: nameOf(active.id) }),
    onDragCancel: ({ active }) => t('chat.pinDrag.cancelled', { name: nameOf(active.id) }),
  }
  const onDragEnd = ({ active, over, activatorEvent }: DragEndEvent) => {
    swallowNextClick(activatorEvent)
    const point = longPressPoint(activatorEvent, maxMove.current)
    if (point) return setMenuRequest({ id: String(active.id), ...point })
    if (!over || over.id === active.id) return
    const from = ids.indexOf(String(active.id))
    const to = ids.indexOf(String(over.id))
    if (from < 0 || to < 0) return
    const order = arrayMove(ids, from, to)
    // 先在这台设备上排好，存不了再退回去
    const key = listKeyOf(channel.teamId)
    const before = client.getQueryData<Conversation[]>(key)
    // 和松手在同一帧画出新顺序，不先弹回原位
    rightAway(() => applyTopicOrder(client, channel.id, order))
    saveTopicOrder(channel.id, order).catch(() => {
      client.setQueryData(key, before)
      void client.invalidateQueries({ queryKey: key })
      setFailed(true)
      window.setTimeout(() => setFailed(false), 4000)
    })
  }
  return (
    <ul
      className={`topic-branch${root ? ' is-sub' : ''}`}
      aria-label={t(root ? 'subtopics.listLabel' : 'topics.listLabel', { channel: channel.name ?? '' })}
    >
      <DndContext
        sensors={sensors}
        collisionDetection={closestCenter}
        accessibility={{ announcements, screenReaderInstructions: { draggable: t('chat.pinDrag.instructions') } }}
        onDragStart={({ activatorEvent }) => {
          maxMove.current = { x: 0, y: 0 }
          if (typeof TouchEvent !== 'undefined' && activatorEvent instanceof TouchEvent) haptic('press')
        }}
        onDragMove={({ delta }) => {
          maxMove.current = { x: Math.max(maxMove.current.x, Math.abs(delta.x)), y: Math.max(maxMove.current.y, Math.abs(delta.y)) }
        }}
        onDragEnd={onDragEnd}
      >
        <SortableContext items={ids} strategy={verticalListSortingStrategy}>
          {topics.map((topic) => (
            <TopicRow
              key={topic.id}
              topic={topic}
              channel={channel}
              root={root}
              menuRequest={menuRequest?.id === topic.id ? menuRequest : null}
            />
          ))}
        </SortableContext>
      </DndContext>
      {failed && (
        <li className="convo-note" role="alert">
          {t('chat.pinMoveFailed')}
        </li>
      )}
    </ul>
  )
}

function TopicRow({ topic, channel, root, menuRequest: request }: {
  topic: Conversation
  /** 上一级：话题、工作组的是频道，子话题的是话题或工作组 */
  channel: Conversation
  /** 子话题最上面的频道；别的没有 */
  root?: Conversation
  /** 手指长按没动就松开：请这一行把菜单打开（每次是新对象） */
  menuRequest: DndState['menuRequest']
}) {
  const { t } = useTranslation()
  const me = useMe().data
  const state = useContext(TopicsContext)
  const mobile = useMobileShell()
  const more = useRef<HTMLButtonElement>(null)
  const backState = useTopicBackState()
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null)
  const [seen, setSeen] = useState(request)
  if (request !== seen) {
    setSeen(request)
    if (request) setMenu({ x: request.x, y: request.y })
  }
  const manage = canManageTopic(topic, channel, state?.team, me ?? undefined, root)
  const subs = state && !root ? topicsOf(state.all, topic.id) : []
  const canOpen = canOpenSubtopic(topic, channel, state?.team, me ?? undefined)
  const [newTopic, setNewTopic] = useState<boolean | null>(null)
  const collapsed = subs.length > 0 && !!state?.isCollapsed(topic.id)
  // 收起时子话题的未读、@ 加到这一行上，不会漏看
  const shown = collapsed
    ? {
        ...topic,
        unreadCount: topic.unreadCount + subs.reduce((n, x) => n + x.unreadCount, 0),
        mentionCount: topic.mentionCount + subs.reduce((n, x) => n + x.mentionCount, 0),
      }
    : topic
  const client = useQueryClient()
  const topicActions = useTopicActions(topic, channel, manage)
  const dialogs = topicActions.dialogs
  // 谁都能把话题置顶（只对自己）：置顶了就出现在团队栏最上面的「置顶」里
  const items: ConvoMenuItem[] = [
    {
      key: 'pin',
      label: topic.pinned ? t('chat.unpin') : t('chat.menuPin'),
      icon: <PinIcon />,
      onSelect: () =>
        void pinConversation(topic.id, !topic.pinned)
          .then((updated) => upsertConversation(client, updated))
          .catch(() => undefined),
    },
    ...(canOpen ? [{ key: 'new-subtopic', label: t('subtopics.new'), icon: <PlusIcon />, onSelect: () => setNewTopic(true) }] : []),
    ...topicActions.items,
  ]
  // 名字变亮只看自己有没有新消息；收起时下面的只加在数字里
  const unread = topic.unreadCount > 0
  const muted = topic.notifyLevel === 'none'
  const showMore = !mobile && items.length > 0
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({
    id: topic.id,
    transition: { duration: 150, easing: 'ease' },
    animateLayoutChanges: (args) => !args.wasDragging && defaultAnimateLayoutChanges(args),
  })
  // 只上下挪（话题拖不出自己的频道）
  const shift = transform ? { ...transform, x: 0 } : null
  return (
    <li
      ref={setNodeRef}
      // 只取位移：dnd-kit 会把拖着的这一行拉成让位那一格的高度（带子话题的工作组是一大块），字就变形了
      style={{ transform: CSS.Translate.toString(shift), transition }}
      className={
        `${showMore ? 'has-more' : ''}${isDragging ? ' is-dragging' : ''}${subs.length > 0 ? ' has-subs' : ''}` ||
        undefined
      }
    >
      <NavLink
        ref={setActivatorNodeRef}
        to={conversationPath(topic)}
        state={backState}
        draggable={false}
        {...attributes}
        role={undefined}
        {...listeners}
        className={`topic-item${unread ? ' is-unread' : ''}${topic.mentionCount > 0 ? ' needs-you' : ''}${topic.closed ? ' is-closed' : ''}`}
        onContextMenu={(e) => {
          if (items.length === 0) return
          e.preventDefault()
          // 手指长按已经拿起来了：等松手再决定是排顺序还是开菜单
          if (isDragging) return
          setMenu({ x: e.clientX, y: e.clientY })
        }}
      >
        {/* 子话题没选图标就不画气泡，名字对着上一级的名字 */}
        {(!root || topic.topicIcon || topic.iconUrl) && (
          <span className="topic-icon" aria-hidden="true">
            <ChannelIcon conversation={topic} />
          </span>
        )}
        <span className="topic-name name-clip" title={topic.name ?? ''}>
          {topic.name}
          <span className="visually-hidden">{t(`${topicWords(topic)}.inChannel`, { channel: channel.name ?? '' })}</span>
        </span>
        {topic.closed && (
          <span className="topic-closed" title={t('topics.closed')}>
            <LockIcon width={12} height={12} />
            <span className="visually-hidden">{t('topics.closed')}</span>
          </span>
        )}
        {muted && (
          <span className="convo-muted" title={t('chat.muted')}>
            <BellOffIcon width={13} height={13} />
            <span className="visually-hidden">{t('chat.muted')}</span>
          </span>
        )}
        <ChannelBadge conversation={shown} />
      </NavLink>
      {subs.length > 0 && (
        <button
          type="button"
          className={`topic-toggle${collapsed ? '' : ' is-open'}`}
          aria-expanded={!collapsed}
          aria-label={t(collapsed ? 'subtopics.expand' : 'subtopics.collapse', { channel: topic.name ?? '' })}
          title={t(collapsed ? 'subtopics.expand' : 'subtopics.collapse', { channel: topic.name ?? '' })}
          onClick={() => state?.toggle(topic.id)}
        >
          <ChevronDownIcon />
        </button>
      )}
      {showMore && (
        <button
          ref={more}
          type="button"
          className="convo-more"
          title={t('topics.actions')}
          aria-label={t(`${topicWords(topic)}.actionsFor`, { name: topic.name ?? '' })}
          aria-haspopup="menu"
          aria-expanded={menu !== null}
          onPointerDown={(e) => menu && e.stopPropagation()}
          onClick={() => {
            if (menu) return setMenu(null)
            const box = more.current?.getBoundingClientRect()
            if (box) setMenu({ x: box.right, y: box.bottom + 4 })
          }}
        >
          <MoreIcon width={16} height={16} />
        </button>
      )}
      {menu && (
        <ConvoMenu
          x={menu.x}
          y={menu.y}
          alignRight
          label={t('topics.actions')}
          items={items}
          onClose={(restoreFocus) => {
            setMenu(null)
            if (restoreFocus) more.current?.focus()
          }}
        />
      )}
      {subs.length > 0 && !collapsed && <TopicBranch channel={topic} topics={subs} root={channel} />}
      {canOpen && newTopic !== null && <TopicDialog channel={topic} open={newTopic} onClose={() => setNewTopic(false)} />}
      {dialogs}
    </li>
  )
}

/**
 * 我不在、只被拉进了里面工作组的频道：一行灰色的标题（点不开，不能拖），下面挂着我的工作组，排在自己的频道后面。
 * 箭头、收起时的未读和别的频道一样
 */
function OutsideChannels() {
  const { t } = useTranslation()
  const state = useContext(TopicsContext)
  const list = state ? outsideChannels(state.all) : []
  if (!state || list.length === 0) return null
  return (
    <ul className="outside-channels" aria-label={t('workgroups.outsideList')}>
      {list.map((c) => {
        const collapsed = state.isCollapsed(c.id)
        const under = collapsed ? allUnder(state.all, c.id) : []
        const label = t(collapsed ? 'topics.expand' : 'topics.collapse', { channel: c.name ?? '' })
        return (
          <li key={c.id} className="is-heading has-topics">
            <button
              type="button"
              className={`topic-toggle${collapsed ? '' : ' is-open'}`}
              aria-expanded={!collapsed}
              aria-label={label}
              title={label}
              onClick={() => state.toggle(c.id)}
            >
              <ChevronDownIcon />
            </button>
            <div className="convo-item is-outside" title={t('workgroups.outsideHint', { channel: c.name ?? '' })}>
              <span className="convo-icon" aria-hidden="true">
                <ChannelIcon conversation={c} />
              </span>
              <span className="convo-name name-clip">{c.name}</span>
              <ChannelBadge
                conversation={{
                  ...c,
                  unreadCount: under.reduce((n, x) => n + x.unreadCount, 0),
                  mentionCount: under.reduce((n, x) => n + x.mentionCount, 0),
                }}
              />
            </div>
            {!collapsed && <TopicBranch channel={c} topics={topicsOf(state.all, c.id)} />}
          </li>
        )
      })}
    </ul>
  )
}

/**
 * 「聊天」侧栏：我所有的私聊和小群，最近有消息的在上面。电脑上「新聊天」在最左边一栏顶上（Rail）。手机上作为聊天首页单独显示。
 * listenForNew：接住页面别处发来的「打开新聊天」（只让侧栏那一份接，免得手机上开两个框）
 */
export function ChatList({ listenForNew = false, mobile = false }: { listenForNew?: boolean; mobile?: boolean }) {
  const { t } = useTranslation()
  const chats = useChats()
  const [open, setOpen] = useState(false)
  const [filter, setFilter] = useState<ChatFilter>('all')
  // 电脑左栏顶上的搜索框：按名字筛（聊天名、群里的人名），只在本地筛，不去服务器
  const [query, setQuery] = useState('')
  const q = query.trim().toLowerCase()
  const me = useMe().data
  const people = usePeopleMap(null)
  const matches = (c: Conversation) =>
    !q ||
    (!!me && conversationTitle(c, people, me.id, t).toLowerCase().includes(q)) ||
    c.memberIds.some((id) => id !== me?.id && (people.get(id)?.displayName.toLowerCase().includes(q) ?? false))
  // 手机上这个列表会出现两份（隐藏的侧栏和页面），id 不能写死
  const headingId = useId()
  const all = chats.data ?? []
  const shown = all.filter(CHAT_FILTERS[filter]).filter(matches)
  const pinned = shown.filter((c) => c.pinned).sort(byPinPosition)
  // 手动排过「最近」（随便哪个聊天有位置）就按排的顺序，没排过按时间
  const manual = isManuallyOrdered(all)
  const list = sortRecent(
    shown.filter((c) => !c.pinned),
    manual,
  )
  // 筛选时只显示一部分，拖了顺序说不清：只有「全部」能拖着排「最近」
  const orderable = filter === 'all' && !q
  const recentOrder = useListOrder(null)
  // 还没有「我的笔记」（没打开过，或者删除了）：「最近」最上面放一行占位的，点了才建
  const notesMissing = chats.isSuccess && !all.some((c) => c.type === 'self')

  useEffect(() => {
    if (!listenForNew) return
    const onNew = () => setOpen(true)
    window.addEventListener(NEW_CHAT_EVENT, onNew)
    return () => window.removeEventListener(NEW_CHAT_EVENT, onNew)
  }, [listenForNew])

  // 手机上一个聊天都没有：页面中间一个图标、一句话和「新聊天」，不显示筛选和浮动按钮
  // （两处的新聊天框用同一个 key：第一个聊天建好、页面从空状态换成列表时，框不会被重新挂一个）
  if (mobile && chats.isSuccess && all.length === 0) {
    return (
      <div className="convo-list">
        <NotesRow />
        <div className="empty-state">
          <ChatIcon className="empty-state-icon" width={40} height={40} aria-hidden="true" />
          <p className="empty-state-text">{t('mobile.chatsEmpty')}</p>
          <Button onClick={() => setOpen(true)}>{t('chats.new')}</Button>
        </div>
        <NewChatDialog key="new-chat" open={open} onClose={() => setOpen(false)} />
      </div>
    )
  }

  return (
    <div className="convo-list">
      {/* 电脑：搜索框右边是「新聊天」的笔（中间一栏不再有「聊天」大标题，2026-12） */}
      {!mobile && (
        <div className="chat-search-row">
          <span className="chat-search-box">
            <SearchIcon width={15} height={15} aria-hidden="true" />
            <input
              type="search"
              className="input chat-search"
              value={query}
              maxLength={100}
              placeholder={t('chats.search')}
              aria-label={t('chats.search')}
              autoComplete="off"
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Escape' && query) {
                  e.preventDefault()
                  setQuery('')
                }
              }}
            />
          </span>
          <button
            type="button"
            className="icon-button chat-new-button"
            title={t('chats.new')}
            aria-label={t('chats.new')}
            onClick={() => window.dispatchEvent(new Event(NEW_CHAT_EVENT))}
          >
            <SquarePenIcon />
          </button>
        </div>
      )}
      {/* 筛选：全部、未读、群聊。电脑和手机都有（2026-12 改版前只有手机有） */}
      <div className="chat-filters" role="group" aria-label={t('mobile.filter.label')}>
        {(Object.keys(CHAT_FILTERS) as ChatFilter[]).map((key) => (
          <button
            key={key}
            type="button"
            className="chat-filter"
            aria-pressed={filter === key}
            onClick={() => setFilter(key)}
          >
            {t(`mobile.filter.${key}`)}
            {/* 未读、@我 后面带个数（读屏从按钮名里听不到，用 aria-hidden 免得按钮名变） */}
            {(key === 'unread' || key === 'mention') && all.filter(CHAT_FILTERS[key]).length > 0 && (
              <span className="chat-filter-count" aria-hidden="true">
                {all.filter(CHAT_FILTERS[key]).length}
              </span>
            )}
          </button>
        ))}
      </div>
      <PinnedDnd teamId={null} all={all} pinned={pinned} rest={list} restOrderable={orderable} manual={manual} restSort={byRecentDefault}>
        <PinnedSection list={pinned} />
        <DropZone id={RECENT_ZONE} labelledBy={headingId}>
          <div className="convo-section-head" data-drag-flip="">
            <h2 id={headingId}>{t('chats.recent')}</h2>
            {manual && (
              <button type="button" className="convo-sort-reset" onClick={recentOrder.clear}>
                {t('chats.sortByTime')}
              </button>
            )}
          </div>
          {notesMissing && filter === 'all' && (!q || t('chats.notes').toLowerCase().includes(q)) && <NotesRow />}
          {all.length === 0 && chats.isSuccess ? (
            <button type="button" className="convo-empty" onClick={() => setOpen(true)}>
              {t('chats.empty')}
            </button>
          ) : shown.length === 0 && chats.isSuccess ? (
            <p className="convo-empty">{t(q ? 'chats.searchNone' : 'mobile.filter.none')}</p>
          ) : (
            <SortableContext items={orderable ? list.map((c) => c.id) : []} strategy={verticalListSortingStrategy}>
              <RestList list={list} />
            </SortableContext>
          )}
        </DropZone>
      </PinnedDnd>
      <NewChatDialog key="new-chat" open={open} onClose={() => setOpen(false)} />
    </div>
  )
}

/**
 * 还没建的「我的笔记」：样子和聊天那一行一样（书签头像、名字、下面一句说明），点了才去服务器建，建好打开。
 * 建好以后它就是列表里普通的一个聊天（能置顶、拖动、删除），这一行就不再出现
 */
function NotesRow() {
  const { t } = useTranslation()
  const mobile = useMobileShell()
  const navigate = useNavigate()
  const open = useOpenSelf()
  const go = () => {
    if (open.isPending) return
    open.mutate(undefined, { onSuccess: (c) => navigate(conversationPath(c)) })
  }
  return (
    <ul className="convo-notes">
      <li data-drag-flip="">
        <button type="button" className="convo-item is-chat convo-notes-row" aria-busy={open.isPending || undefined} onClick={go}>
          <span className="convo-icon">
            <span className="convo-avatar">
              <NotesAvatar size={mobile ? 40 : 36} />
            </span>
          </span>
          <span className="convo-main">
            <span className="convo-name name-clip">{t('chats.notes')}</span>
            <span className="convo-preview">{open.isError ? t('chats.notesFailed') : t('chats.notesHint')}</span>
          </span>
        </button>
      </li>
    </ul>
  )
}

const PINNED_ZONE = 'zone:pinned'
const RECENT_ZONE = 'zone:recent'

interface DndState {
  pinned: Conversation[]
  /** 下面那一组能拖着排时（「聊天」页的「最近」、没在筛选），它现在从上到下的 id；不能排是 null */
  restOrder: string[] | null
  /** 把「最近」排成这个顺序（存到服务器） */
  activeId: UniqueIdentifier | null
  /** 触屏长按没动就松开：请这一项把菜单打开（每次是新对象） */
  menuRequest: { id: string; x: number; y: number } | null
  move: (id: string, afterId: string | null) => void
  unpin: (id: string) => void
  shift: ShiftStore
  /** 给每一行用的：置顶、取消置顶（不随渲染变），和「在拖吗」 */
  row: DndRow
  /**
   * 拖着一项去另一组时，那一组落点往下的项让开多少：list 是哪一组，by 多高，at 它会落在第几个位置。
   * 从下面拖进置顶（置顶里已经有项）时是 pinned：只靠位移让开（会盖住一点「最近」的标题），不加空位，免得「最近」被推下去、
   * 拿着的项对不上位置；手动排过「最近」、把置顶的拖下去时是 rest：「最近」底下加一格空位（在最下面，推不到别的）
   */
  room: { list: 'pinned' | 'rest'; by: number; at: number | null } | null
  /** 手机上正长按拖着的那一项（phoneDrag）：它藏起来，落点是一个空位，浮着的那份跟着手指 */
  phone: PhoneDragStore
}

type Shift = { id: string; x: number; y: number }
type ShiftStore = ReturnType<typeof shiftStore>

/**
 * 拖着的那一项离起点多远。dnd-kit 只在目标和它在同一个排序列表里时才给它位移（从「最近」拖进置顶、置顶拖进「最近」就不动了），
 * 所以拖着的项一律自己记、自己跟着手走。用订阅而不是 state：手每动一下只有拖着的那一项重画，整个列表不跟着重画。
 */
/** 每一行的菜单要用的东西，整个拖动区里不变：行里面那层（RowBody）靠它不随拖动重画 */
interface DndRow {
  move: (id: string, afterId: string | null) => void
  unpin: (id: string) => void
  dragging: FlagStore
}

type FlagStore = ReturnType<typeof flagStore>

/** 正在拖吗：只有菜单开着的那一行去听（开始拖就收起菜单） */
function flagStore() {
  let value = false
  const listeners = new Set<() => void>()
  return {
    get: () => value,
    set: (next: boolean) => {
      if (next === value) return
      value = next
      listeners.forEach((l) => l())
    },
    subscribe: (l: () => void) => {
      listeners.add(l)
      return () => void listeners.delete(l)
    },
  }
}

function shiftStore() {
  let value: Shift | null = null
  const listeners = new Set<() => void>()
  return {
    get: () => value,
    set: (next: Shift | null) => {
      value = next
      listeners.forEach((l) => l())
    },
    subscribe: (l: () => void) => {
      listeners.add(l)
      return () => void listeners.delete(l)
    },
  }
}

const noSubscribe = () => () => {}

/** 这一项正被拖着时，它离起点多远；别的情况 null */
function useLooseShift(store: ShiftStore | undefined, id: string) {
  return useSyncExternalStore(store?.subscribe ?? noSubscribe, () => {
    const v = store?.get()
    return v?.id === id ? v : null
  })
}

const DndStateContext = createContext<DndState | null>(null)

/**
 * 包住「置顶」和下面那一组（「最近」或「频道」）：置顶的项可以拖着换位置，别的项拖进置顶就是置顶，置顶的拖出去就是取消置顶。
 * 「聊天」页的「最近」、团队的「频道」也能拖着排（restOrderable，每个人自己的顺序），排过一次（manual）以后，
 * 置顶的拖下去落在松手的位置；没排过时拖下去只是取消置顶，照旧按默认顺序。鼠标拖动要先移 5px（免得点一下变拖动），触屏长按 300ms（拿起时震一下），键盘空格拿起、空格放下。
 * 拿起的那一项浮起来跟着手走（阴影、略放大、不透明），别的项平滑让开、空出它会落下的位置，看得出放下后的样子，不再画落点线。
 * 没用 dnd-kit 的 DragOverlay：手机上长按拿起、松手以后，下一次长按就拿不起来了（e2e 的触屏测试能复现）。
 */
function PinnedDnd({
  teamId,
  all,
  pinned,
  rest,
  restOrderable = false,
  manual = false,
  restSort,
  children,
}: {
  teamId: string | null
  all: Conversation[]
  pinned: Conversation[]
  rest: Conversation[]
  restOrderable?: boolean
  manual?: boolean
  /** 下面那一组没手动排过时的默认顺序：手机上把置顶的拖下去，空位画在它取消置顶后真正会在的地方 */
  restSort: (list: Conversation[]) => Conversation[]
  children: ReactNode
}) {
  const { t } = useTranslation()
  const me = useMe().data
  const members = usePeopleMap(teamId)
  // 手机「聊天」首页的置顶是一排方块（一行四个，styles/mobile.css）：别的方块左右让开，不是上下
  const mobile = useMobileShell()
  const tiles = mobile && teamId === null
  const [activeId, setActiveId] = useState<UniqueIdentifier | null>(null)
  // 这一次手势里手指离起点最远的距离：长按没动才算「长按」，拖出去又拖回来不算
  const maxMove = useRef({ x: 0, y: 0 })
  const [menuRequest, setMenuRequest] = useState<DndState['menuRequest']>(null)
  const [failed, setFailed] = useState(false)
  const timer = useRef<number>(undefined)
  const [shift] = useState(shiftStore)
  const [room, setRoom] = useState<DndState['room']>(null)
  // 置顶是空的时候，拿起别的项那一刻才冒出「置顶」的空框，把整个列表往下推了一截。dnd-kit 是推完以后才量的位置，
  // 拖着的项和它的碰撞框都会比手低这么多：记下这一截，两边都减掉
  const lifted = useRef<{ node: HTMLElement; top: number } | null>(null)
  // 拿起的项左右最多挪多远：不超出列表的左右边（手机上列表不裁切，超出去整页会多出横向滚动）
  const sideways = useRef<{ min: number; max: number } | null>(null)
  const pushDown = useRef(0)
  // 拿起后量完「推下去多少」之前，先不找落点：那一帧的位置还没校正，会让别的项白白让开又弹回来
  const measured = useRef(true)
  useLayoutEffect(() => {
    const start = lifted.current
    measured.current = true
    if (activeId == null || !start) return
    const box = start.node.getBoundingClientRect()
    // 拿起的项放大了 2%，量出来的上边会高一点点，按原来的高度折回去
    pushDown.current = box.top + (box.height - start.node.offsetHeight) / 2 - start.top
    // 马上挪回手底下，不用等手再动
    if (pushDown.current) shift.set({ id: String(activeId), x: 0, y: -pushDown.current })
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 只在拿起的那一刻量一次
  }, [activeId])
  const reset = () => {
    setActiveId(null)
    row.dragging.set(false)
    shift.set(null)
    setRoom(null)
    lifted.current = null
    sideways.current = null
    pushDown.current = 0
  }
  const onError = () => {
    setFailed(true)
    window.clearTimeout(timer.current)
    timer.current = window.setTimeout(() => setFailed(false), 4000)
  }
  useEffect(() => () => window.clearTimeout(timer.current), [])
  const move = useMovePinned(teamId, onError)
  const unpin = useUnpin(teamId, onError)
  // 给每一行的置顶、取消置顶包一层不变的函数（里面调最新的），行里面那层才能不随拖动重画
  const latest = useRef({ move, unpin })
  useLayoutEffect(() => {
    latest.current = { move, unpin }
  })
  const [row] = useState<DndRow>(() => ({
    move: (id, afterId) => latest.current.move(id, afterId),
    unpin: (id) => latest.current.unpin(id),
    dragging: flagStore(),
  }))
  const recentOrder = useListOrder(teamId, onError)

  const touchSensor = useSensor(TouchSensor, { activationConstraint: { delay: 300, tolerance: 5 } })
  const sensors = useSensors(
    // 鼠标和触屏分开配：用 PointerSensor 的话触屏的 pointerdown 先被它拿走，TouchSensor 就永远不会启动
    useSensor(MouseSensor, { activationConstraint: { distance: 5 } }),
    // 手机外框里的触屏不走 dnd-kit，走 phoneDrag（为什么见那个文件开头）
    mobile ? null : touchSensor,
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
      // 只有空格拿起：回车要留给链接，照旧打开聊天
      keyboardCodes: { start: ['Space'], cancel: ['Escape'], end: ['Space', 'Enter'] },
    }),
  )

  const pinnedIds = pinned.map((c) => c.id)
  const restOrder = restOrderable ? rest.map((c) => c.id) : null

  // ---- 手机：长按拖动（phoneDrag） ----
  // 用 state 记这个元素（不是 ref）：渲染时要拿它挂浮着的那份
  const [area, setArea] = useState<HTMLDivElement | null>(null)
  const ghost = useRef<HTMLDivElement>(null)
  /** 手机上松手：和电脑上松手同样的规则，只是落点直接是「那一组的第几个」 */
  const dropOnPhone = (id: string, from: DragList, to: DragSpot) => {
    if (to.list === 'pinned') {
      const others = pinnedIds.filter((x) => x !== id)
      // 放回原处：什么都不做
      if (from === 'pinned' && pinnedIds.indexOf(id) === to.index) return
      move(id, others[to.index - 1] ?? null)
      return
    }
    if (from === 'rest') {
      if (!restOrder) return
      const others = restOrder.filter((x) => x !== id)
      const next = [...others.slice(0, to.index), id, ...others.slice(to.index)]
      if (next.some((x, i) => x !== restOrder[i])) recentOrder.save(next)
      return
    }
    // 置顶的拖下来：手动排过就落在放下的位置，没排过只是取消置顶（照旧按默认顺序排）
    if (restOrder && manual) recentOrder.save([...restOrder.slice(0, to.index), id, ...restOrder.slice(to.index)])
    else unpin(id)
  }
  const phone = usePhoneDrag({
    enabled: mobile,
    area,
    ghost,
    pinnedIds,
    restIds: rest.map((c) => c.id),
    tiles,
    restReorder: restOrder !== null,
    unpinnedAt: (id) => {
      if (restOrder && manual) return null
      const c = all.find((x) => x.id === id)
      return c ? restSort([...rest.filter((x) => x.id !== id), { ...c, pinned: false }]).findIndex((x) => x.id === id) : 0
    },
    onPickUp: () => {
      row.dragging.set(true)
      haptic('press')
    },
    onDrop: dropOnPhone,
    onLongPress: (id, x, y) => setMenuRequest({ id, x, y }),
    onEnd: () => row.dragging.set(false),
  })
  const titleOf = (id: UniqueIdentifier) => {
    const c = all.find((x) => x.id === id)
    return c && me ? conversationTitle(c, members, me.id, t) : ''
  }
  const announcements: Announcements = {
    onDragStart: ({ active }) => t('chat.pinDrag.pickedUp', { name: titleOf(active.id) }),
    onDragOver: ({ active, over }) =>
      over && over.id !== active.id && !String(over.id).startsWith('zone:')
        ? t('chat.pinDrag.movedOver', { name: titleOf(active.id), over: titleOf(over.id) })
        : undefined,
    onDragEnd: ({ active }) => t('chat.pinDrag.dropped', { name: titleOf(active.id) }),
    onDragCancel: ({ active }) => t('chat.pinDrag.cancelled', { name: titleOf(active.id) }),
  }

  // 只在两边都有项时才让空白区域参与；某一边是空的，就靠它接住拖进来的项
  const collision: CollisionDetection = (args) => {
    if (!measured.current) return []
    const zones = [pinned.length === 0 ? PINNED_ZONE : null, rest.length === 0 ? RECENT_ZONE : null]
    const r = args.collisionRect
    const p = pushDown.current
    return closestCenter({
      ...args,
      collisionRect: p ? { ...r, top: r.top - p, bottom: r.bottom - p } : r,
      droppableContainers: args.droppableContainers.filter((c) => {
        const id = String(c.id)
        return id.startsWith('zone:') ? zones.includes(id) : true
      }),
    })
  }

  /**
   * 拖着的这一项该放在目标项后面吗：一列里看是不是在下半边；
   * 和目标在同一行（手机置顶的方块一行四个）看是不是在右半边
   */
  const isBelow = (active: Active, over: Over) => {
    const dragged = active.rect.current.translated
    if (!dragged) return false
    const middleY = dragged.top - pushDown.current + dragged.height / 2
    const sameRow = middleY > over.rect.top && middleY < over.rect.top + over.rect.height && over.rect.width < dragged.width * 1.5
    if (tiles && sameRow) return dragged.left + dragged.width / 2 > over.rect.left + over.rect.width / 2
    return middleY > over.rect.top + over.rect.height / 2
  }

  const onDragStart = ({ active, activatorEvent }: DragStartEvent) => {
    maxMove.current = { x: 0, y: 0 }
    const node = activatorEvent.target instanceof Element ? activatorEvent.target.closest('li') : null
    lifted.current = node ? { node, top: node.getBoundingClientRect().top } : null
    const list = node?.closest('.convo-list')
    if (node && list) {
      const box = node.getBoundingClientRect()
      const bounds = list.getBoundingClientRect()
      // 放大 2% 后左右各多出 1%，也算进去
      const grow = box.width * 0.01
      sideways.current = { min: Math.min(0, bounds.left - box.left + grow), max: Math.max(0, bounds.right - box.right - grow) }
    } else sideways.current = null
    measured.current = false
    // 拿去另一组的项：那一组落点往下的项让开一格（加上列表的 1px 间隔）
    const fromPinned = pinnedIds.includes(String(active.id))
    const by = node ? node.offsetHeight + 1 : 0
    if (node && !fromPinned && pinned.length > 0) setRoom({ list: 'pinned', by, at: null })
    else if (node && fromPinned && restOrder && manual && rest.length > 0) setRoom({ list: 'rest', by, at: null })
    setActiveId(active.id)
    row.dragging.set(true)
    // 手指长按拿起时震一下，知道已经拿起来了（鼠标、键盘不震；没有震动的设备就算了）
    if (typeof TouchEvent !== 'undefined' && activatorEvent instanceof TouchEvent) haptic('press')
  }

  const onDragEnd = ({ active, over, activatorEvent }: DragEndEvent) => {
    // 先算落在上半边还是下半边：reset 会把「列表被推下去多少」清零
    const below = over ? isBelow(active, over) : false
    reset()
    swallowNextClick(activatorEvent)
    const point = longPressPoint(activatorEvent, maxMove.current)
    if (point) setMenuRequest({ id: String(active.id), ...point })
    if (!over || over.id === active.id) return
    const id = String(active.id)
    const overKey = String(over.id)
    const fromPinned = pinnedIds.includes(id)
    const toPinned = overKey === PINNED_ZONE || pinnedIds.includes(overKey)
    if (!toPinned) {
      const to = restOrder ? restOrder.indexOf(overKey) : -1
      if (fromPinned) {
        // 手动排过「最近」：落在松手的位置；没排过就只是取消置顶，照旧按时间排
        if (restOrder && manual && (to >= 0 || overKey === RECENT_ZONE)) {
          const at = to >= 0 ? to + (below ? 1 : 0) : restOrder.length
          recentOrder.save([...restOrder.slice(0, at), id, ...restOrder.slice(at)])
        } else unpin(id)
        return
      }
      // 在「最近」里换位置（和拖的时候别的项让开的样子一样）
      const from = restOrder ? restOrder.indexOf(id) : -1
      if (restOrder && from >= 0 && to >= 0 && from !== to) recentOrder.save(arrayMove(restOrder, from, to))
      return
    }
    if (overKey === PINNED_ZONE) {
      if (!fromPinned) move(id, null)
      return
    }
    move(id, landingOn(pinnedIds, id, overKey, below).afterId)
  }

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={collision}
      accessibility={{ announcements, screenReaderInstructions: { draggable: t('chat.pinDrag.instructions') } }}
      onDragStart={onDragStart}
      onDragMove={({ active, over, delta }) => {
        // 只限制画出来的位置；找落点还是按手指的真实位置（手机置顶方块靠左右分前后）
        const side = sideways.current
        const x = side ? Math.min(side.max, Math.max(side.min, delta.x)) : delta.x
        shift.set({ id: String(active.id), x, y: delta.y - pushDown.current })
        if (room) {
          // 和松手时同一个规则：落在目标项的上面还是下面
          const ids = room.list === 'pinned' ? pinnedIds : (restOrder ?? [])
          const to = over ? ids.indexOf(String(over.id)) : -1
          const at = over && to >= 0 ? to + (isBelow(active, over) ? 1 : 0) : null
          if (at !== room.at) setRoom({ ...room, at })
        }
        maxMove.current = {
          x: Math.max(maxMove.current.x, Math.abs(delta.x)),
          y: Math.max(maxMove.current.y, Math.abs(delta.y)),
        }
      }}
      onDragEnd={onDragEnd}
      onDragCancel={reset}
    >
      <DndStateContext.Provider value={{ pinned, restOrder, activeId, menuRequest, move, unpin, shift, row, room, phone }}>
        <SortableContext items={pinnedIds} strategy={tiles ? rectSortingStrategy : verticalListSortingStrategy}>
          {/* 不占位置的一层（display: contents）：手机拖动在它里面找项，浮着的那份也画在这里（要用列表的样式） */}
          <div ref={setArea} className="convo-dnd">
            {children}
            {area && createPortal(<DragGhost store={phone} all={all} ghostRef={ghost} />, area)}
          </div>
        </SortableContext>
      </DndStateContext.Provider>
      {failed && (
        <p className="convo-note" role="alert">
          {t('chat.pinMoveFailed')}
        </p>
      )}
    </DndContext>
  )
}

/** 一个分组：也是个能接住拖动的区域（这一组没有项的时候用） */
function DropZone({ id, labelledBy, label, children }: { id: string; labelledBy?: string; label?: string; children: ReactNode }) {
  const { setNodeRef } = useDroppable({ id })
  return (
    <section ref={setNodeRef} aria-labelledby={labelledBy} aria-label={label} data-drag-zone={id === RECENT_ZONE ? 'rest' : undefined}>
      {children}
    </section>
  )
}

/** 在置顶区里：手机上置顶是一排大头像卡片，头像要画大一点 */
const InPinnedCards = createContext(false)

function PinnedSection({ list }: { list: Conversation[] }) {
  const { t } = useTranslation()
  const headingId = useId()
  const dnd = useContext(DndStateContext)
  const phone = usePhoneDragState(dnd?.phone)
  const { setNodeRef } = useDroppable({ id: PINNED_ZONE })
  // 置顶是空的时候不显示；但正在拖别的项过来，要有个地方可以放。这个框叠在「最近」的标题上，不占位置：
  // 拖动中列表一动，拿着的项就对不上下面的位置了（拖着排「最近」时尤其明显）
  if (list.length === 0) {
    if (dnd?.activeId == null && !phone) return null
    return (
      <div className="convo-pin-drop-anchor">
        <section
          ref={setNodeRef}
          aria-labelledby={headingId}
          className={`convo-drop-empty${phone?.to.list === 'pinned' ? ' is-over' : ''}`}
          data-drag-drop="pinned"
        >
          <PinIcon width={13} height={13} />
          <h2 id={headingId}>{t('chat.pinDropHere')}</h2>
        </section>
      </div>
    )
  }
  return (
    <section ref={setNodeRef} aria-labelledby={headingId} className="convo-pinned">
      <div className="convo-section-head">
        <h2 id={headingId}>
          <PinIcon width={13} height={13} />
          {t('chat.pinned')}
        </h2>
      </div>
      <InPinnedCards.Provider value>
        <ul data-drag-list="pinned">
          {withSlot(list, phone, 'pinned', (c) => <ConversationItem key={c.id} conversation={c} />, () => (
            <DragSlot key="drag-slot" height={phone?.slotHeight ?? 0} />
          ))}
        </ul>
      </InPinnedCards.Provider>
    </section>
  )
}

/** 「最近」的列表：拖着置顶的项下来时，底下空出一格 */
function RestList({ list }: { list: Conversation[] }) {
  const dnd = useContext(DndStateContext)
  const phone = usePhoneDragState(dnd?.phone)
  const drawn = useRowsToDraw(list.length)
  return (
    <ul data-drag-list="rest" style={dnd?.room?.list === 'rest' ? { paddingBottom: dnd.room.by } : undefined}>
      {withSlot(drawn < list.length ? list.slice(0, drawn) : list, phone, 'rest', (c) => <ConversationItem key={c.id} conversation={c} />, () => (
        <DragSlot key="drag-slot" height={phone?.slotHeight ?? 0} />
      ))}
    </ul>
  )
}

/** 列表第一次出来时先画几行：按窗口高度算，刚好铺满多一点（电脑一行约 56px、手机约 72px，按 50 算留了余量），最多 30 行 */
const firstRows = (height = window.innerHeight) => Math.min(30, Math.ceil(height / 50) + 1)

/**
 * 第一次画列表时只画第一屏（firstRows），剩下的等页面出来以后接着画（startTransition：低优先级，点击、打字会先处理）。
 * 每一行都不便宜（拖动排序、链接、在线状态、通话等好几个订阅），200 个聊天一次画完，慢手机上打开要多等 1 秒多（docs/perf「第三步：冷启动」）。
 * 画全以后就一直是全的（搜索、筛选、来了新聊天都不再分两次）
 */
function useRowsToDraw(total: number) {
  const [all, setAll] = useState(false)
  const [first] = useState(() => firstRows())
  useEffect(() => {
    if (all || total <= first) return
    const timer = window.setTimeout(() => startTransition(() => setAll(true)), 0)
    return () => window.clearTimeout(timer)
  }, [all, total, first])
  return all ? total : Math.min(total, first)
}

/** 下面那一组没手动排过时的默认顺序（手机上把置顶的拖下去，空位画在取消置顶后真正会在的地方） */
const byRecentDefault = (list: Conversation[]) => sortRecent(list, false)
const byChannelDefault = (list: Conversation[]) => sortChannels(list, false)

/** 手机「团队」页里置顶的频道：和下面的频道一样是一行一行的，名字后面带图钉 */
function PhonePinnedRows({ list, label }: { list: Conversation[]; label: string }) {
  const dnd = useContext(DndStateContext)
  const phone = usePhoneDragState(dnd?.phone)
  return (
    <ul aria-label={label} data-drag-list="pinned">
      {withSlot(list, phone, 'pinned', (c) => <ConversationItem key={c.id} conversation={c} pinMark />, () => (
        <DragSlot key="drag-slot" height={phone?.slotHeight ?? 0} />
      ))}
    </ul>
  )
}

/** 手机上拖着时，会落下的那个空位：和那一组的一项一样大，虚线框 */
function DragSlot({ height }: { height: number }) {
  return <li className="drag-slot" data-drag-slot="" aria-hidden="true" style={{ height }} />
}

/**
 * 手机上拖着的那一项浮着的那份：fixed 定位，位置由 phoneDrag 每一帧直接改（不经过 React）。
 * 在置顶区上方画成置顶的方块（手机聊天首页），在下面画成一行：看得出放下后是什么样
 */
function DragGhost({ store, all, ghostRef }: { store: PhoneDragStore; all: Conversation[]; ghostRef: RefObject<HTMLDivElement | null> }) {
  const drag = usePhoneDragState(store)
  const c = drag ? all.find((x) => x.id === drag.id) : undefined
  if (!drag || !c) return null
  return (
    <div ref={ghostRef} className={`drag-ghost is-dragging${drag.tile ? ' convo-pinned is-tile' : ''}`} style={{ width: drag.width }} aria-hidden="true">
      <ul>
        <li>
          <span className={rowClass(c)}>
            <InPinnedCards.Provider value={drag.tile}>
              <ConvoRowContent conversation={c} />
            </InPinnedCards.Provider>
          </span>
        </li>
      </ul>
    </div>
  )
}

/**
 * pinMark：在名字后面画个图钉（手机「团队」页里置顶的频道和其他频道排在一起，靠它区分）。
 * 分两层：外面这层只管拖动（位置、放大、样式），dnd-kit 每换一次落点、拿起、放下都会重画它；
 * 里面的链接、内容、菜单、弹窗在 RowBody 里，用 memo 包着，拖动时不跟着重画（安卓上拖着卡、松手跳闪的一部分原因）
 */
/** memo：手机上拖着换落点时两组列表会重画，没变的项（会话对象没换）不跟着重画 */
export const ConversationItem = memo(function ConversationItem({ conversation: c, pinMark = false }: { conversation: Conversation; pinMark?: boolean }) {
  const dnd = useContext(DndStateContext)
  const mobile = useMobileShell()
  const topicState = useContext(TopicsContext)
  // 别的项让开时 150ms 平滑滑过去。刚放下的那一项不做位置动画：它是自己跟着手走的，dnd-kit 记的起点不对，
  // 会先跳到别处再滑回来；放下时它已经在落点附近，直接落位就好。
  // 手机上（phoneDrag）完全不要 dnd-kit 的这个动画：拖着时别的项已经挪到新位置了，dnd-kit 却从拖之前记的位置滑过来，
  // 从置顶拖下来松手时那一帧所有方块回到拖之前的样子（用户说的「跳闪一下」）
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({
    id: c.id,
    transition: { duration: 150, easing: 'ease' },
    animateLayoutChanges: (args) => !mobile && !args.wasDragging && defaultAnimateLayoutChanges(args),
  })
  const loose = useLooseShift(dnd?.shift, c.id)
  const phoneDragged = useIsPhoneDragged(dnd?.phone, c.id)

  const index = dnd ? dnd.pinned.findIndex((x) => x.id === c.id) : -1
  const restOrder = dnd?.restOrder ?? null
  const restIndex = restOrder ? restOrder.indexOf(c.id) : -1
  // 拖着的那一项自己跟着手走；同一组里别的项用 dnd-kit 算好的位移；拖去另一组时，那一组落点往下的项让进底下空出的那一格
  const room = dnd?.room
  const roomIndex = room?.list === 'pinned' ? index : restIndex
  const makeRoom = room != null && room.at != null && roomIndex >= 0 && roomIndex >= room.at
  const floatAt = loose
    ? `translate3d(${loose.x}px, ${loose.y}px, 0)`
    : makeRoom
      ? `translate3d(0, ${room.by}px, 0)`
      : // 只取位移，不要 dnd-kit 的缩放：带着话题的频道是一大块，会把拖过它的那一行拉高
        CSS.Translate.toString(transform)
  // 能拖着排序的项（置顶的、「聊天」页「最近」里的）鼠标移上去左边出现 ⋮⋮ 把手
  const sortable = dnd != null && (index >= 0 || restIndex >= 0)
  // 团队栏里的频道都画成小标题（有没有话题都一样），话题、工作组才是带图标的一行
  const heading = !!topicState && c.type === 'channel' && !c.parentId
  const hasTopics = heading && topicsOf(topicState.all, c.id).length > 0
  // 只把给这一项的菜单请求传进去：给别的项的请求来了，这一项不用重画
  const request = dnd?.menuRequest?.id === c.id ? dnd.menuRequest : null

  return (
    <li
      ref={setNodeRef}
      // 手机拖动（phoneDrag）靠它认出是哪一项；正拖着的那一项藏起来（手指的事件还发给它，所以不拿掉），落点是一个空位
      data-drag-id={dnd ? c.id : undefined}
      // 拿起的那一项跟着手走，再放大 2%（阴影在 CSS 里）；团队栏的行和栏一样宽，放大了两边会被切掉，不放大
      style={{
        transform: `${floatAt ?? ''}${isDragging && !topicState ? ' scale(1.02)' : ''}` || undefined,
        transition: room && roomIndex >= 0 ? 'transform 150ms ease' : transition,
        display: phoneDragged ? 'none' : undefined,
      }}
      className={
        `${isDragging ? 'is-dragging' : ''}${sortable ? ' is-sortable' : ''}${dnd && !mobile ? ' has-more' : ''}${heading ? ' is-heading' : ''}${hasTopics ? ' has-topics' : ''}` ||
        undefined
      }
    >
      <RowBody
        conversation={c}
        pinMark={pinMark}
        sortable={sortable}
        dnd={dnd ? dnd.row : null}
        dragAttributes={dnd ? attributes : null}
        dragListeners={dnd ? listeners : undefined}
        setActivatorNodeRef={setActivatorNodeRef}
        menuRequest={request}
      />
    </li>
  )
})

/** 一行里面的东西（链接、内容、⋯、菜单、弹窗）。拖动时外层每帧重画，这里只在自己的东西变了才重画 */
const RowBody = memo(function RowBody({
  conversation: c,
  pinMark,
  sortable,
  dnd,
  dragAttributes,
  dragListeners,
  setActivatorNodeRef,
  menuRequest: request,
}: {
  conversation: Conversation
  pinMark: boolean
  sortable: boolean
  /** 在能拖的列表里：置顶、取消置顶，和「开始拖了」（菜单开着时收起来）；别处（转发、搜索之类）是 null */
  dnd: DndRow | null
  dragAttributes: DraggableAttributes | null
  dragListeners: DraggableSyntheticListeners
  setActivatorNodeRef: (el: HTMLElement | null) => void
  /** 触屏长按没动就松开：请这一项把菜单打开（每次是新对象） */
  menuRequest: { id: string; x: number; y: number } | null
}) {
  const { t } = useTranslation()
  const me = useMe().data
  const link = useRef<HTMLAnchorElement>(null)
  // 置顶的话题也在列表里：记下从哪一页点开的，返回回这里
  const backState = useTopicBackState()
  const more = useRef<HTMLButtonElement>(null)
  const mobile = useMobileShell()
  const [menu, setMenu] = useState<{ x: number; y: number; fromMore?: boolean } | null>(null)
  const topicState = useContext(TopicsContext)
  // 弹窗第一次打开时才放进页面（null：还没开过）；开过以后留着，关的时候焦点能回到打开它的按钮
  const [newTopic, setNewTopic] = useState<boolean | null>(null)
  const [newWorkgroup, setNewWorkgroup] = useState<boolean | null>(null)
  const [adding, setAdding] = useState<boolean | null>(null)
  const [removing, setRemoving] = useState<boolean | null>(null)
  const navigate = useNavigate()
  const openId = useMatch('/chat/c/:id/*')?.params.id
  // 开始拖就收起菜单：只有菜单开着的那一行去看「在拖吗」，别的行不因为拿起、放下重画
  const dragging = useSyncExternalStore(dnd?.dragging.subscribe ?? noSubscribe, () => menu != null && !!dnd?.dragging.get())
  // 长按没动就松开时，请求来了再打开（在渲染里对比上一次的请求，免得用 effect）
  const [seen, setSeen] = useState(request)
  if (request !== seen) {
    setSeen(request)
    if (request) setMenu({ x: request.x, y: request.y })
  } else if (dragging && menu) setMenu(null)
  if (!me) return null

  // 团队频道列表里的频道：下面挂着它的话题，有话题时行的右边一个箭头收起、展开（和团队名右边的箭头一样）；收起时话题的未读加到频道上
  const topics = topicState && c.type === 'channel' && !c.parentId ? topicsOf(topicState.all, c.id) : []
  const canOpen = !!topicState && canOpenTopic(c, topicState.team, me)
  const canOpenGroup = !!topicState && canOpenWorkgroup(c, topicState.team, me)
  const collapsed = topics.length > 0 && !!topicState?.isCollapsed(c.id)
  const under = collapsed ? allUnder(topicState?.all ?? [], c.id) : []
  const shown = collapsed
    ? {
        ...c,
        unreadCount: c.unreadCount + under.reduce((n, x) => n + x.unreadCount, 0),
        mentionCount: c.mentionCount + under.reduce((n, x) => n + x.mentionCount, 0),
      }
    : c

  const openMenu = (e: MouseEvent<HTMLAnchorElement>) => {
    if (!dnd) return
    e.preventDefault()
    // 键盘的菜单键发来的事件没有鼠标位置，就贴着这一项的左下角
    const box = link.current?.getBoundingClientRect()
    const fromKeyboard = e.clientX === 0 && e.clientY === 0 && box
    setMenu(fromKeyboard ? { x: box.left + 12, y: box.bottom } : { x: e.clientX, y: e.clientY })
  }
  // 电脑上鼠标移到这一行，右边出现 ⋯（像 Teams），点了打开和右键一样的菜单，贴着 ⋯ 的下面
  const openFromMore = () => {
    if (menu) return setMenu(null)
    const box = more.current?.getBoundingClientRect()
    if (box) setMenu({ x: box.right, y: box.bottom + 4, fromMore: true })
  }
  const closeMenu = (restoreFocus: boolean) => {
    const fromMore = menu?.fromMore
    setMenu(null)
    if (restoreFocus) (fromMore ? more : link).current?.focus()
  }
  // 团队里的频道，能管的人在菜单里直接「添加成员」（和管理频道页一样：默认频道加人就是加进团队）
  const canAdd =
    !!topicState && c.type === 'channel' && !c.parentId && (c.isPrivate || c.isDefault) && canManageChannel(c, topicState.team, me)
  // 「聊天」列表里的私聊和小群能「删除聊天」（只对自己：清空记录、从列表拿掉，有人再发消息时回来）
  const canRemove = !!dnd && !topicState && c.type !== 'channel'
  // 菜单里只有置顶 / 取消置顶；排顺序用拖的（键盘也能拖：空格拿起、方向键移动、空格放下）。菜单开着才算这些
  const items = (): ConvoMenuItem[] => [
    ...(!dnd
      ? []
      : c.pinned
        ? [{ key: 'unpin', label: t('chat.unpin'), icon: <PinIcon />, onSelect: () => dnd.unpin(c.id) }]
        : [{ key: 'pin', label: t('chat.menuPin'), icon: <PinIcon />, onSelect: () => dnd.move(c.id, null) }]),
    ...(canOpen ? [{ key: 'new-topic', label: t('topics.new'), icon: <PlusIcon />, onSelect: () => setNewTopic(true) }] : []),
    // 频道主在选人的频道里开工作组：只有选进来的人看得到（ADR-0035）
    ...(canOpenGroup
      ? [{ key: 'new-workgroup', label: t('workgroups.new'), icon: <UsersIcon />, onSelect: () => setNewWorkgroup(true) }]
      : []),
    ...(canAdd ? [{ key: 'add-people', label: t('chat.addPeople'), icon: <UserPlusIcon />, onSelect: () => setAdding(true) }] : []),
    ...(canRemove
      ? [{ key: 'remove', label: t('chat.removeChat'), icon: <TrashIcon />, danger: true, onSelect: () => setRemoving(true) }]
      : []),
  ]

  return (
    <>
      {topics.length > 0 && topicState && (
        <button
          type="button"
          className={`topic-toggle${collapsed ? '' : ' is-open'}`}
          aria-expanded={!collapsed}
          aria-label={t(collapsed ? 'topics.expand' : 'topics.collapse', { channel: c.name ?? '' })}
          title={t(collapsed ? 'topics.expand' : 'topics.collapse', { channel: c.name ?? '' })}
          onClick={() => topicState.toggle(c.id)}
        >
          <ChevronDownIcon />
        </button>
      )}
      {sortable && (
        <span className="convo-grip" aria-hidden="true">
          <GripIcon width={10} height={13} />
        </span>
      )}
      <NavLink
        ref={(el) => {
          link.current = el
          setActivatorNodeRef(el)
        }}
        to={conversationPath(c)}
        state={c.parentId ? backState : undefined}
        draggable={false}
        // 只有在能拖的列表里才加拖动的无障碍属性，不然别处（转发、搜索之类）的链接会被读成「可排序」
        {...(dnd ? { ...dragAttributes, role: undefined, ...dragListeners } : {})}
        onContextMenu={openMenu}
        // 名字变亮只看频道自己有没有新消息（c，不是 shown）；收起时话题的只加在数字里
        className={rowClass(c)}
      >
        {/* 「· 2 个话题」只在收起时写：展开时话题就在下面，不用再数 */}
        <ConvoRowContent conversation={shown} pinMark={pinMark} topicCount={collapsed ? topics.length : 0} />
      </NavLink>
      {dnd && !mobile && (
        <button
          ref={more}
          type="button"
          className="convo-more"
          title={t('chat.menuLabel')}
          aria-label={t('chat.menuLabel')}
          aria-haspopup="menu"
          aria-expanded={menu !== null}
          // 菜单开着时再点 ⋯：只关菜单，不要被「点到外面」先关掉又重新打开
          onPointerDown={(e) => menu && e.stopPropagation()}
          onClick={openFromMore}
        >
          <MoreIcon width={16} height={16} />
        </button>
      )}
      {menu && (
        <ConvoMenu x={menu.x} y={menu.y} alignRight={menu.fromMore} label={t('chat.menuLabel')} items={items()} onClose={closeMenu} />
      )}
      {topics.length > 0 && !collapsed && (
        <TopicBranch channel={c} topics={topics} />
      )}
      {canOpen && newTopic !== null && <TopicDialog channel={c} open={newTopic} onClose={() => setNewTopic(false)} />}
      {canOpenGroup && newWorkgroup !== null && (
        <TopicDialog channel={c} workgroup open={newWorkgroup} onClose={() => setNewWorkgroup(false)} />
      )}
      {canAdd && c.teamId && adding !== null && (
        <PeopleDialog teamId={c.teamId} conversation={c} open={adding} onClose={() => setAdding(false)} />
      )}
      {canRemove && removing !== null && (
        <ClearHistoryDialog
          conversationId={c.id}
          mode="remove"
          open={removing}
          onClose={() => setRemoving(false)}
          // 删的正是开着的那个聊天：回到聊天首页
          onCleared={() => openId === c.id && navigate('/chat', { replace: true })}
        />
      )}
    </>
  )
}, sameButOrder)

const rowClass = (c: Conversation) =>
  `convo-item${c.type !== 'channel' ? ' is-chat' : ''}${c.unreadCount > 0 ? ' is-unread' : ''}${c.mentionCount > 0 ? ' needs-you' : ''}${c.notifyLevel === 'none' ? ' is-muted' : ''}`

/**
 * 一项里面的东西：图标或头像（私聊带在线状态点）、名字、通话中、免打扰、@、未读数。
 * 用 memo 包着：拖动排序时 dnd-kit 每换一次落点，列表里每一行都要重新渲染一遍，行里的内容没变就跳过（手机上拖着不卡）
 */
const ConvoRowContent = memo(function ConvoRowContent({ conversation: c, pinMark = false, topicCount = 0 }: {
  conversation: Conversation
  pinMark?: boolean
  /** 频道下面有几个话题（名字后面小字「· 3 个话题」） */
  topicCount?: number
}) {
  const { t, i18n } = useTranslation()
  const mobile = useMobileShell()
  const me = useMe().data
  const members = usePeopleMap(c.teamId)
  // 私聊对方的状态：只订阅这一个人，别人变了这一项不重新渲染
  const status = usePresenceOf(me && c.type === 'dm' ? othersIn(c, me.id)[0] : undefined)
  const inCall = useCachedActiveCall(c.id).data != null
  const card = useContext(InPinnedCards) && mobile
  if (!me) return null
  const title = conversationTitle(c, members, me.id, t)
  const unread = c.unreadCount > 0
  const needsYou = c.mentionCount > 0
  const muted = c.notifyLevel === 'none'
  // 聊天（私聊、小群）：右边上面是最后一条消息的时间，下面是各种标记；手机头像 36px，电脑 28px；频道没有时间
  const isChat = c.type !== 'channel'
  const time = isChat && c.lastMessageAt ? formatListTime(c.lastMessageAt, i18n.language, t('chat.yesterday')) : ''
  const marks = (
    <>
      {inCall && (
        <span className="convo-call" title={c.type === 'channel' ? t('calls.meetingNow') : t('calls.inCall')}>
          <PhoneIcon width={14} height={14} />
          <span className="visually-hidden">{c.type === 'channel' ? t('calls.meetingNow') : t('calls.inCall')}</span>
        </span>
      )}
      {pinMark && (
        <span className="convo-pin" title={t('chat.pinned')}>
          <PinIcon width={13} height={13} />
        </span>
      )}
      {muted && (
        <span className="convo-muted" title={t('chat.muted')}>
          <BellOffIcon width={14} height={14} />
          <span className="visually-hidden">{t('chat.muted')}</span>
        </span>
      )}
      {!isChat && <ChannelBadge conversation={c} />}
      {isChat && needsYou && (
        <span className="convo-mention" title={t('chat.needsYou')}>
          @<span className="visually-hidden">{t('chat.needsYouCount', { count: c.mentionCount })}</span>
        </span>
      )}
      {isChat && unread && (
        <span className="convo-badge">
          {c.unreadCount > 99 ? '99+' : c.unreadCount}
          <span className="visually-hidden">{t('chat.unreadSuffix')}</span>
        </span>
      )}
    </>
  )
  return (
    <>
      <span className="convo-icon" aria-hidden={c.type === 'channel' || undefined}>
        {c.type === 'channel' ? (
          <ChannelIcon conversation={c} />
        ) : (
          <span className="convo-avatar">
            <ConversationAvatar conversation={c} members={members} meId={me.id} title={title} size={card ? 54 : mobile ? 40 : 36} status={false} />
            {c.type === 'dm' && <span className={presenceDotClass(status)} aria-hidden="true" />}
          </span>
        )}
      </span>
      {(() => {
        const name = (
          <span className="convo-name name-clip" title={title}>
            {title}
            {topicCount > 0 && <span className="convo-topic-count">{t('topics.count', { count: topicCount })}</span>}
            {c.type === 'dm' && (
              <span className="visually-hidden">{t('chat.presenceSuffix', { status: presenceLabel(status, t) })}</span>
            )}
          </span>
        )
        // 聊天：名字下面一行是最后一条消息（2026-12 改版）；没有消息时只有名字，名字可以占两行
        if (!isChat || !c.lastMessage) return name
        return (
          <span className="convo-main">
            {name}
            <ConvoPreview conversation={c} members={members} meId={me.id} />
          </span>
        )
      })()}
      {isChat ? (
        <span className="convo-side">
          {time && <span className="convo-time">{time}</span>}
          <span className="convo-marks">{marks}</span>
        </span>
      ) : (
        marks
      )}
    </>
  )
}, sameButOrder)

/**
 * 两份 props 除了 conversation 都一样，conversation 只差排序位置：拖完存新顺序时每一项的 recentPosition 都会变（每一项都是新对象），
 * 行里显示的东西、菜单都不看位置，不用重画
 */
function sameButOrder<P extends { conversation: Conversation }>(a: P, b: P) {
  for (const k of Object.keys(a) as (keyof P)[]) if (k !== 'conversation' && a[k] !== b[k]) return false
  if (Object.keys(a).length !== Object.keys(b).length) return false
  if (a.conversation === b.conversation) return true
  const x = a.conversation as unknown as Record<string, unknown>
  const y = b.conversation as unknown as Record<string, unknown>
  const keys = new Set([...Object.keys(x), ...Object.keys(y)])
  for (const k of keys) if (k !== 'pinPosition' && k !== 'recentPosition' && x[k] !== y[k]) return false
  return true
}
