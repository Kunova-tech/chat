import {
  closestCenter,
  DndContext,
  KeyboardSensor,
  PointerSensor,
  TouchSensor,
  useDroppable,
  useSensor,
  useSensors,
  type Announcements,
  type CollisionDetection,
  type DragEndEvent,
  type UniqueIdentifier,
} from '@dnd-kit/core'
import { arrayMove, SortableContext, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { createContext, useContext, useEffect, useId, useRef, useState, type MouseEvent, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { NavLink } from 'react-router'
import { useMe } from '../api/account'
import { useChats } from '../api/chats'
import { conversationPath, useConversations, usePresence } from '../api/conversations'
import type { Conversation, Team } from '../api/types'
import { Avatar } from '../ui/Avatar'
import { BellOffIcon, CompassIcon, HashIcon, LockIcon, PencilIcon, PinIcon, PlusIcon } from '../ui/icons'
import { BrowseChannelsDialog, NewChannelDialog } from './dialogs'
import { conversationAvatar, conversationTitle, othersIn, usePeopleMap } from './names'
import { byRecent, byChannelOrder, canCreateChannel, CHAT_FILTERS, type ChatFilter } from './listRules'
import { NewChatDialog } from './NewChatDialog'
import { ConvoMenu, type ConvoMenuItem } from './ConvoMenu'
import { longPressPoint } from './longPress'
import { byPinPosition, useMovePinned, useUnpin } from './pinnedOrder'

/** 页面别处（比如「聊天」首页的空白提示）要打开「新聊天」时发这个事件，侧栏的聊天列表接住 */
export const NEW_CHAT_EVENT = 'chat:new-chat'

/** 团队侧栏里的频道列表（团队只放频道）。手机上作为团队首页单独显示 */
export function ConversationList({ team }: { team: Team }) {
  const { t } = useTranslation()
  const me = useMe().data
  const conversations = useConversations(team.id)
  const [dialog, setDialog] = useState<'channel' | 'browse' | null>(null)
  const all = conversations.data ?? []
  // 置顶的单独放最上面，下面的分组里就不再出现
  const pinned = all.filter((c) => c.pinned).sort(byPinPosition)
  const channels = all
    .filter((c) => !c.pinned && c.type === 'channel')
    .sort(byChannelOrder)

  return (
    <div className="convo-list">
      <PinnedDnd teamId={team.id} all={all} pinned={pinned} rest={channels}>
        <PinnedSection list={pinned} />
        <DropZone id={RECENT_ZONE} labelledBy="channels-heading">
          <div className="convo-section-head">
            <h2 id="channels-heading">{t('chat.channels')}</h2>
            <span className="convo-section-actions">
              <button
                type="button"
                className="icon-button icon-button-small"
                title={t('chat.browseChannels')}
                aria-label={t('chat.browseChannels')}
                onClick={() => setDialog('browse')}
              >
                <CompassIcon />
              </button>
              {canCreateChannel(team, me?.role) && (
                <button
                  type="button"
                  className="icon-button icon-button-small"
                  title={t('chat.newChannel')}
                  aria-label={t('chat.newChannel')}
                  onClick={() => setDialog('channel')}
                >
                  <PlusIcon />
                </button>
              )}
            </span>
          </div>
          <ul>
            {channels.map((c) => (
              <ConversationItem key={c.id} conversation={c} />
            ))}
          </ul>
        </DropZone>
      </PinnedDnd>

      <NewChannelDialog teamId={team.id} open={dialog === 'channel'} onClose={() => setDialog(null)} />
      <BrowseChannelsDialog teamId={team.id} open={dialog === 'browse'} onClose={() => setDialog(null)} />
    </div>
  )
}

/**
 * 「聊天」侧栏：我所有的私聊和小群，最近有消息的在上面，顶上「新聊天」按钮。手机上作为聊天首页单独显示。
 * listenForNew：接住页面别处发来的「打开新聊天」（只让侧栏那一份接，免得手机上开两个框）
 */
export function ChatList({ listenForNew = false, mobile = false }: { listenForNew?: boolean; mobile?: boolean }) {
  const { t } = useTranslation()
  const chats = useChats()
  const [open, setOpen] = useState(false)
  const [filter, setFilter] = useState<ChatFilter>('all')
  // 手机上这个列表会出现两份（隐藏的侧栏和页面），id 不能写死
  const headingId = useId()
  const all = chats.data ?? []
  const shown = mobile ? all.filter(CHAT_FILTERS[filter]) : all
  const pinned = shown.filter((c) => c.pinned).sort(byPinPosition)
  const list = shown.filter((c) => !c.pinned).sort(byRecent)

  useEffect(() => {
    if (!listenForNew) return
    const onNew = () => setOpen(true)
    window.addEventListener(NEW_CHAT_EVENT, onNew)
    return () => window.removeEventListener(NEW_CHAT_EVENT, onNew)
  }, [listenForNew])

  return (
    <div className="convo-list">
      {mobile ? (
        <>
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
              </button>
            ))}
          </div>
          <button type="button" className="chat-fab" aria-label={t('chats.new')} title={t('chats.new')} onClick={() => setOpen(true)}>
            <PencilIcon />
          </button>
        </>
      ) : (
        <button type="button" className="btn btn-primary chat-new" onClick={() => setOpen(true)}>
          <PlusIcon width={16} height={16} />
          {t('chats.new')}
        </button>
      )}
      <PinnedDnd teamId={null} all={all} pinned={pinned} rest={list}>
        <PinnedSection list={pinned} />
        <DropZone id={RECENT_ZONE} labelledBy={headingId}>
          <div className="convo-section-head">
            <h2 id={headingId}>{t('chats.recent')}</h2>
          </div>
          {all.length === 0 && chats.isSuccess ? (
            <button type="button" className="convo-empty" onClick={() => setOpen(true)}>
              {t('chats.empty')}
            </button>
          ) : shown.length === 0 && chats.isSuccess ? (
            <p className="convo-empty">{t('mobile.filter.none')}</p>
          ) : (
            <ul>
              {list.map((c) => (
                <ConversationItem key={c.id} conversation={c} />
              ))}
            </ul>
          )}
        </DropZone>
      </PinnedDnd>
      <NewChatDialog open={open} onClose={() => setOpen(false)} />
    </div>
  )
}

const PINNED_ZONE = 'zone:pinned'
const RECENT_ZONE = 'zone:recent'

interface DndState {
  pinned: Conversation[]
  activeId: UniqueIdentifier | null
  overId: UniqueIdentifier | null
  /** 触屏长按没动就松开：请这一项把菜单打开（每次是新对象） */
  menuRequest: { id: string; x: number; y: number } | null
  move: (id: string, afterId: string | null) => void
  unpin: (id: string) => void
}

const DndStateContext = createContext<DndState | null>(null)

/**
 * 包住「置顶」和下面那一组（「最近」或「频道」）：置顶的项可以拖着换位置，别的项拖进置顶就是置顶，置顶的拖出去就是取消置顶。
 * 下面那一组自己不换位置。鼠标拖动要先移 5px（免得点一下变拖动），触屏长按 300ms，键盘空格拿起、空格放下。
 */
function PinnedDnd({
  teamId,
  all,
  pinned,
  rest,
  children,
}: {
  teamId: string | null
  all: Conversation[]
  pinned: Conversation[]
  rest: Conversation[]
  children: ReactNode
}) {
  const { t } = useTranslation()
  const me = useMe().data
  const members = usePeopleMap(teamId)
  const [activeId, setActiveId] = useState<UniqueIdentifier | null>(null)
  const [overId, setOverId] = useState<UniqueIdentifier | null>(null)
  const [menuRequest, setMenuRequest] = useState<DndState['menuRequest']>(null)
  const [failed, setFailed] = useState(false)
  const timer = useRef<number>(undefined)
  const onError = () => {
    setFailed(true)
    window.clearTimeout(timer.current)
    timer.current = window.setTimeout(() => setFailed(false), 4000)
  }
  useEffect(() => () => window.clearTimeout(timer.current), [])
  const move = useMovePinned(teamId, onError)
  const unpin = useUnpin(teamId, onError)

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 300, tolerance: 5 } }),
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
      // 只有空格拿起：回车要留给链接，照旧打开聊天
      keyboardCodes: { start: ['Space'], cancel: ['Escape'], end: ['Space', 'Enter'] },
    }),
  )

  const pinnedIds = pinned.map((c) => c.id)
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
    const zones = [pinned.length === 0 ? PINNED_ZONE : null, rest.length === 0 ? RECENT_ZONE : null]
    return closestCenter({
      ...args,
      droppableContainers: args.droppableContainers.filter((c) => {
        const id = String(c.id)
        return id.startsWith('zone:') ? zones.includes(id) : true
      }),
    })
  }

  const onDragEnd = ({ active, over, activatorEvent, delta }: DragEndEvent) => {
    setActiveId(null)
    setOverId(null)
    const point = longPressPoint(activatorEvent, delta)
    if (point) setMenuRequest({ id: String(active.id), ...point })
    if (!over || over.id === active.id) return
    const id = String(active.id)
    const overKey = String(over.id)
    const fromPinned = pinnedIds.includes(id)
    const toPinned = overKey === PINNED_ZONE || pinnedIds.includes(overKey)
    if (!toPinned) {
      if (fromPinned) unpin(id)
      return
    }
    if (overKey === PINNED_ZONE) {
      if (!fromPinned) move(id, null)
      return
    }
    if (fromPinned) {
      const next = arrayMove(pinnedIds, pinnedIds.indexOf(id), pinnedIds.indexOf(overKey))
      move(id, next[next.indexOf(id) - 1] ?? null)
      return
    }
    // 从外面拖进来：落在那一项的下半边就放它后面，上半边就放它前面
    const dragged = active.rect.current.translated
    const below = dragged ? dragged.top + dragged.height / 2 > over.rect.top + over.rect.height / 2 : false
    const at = pinnedIds.indexOf(overKey) + (below ? 1 : 0)
    move(id, pinnedIds[at - 1] ?? null)
  }

  const reset = () => {
    setActiveId(null)
    setOverId(null)
  }

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={collision}
      accessibility={{ announcements, screenReaderInstructions: { draggable: t('chat.pinDrag.instructions') } }}
      onDragStart={({ active }) => setActiveId(active.id)}
      onDragOver={({ over }) => setOverId(over?.id ?? null)}
      onDragEnd={onDragEnd}
      onDragCancel={reset}
    >
      <DndStateContext.Provider value={{ pinned, activeId, overId, menuRequest, move, unpin }}>
        <SortableContext items={pinnedIds} strategy={verticalListSortingStrategy}>
          {children}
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
function DropZone({ id, labelledBy, children }: { id: string; labelledBy: string; children: ReactNode }) {
  const { setNodeRef } = useDroppable({ id })
  return (
    <section ref={setNodeRef} aria-labelledby={labelledBy}>
      {children}
    </section>
  )
}

function PinnedSection({ list }: { list: Conversation[] }) {
  const { t } = useTranslation()
  const headingId = useId()
  const dnd = useContext(DndStateContext)
  const { setNodeRef } = useDroppable({ id: PINNED_ZONE })
  // 置顶是空的时候不显示；但正在拖别的项过来，要有个地方可以放
  if (list.length === 0 && dnd?.activeId == null) return null
  return (
    <section ref={setNodeRef} aria-labelledby={headingId}>
      <div className="convo-section-head">
        <h2 id={headingId}>
          <PinIcon width={13} height={13} />
          {t('chat.pinned')}
        </h2>
      </div>
      <ul className={list.length === 0 ? 'convo-drop-empty' : undefined}>
        {list.map((c) => (
          <ConversationItem key={c.id} conversation={c} />
        ))}
      </ul>
    </section>
  )
}

/** pinMark：在名字后面画个图钉（手机「团队」页里置顶的频道和其他频道排在一起，靠它区分） */
export function ConversationItem({ conversation: c, pinMark = false }: { conversation: Conversation; pinMark?: boolean }) {
  const { t } = useTranslation()
  const me = useMe().data
  const members = usePeopleMap(c.teamId)
  const presence = usePresence().data
  const dnd = useContext(DndStateContext)
  const link = useRef<HTMLAnchorElement>(null)
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null)
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({ id: c.id })
  const dragging = dnd?.activeId != null
  // 开始拖就收起菜单；长按没动就松开时，请求来了再打开（在渲染里对比上一次的请求，免得用 effect）
  const request = dnd?.menuRequest ?? null
  const [seen, setSeen] = useState(request)
  if (request !== seen) {
    setSeen(request)
    if (request?.id === c.id) setMenu({ x: request.x, y: request.y })
  } else if (dragging && menu) setMenu(null)
  if (!me) return null
  const title = conversationTitle(c, members, me.id, t)
  const unread = c.unreadCount > 0
  const needsYou = c.mentionCount > 0
  const others = othersIn(c, me.id)
  const online = c.type === 'dm' && others[0] !== undefined && presence?.has(others[0])
  const muted = c.notifyLevel === 'none'

  const index = dnd ? dnd.pinned.findIndex((x) => x.id === c.id) : -1
  // 别的项拖到这一项上面时，这一项上边画一条线，告诉用户会放在它前面
  const dropTarget = dnd?.overId === c.id && dnd.activeId !== c.id && !isDragging
  const openMenu = (e: MouseEvent<HTMLAnchorElement>) => {
    if (!dnd) return
    e.preventDefault()
    // 键盘的菜单键发来的事件没有鼠标位置，就贴着这一项的左下角
    const box = link.current?.getBoundingClientRect()
    const fromKeyboard = e.clientX === 0 && e.clientY === 0 && box
    setMenu(fromKeyboard ? { x: box.left + 12, y: box.bottom } : { x: e.clientX, y: e.clientY })
  }
  const closeMenu = (restoreFocus: boolean) => {
    setMenu(null)
    if (restoreFocus) link.current?.focus()
  }
  const items: ConvoMenuItem[] = !dnd
    ? []
    : c.pinned
      ? [
          { key: 'up', label: t('chat.menuMoveUp'), disabled: index <= 0, onSelect: () => dnd.move(c.id, dnd.pinned[index - 2]?.id ?? null) },
          {
            key: 'down',
            label: t('chat.menuMoveDown'),
            disabled: index < 0 || index >= dnd.pinned.length - 1,
            onSelect: () => dnd.move(c.id, dnd.pinned[index + 1].id),
          },
          { key: 'unpin', label: t('chat.unpin'), onSelect: () => dnd.unpin(c.id) },
        ]
      : [{ key: 'pin', label: t('chat.menuPin'), onSelect: () => dnd.move(c.id, null) }]

  return (
    <li
      ref={setNodeRef}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      className={`${isDragging ? 'is-dragging' : ''}${dropTarget ? ' is-drop-target' : ''}`}
    >
      <NavLink
        ref={(el) => {
          link.current = el
          setActivatorNodeRef(el)
        }}
        to={conversationPath(c)}
        draggable={false}
        {...attributes}
        role={undefined}
        {...listeners}
        onContextMenu={openMenu}
        className={`convo-item${unread ? ' is-unread' : ''}${needsYou ? ' needs-you' : ''}${muted ? ' is-muted' : ''}`}
      >
        <span className="convo-icon">
          {c.type === 'channel' ? (
            c.isPrivate ? <LockIcon /> : <HashIcon />
          ) : (
            <span className="convo-avatar">
              <Avatar name={title} seed={others[0] ?? c.id} size={24} src={conversationAvatar(c, members, me.id)} />
              {c.type === 'dm' && <span className={`presence-dot${online ? ' is-online' : ''}`} aria-hidden="true" />}
            </span>
          )}
        </span>
        <span className="convo-name name-clip" title={title}>
          {title}
          {c.type === 'dm' && <span className="visually-hidden">{t('chat.presenceSuffix', { status: online ? t('chat.online') : t('chat.offline') })}</span>}
        </span>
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
        {needsYou && (
          <span className="convo-mention" title={t('chat.needsYou')}>
            @<span className="visually-hidden">{t('chat.needsYouCount', { count: c.mentionCount })}</span>
          </span>
        )}
        {unread && (
          <span className="convo-badge">
            {c.unreadCount > 99 ? '99+' : c.unreadCount}
            <span className="visually-hidden">{t('chat.unreadSuffix')}</span>
          </span>
        )}
      </NavLink>
      {menu && <ConvoMenu x={menu.x} y={menu.y} label={t('chat.menuLabel')} items={items} onClose={closeMenu} />}
    </li>
  )
}
