// 手机上长按拖动聊天、频道（置顶和「最近」/「频道」之间、组里换位置）。电脑上的鼠标、键盘还是 dnd-kit（ConversationList 的 PinnedDnd）。
//
// 2026-12 重做（用户反馈手机上拖着「乱放」、离手指很远、不流畅），和 dnd-kit 那套的区别：
// - 浮着的那份按手指在屏幕上的位置画（position: fixed），不按「手指从起点挪了多远」：拖动中列表变高、页面滚动、iPhone 回弹，都不会让它离开手指；
// - 会落下的地方是列表里真的一个空位（<li data-drag-slot>），置顶的方块一行四个也是格子自己排，不再自己算该往下推多少（以前会把方块推到「最近」的标题上）；
// - 浮着的那份在置顶上方画成方块、在下面画成一行，看得出放下后的样子；别的项换位置时 160ms 滑过去（FLIP）；
// - 手指每动一下只挪浮着的那份（一帧一次），只有空位换地方时才重画列表。
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type RefObject } from 'react'
import { flushSync } from 'react-dom'
import { swallowNextClick } from './swallowClick'

export type DragList = 'pinned' | 'rest'

/** 落在哪一组、去掉拿着的这一项以后的第几个 */
export interface DragSpot {
  list: DragList
  index: number
}

export interface PhoneDrag {
  id: string
  from: DragList
  to: DragSpot
  /** 浮着的那份画成置顶方块（手机聊天首页、在置顶区上方时） */
  tile: boolean
  /** 空位多高：和那一组的一项一样高 */
  slotHeight: number
  /** 浮着的那份多宽 */
  width: number
}

export interface PhoneDragOptions {
  enabled: boolean
  /** 包住置顶和下面那一组的元素：在它里面找项、空位、组 */
  area: HTMLElement | null
  ghost: RefObject<HTMLElement | null>
  pinnedIds: string[]
  restIds: string[]
  /** 置顶是一排方块（手机聊天首页）：方块左右分前后 */
  tiles: boolean
  /** 下面那一组的项能拖着换位置吗（「最近」在筛选时不能） */
  restReorder: boolean
  /** 置顶的拖下去会落在第几个；null：落在手指的位置（手动排过顺序时） */
  unpinnedAt: (id: string) => number | null
  onPickUp: (id: string) => void
  onDrop: (id: string, from: DragList, to: DragSpot) => void
  onLongPress: (id: string, x: number, y: number) => void
  onEnd: () => void
}

/** 长按多久拿起 */
export const HOLD_MS = 300
/** 拿起前手指动了这么多就算在滑列表，不拿了 */
export const SLOP = 8
/** 拖到离列表上下边这么近，列表自己慢慢滚 */
const EDGE = 64
const MAX_SCROLL = 14
const FLIP_MS = 160
const SETTLE_MS = 150

interface Session {
  id: string
  from: DragList
  li: HTMLElement
  start: { x: number; y: number }
  finger: { x: number; y: number }
  moved: number
  picked: boolean
  timer: number
  /** 手指按在那一项的什么位置（比例），换成方块后也按这个比例对着手指 */
  grab: { fx: number; fy: number }
  scroller: HTMLElement | null
  originHeight: number
  originWidth: number
}

/**
 * 正拖着的是哪一项、落点在哪。放在列表组件外面：换落点时只有两组列表和浮着的那份重画，
 * 每一项只关心「拖的是不是我」，拿起、放下时各重画一次（以前每换一次落点所有项都重画，慢手机上那一帧要 20ms 以上）
 */
export interface PhoneDragStore {
  get: () => PhoneDrag | null
  subscribe: (listener: () => void) => () => void
}

function dragStore() {
  let value: PhoneDrag | null = null
  const listeners = new Set<() => void>()
  return {
    get: () => value,
    set: (next: PhoneDrag | null) => {
      value = next
      for (const l of listeners) l()
    },
    subscribe: (listener: () => void) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
  }
}

const noStore: PhoneDragStore = { get: () => null, subscribe: () => () => {} }

/** 整个拖动状态（两组列表、浮着的那份用） */
export function usePhoneDragState(store: PhoneDragStore | null | undefined) {
  const s = store ?? noStore
  return useSyncExternalStore(s.subscribe, s.get)
}

/** 拖的是不是这一项（每一项用：换落点时不重画） */
export function useIsPhoneDragged(store: PhoneDragStore | null | undefined, id: string) {
  const s = store ?? noStore
  return useSyncExternalStore(s.subscribe, () => s.get()?.id === id)
}

export function usePhoneDrag(options: PhoneDragOptions): PhoneDragStore {
  const [store] = useState(dragStore)
  const opts = useRef(options)
  useLayoutEffect(() => {
    opts.current = options
  })
  const { enabled, area: areaEl } = options

  useEffect(() => {
    const root = areaEl
    if (!enabled || !root) return
    const area: HTMLElement = root
    let session: Session | null = null
    let current: PhoneDrag | null = null
    let raf = 0
    let settleTimer = 0

    const set = (next: PhoneDrag | null) => {
      current = next
      flushSync(() => store.set(next))
    }

    const listOf = (name: DragList) => area.querySelector<HTMLElement>(`[data-drag-list="${name}"]`)
    const itemsOf = (ul: HTMLElement | null) =>
      ul ? [...ul.children].filter((el): el is HTMLElement => el instanceof HTMLElement && !!el.dataset.dragId) : []
    const flipEls = () => [...area.querySelectorAll<HTMLElement>('[data-drag-id], [data-drag-slot], [data-drag-flip]')]

    /** 那一组一项多高（拿起的那组就是它自己的高度） */
    const heightFor = (s: Session, list: DragList) => {
      if (list === s.from) return s.originHeight
      const other = itemsOf(listOf(list)).find((el) => el.dataset.dragId !== s.id)
      return other?.offsetHeight ?? (list === 'pinned' && opts.current.tiles ? 96 : 60)
    }
    const widthFor = (s: Session, tile: boolean) => {
      if (tile === (s.from === 'pinned' && opts.current.tiles)) return s.originWidth
      const pinnedItem = itemsOf(listOf('pinned')).find((el) => el.dataset.dragId !== s.id)
      if (tile) {
        if (pinnedItem) return pinnedItem.offsetWidth
        // 置顶还是空的：按一行四个、间隔 8px 算
        const rest = listOf('rest')
        return rest ? (rest.clientWidth - 24) / 4 : s.originWidth
      }
      return listOf('rest')?.clientWidth ?? s.originWidth
    }

    /** 手指下面是第几个：一列里看过了几项的中线；方块格子里看过了几行、同一行里过了几个方块的中线 */
    const indexIn = (ul: HTMLElement, id: string, x: number, y: number, grid: boolean) => {
      const base = ul.getBoundingClientRect()
      let n = 0
      for (const li of itemsOf(ul)) {
        if (li.dataset.dragId === id) continue
        // 用排版的位置（offsetTop），不用 getBoundingClientRect：别的项正在滑过去时，画出来的位置还在半路
        const top = base.top + ul.clientTop + li.offsetTop
        const left = base.left + ul.clientLeft + li.offsetLeft
        if (grid ? y > top + li.offsetHeight || (y >= top && x > left + li.offsetWidth / 2) : y > top + li.offsetHeight / 2) n++
      }
      return n
    }

    const spotFor = (s: Session): DragSpot => {
      const o = opts.current
      const { x, y } = s.finger
      const pinnedUl = listOf('pinned')
      const box = area.querySelector<HTMLElement>('[data-drag-drop="pinned"]')
      let list: DragList = 'rest'
      if (pinnedUl) {
        const bottom = pinnedUl.getBoundingClientRect().bottom
        const zone = area.querySelector<HTMLElement>('[data-drag-zone="rest"]')
        const top = zone ? Math.max(bottom, zone.getBoundingClientRect().top) : bottom
        // 置顶和下面那组中间（「最近」的标题）一分为二
        if (y < (bottom + top) / 2) list = 'pinned'
      } else if (box && y < box.getBoundingClientRect().bottom + 12) list = 'pinned'
      if (list === 'pinned') return { list, index: pinnedUl ? indexIn(pinnedUl, s.id, x, y, o.tiles) : 0 }
      const origin = o.restIds.indexOf(s.id)
      if (s.from === 'rest' && !o.restReorder) return { list, index: Math.max(0, origin) }
      if (s.from === 'pinned') {
        const at = o.unpinnedAt(s.id)
        if (at != null) return { list, index: at }
      }
      const restUl = listOf('rest')
      return { list, index: restUl ? indexIn(restUl, s.id, x, y, false) : 0 }
    }

    /**
     * 换落点：先记下每一项画在哪（还在滑的算半路的位置），换完让它们从那里滑到新位置。
     * 用 Web Animations：一次读完所有位置、不改行内样式，不会每一项都逼浏览器重新排一遍版（慢手机上换落点那一帧卡的原因）
     */
    const moveTo = (s: Session, to: DragSpot) => {
      if (!current) return
      const els = flipEls()
      const before = new Map(els.map((el) => [el, el.getBoundingClientRect()] as const))
      for (const el of els) for (const a of el.getAnimations()) a.cancel()
      const tile = opts.current.tiles && to.list === 'pinned'
      set({ ...current, to, tile, slotHeight: heightFor(s, to.list), width: widthFor(s, tile) })
      const after = flipEls()
      const rects = after.map((el) => el.getBoundingClientRect())
      after.forEach((el, i) => {
        const was = before.get(el)
        if (!was) return
        const dx = was.left - rects[i].left
        const dy = was.top - rects[i].top
        if (Math.abs(dx) + Math.abs(dy) < 1) return
        el.animate([{ transform: `translate(${dx}px, ${dy}px)` }, { transform: 'none' }], { duration: FLIP_MS, easing: 'ease' })
      })
    }

    const placeGhost = (s: Session) => {
      const ghost = opts.current.ghost.current
      if (!ghost) return
      const w = ghost.offsetWidth
      const h = ghost.offsetHeight
      // 方块跟着手指左右走（比一行窄得多，横向按比例会离手指太偏，夹在中间一段）；
      // 一行只会上下换位置：左右贴着那一组列表，不跟手指（不然从方块拖下来时一行会伸出屏幕）
      const list = current && !current.tile ? listOf(current.to.list) : null
      const x = list ? list.getBoundingClientRect().left : s.finger.x - Math.min(0.8, Math.max(0.2, s.grab.fx)) * w
      ghost.style.transform = `translate3d(${x}px, ${s.finger.y - s.grab.fy * h}px, 0) scale(1.03)`
    }

    const autoScroll = (s: Session) => {
      const el = s.scroller
      if (!el) return
      const box = el.getBoundingClientRect()
      const y = s.finger.y
      const speed =
        y < box.top + EDGE ? -MAX_SCROLL * Math.min(1, (box.top + EDGE - y) / EDGE) : y > box.bottom - EDGE ? MAX_SCROLL * Math.min(1, (y - box.bottom + EDGE) / EDGE) : 0
      if (speed) el.scrollTop += speed
    }

    const frame = () => {
      const s = session
      if (!s?.picked || !current) return
      autoScroll(s)
      const to = spotFor(s)
      if (to.list !== current.to.list || to.index !== current.to.index) moveTo(s, to)
      placeGhost(s)
      raf = requestAnimationFrame(frame)
    }

    const clearFlip = () => {
      for (const el of flipEls()) for (const a of el.getAnimations()) a.cancel()
    }

    const stopListening = () => {
      window.clearTimeout(session?.timer)
      window.removeEventListener('touchmove', onMove)
      window.removeEventListener('touchend', onEnd)
      window.removeEventListener('touchcancel', onEnd)
      session?.scroller?.removeEventListener('scroll', onScroll)
    }

    const pickUp = () => {
      const s = session
      if (!s || !s.li.isConnected) return
      s.picked = true
      const box = s.li.getBoundingClientRect()
      s.grab = { fx: (s.start.x - box.left) / box.width, fy: (s.start.y - box.top) / box.height }
      s.originHeight = s.li.offsetHeight
      s.originWidth = s.li.offsetWidth
      const ids = s.from === 'pinned' ? opts.current.pinnedIds : opts.current.restIds
      // 一开始空位就在它原来的地方：列表一点不动
      set({
        id: s.id,
        from: s.from,
        to: { list: s.from, index: Math.max(0, ids.indexOf(s.id)) },
        tile: opts.current.tiles && s.from === 'pinned',
        slotHeight: s.originHeight,
        width: s.originWidth,
      })
      placeGhost(s)
      opts.current.onPickUp(s.id)
      raf = requestAnimationFrame(frame)
    }

    const finish = (commit: boolean) => {
      const done = current
      clearFlip()
      session = null
      // 落位和拿掉浮着的那份放在同一次重画里：中间不会有一帧它回到原处（跳闪）
      flushSync(() => {
        if (commit && done) opts.current.onDrop(done.id, done.from, done.to)
        current = null
        store.set(null)
      })
      opts.current.onEnd()
    }

    function onMove(e: TouchEvent) {
      const s = session
      const touch = e.touches[0]
      if (!s || !touch) return
      s.finger = { x: touch.clientX, y: touch.clientY }
      s.moved = Math.max(s.moved, Math.hypot(touch.clientX - s.start.x, touch.clientY - s.start.y))
      if (s.picked) {
        // 拿起来以后手指的移动都归拖动，页面不跟着滚
        if (e.cancelable) e.preventDefault()
        return
      }
      // 还没拿起就动了：是在滑列表，不拿了
      if (s.moved > SLOP) {
        stopListening()
        session = null
      }
    }

    function onScroll() {
      // 还没拿起列表就滚了（惯性、别的手势）：不拿了
      if (session && !session.picked) {
        stopListening()
        session = null
      }
    }

    function onEnd(e: TouchEvent) {
      const s = session
      if (!s) return
      // 还有别的手指按着：等全部松开
      if (e.type === 'touchend' && e.touches.length > 0) return
      stopListening()
      cancelAnimationFrame(raf)
      if (!s.picked) {
        session = null
        return
      }
      swallowNextClick(e)
      // 长按没动就松开：不是拖，打开菜单
      if (s.moved <= SLOP) {
        finish(false)
        opts.current.onLongPress(s.id, s.start.x, s.start.y)
        return
      }
      const commit = e.type === 'touchend'
      if (!commit && current) moveTo(s, { list: s.from, index: Math.max(0, (s.from === 'pinned' ? opts.current.pinnedIds : opts.current.restIds).indexOf(s.id)) })
      // 浮着的那份滑进空位，再落位
      const ghost = opts.current.ghost.current
      const slot = area.querySelector<HTMLElement>('[data-drag-slot]')
      const target = slot ?? area.querySelector<HTMLElement>('[data-drag-drop="pinned"]')
      if (ghost && target) {
        ghost.classList.add('is-settling')
        const r = target.getBoundingClientRect()
        ghost.style.transition = `transform ${SETTLE_MS}ms ease, opacity ${SETTLE_MS}ms ease`
        ghost.style.transform = `translate3d(${r.left}px, ${r.top}px, 0)`
        if (!slot) ghost.style.opacity = '0'
      }
      settleTimer = window.setTimeout(() => finish(commit), ghost && target ? SETTLE_MS : 0)
    }

    const onStart = (e: TouchEvent) => {
      if (session || current || e.touches.length !== 1) return
      const target = e.target instanceof Element ? e.target : null
      // 只认这一项自己的链接（频道下面挂着的话题、收起话题的箭头不算）
      const link = target?.closest('a.convo-item')
      const li = link?.parentElement
      if (!(li instanceof HTMLElement) || !li.dataset.dragId || !area.contains(li)) return
      const id = li.dataset.dragId
      const from: DragList | null = opts.current.pinnedIds.includes(id) ? 'pinned' : opts.current.restIds.includes(id) ? 'rest' : null
      if (!from) return
      const touch = e.touches[0]
      const point = { x: touch.clientX, y: touch.clientY }
      session = {
        id,
        from,
        li,
        start: point,
        finger: point,
        moved: 0,
        picked: false,
        timer: window.setTimeout(pickUp, HOLD_MS),
        grab: { fx: 0.5, fy: 0.5 },
        scroller: scrollParent(li),
        originHeight: 0,
        originWidth: 0,
      }
      // touchmove 一开始就挂成「可以拦」的：iPhone 上手势中途才挂的拦不住页面滚动
      window.addEventListener('touchmove', onMove, { passive: false })
      window.addEventListener('touchend', onEnd)
      window.addEventListener('touchcancel', onEnd)
      session.scroller?.addEventListener('scroll', onScroll, { passive: true })
    }

    // 长按时系统的菜单（安卓 Chrome 的链接菜单、电脑浏览器的右键菜单）不要：长按没动松开时打开我们自己的
    const onContextMenu = (e: Event) => {
      if (!session) return
      e.preventDefault()
      e.stopPropagation()
    }

    area.addEventListener('touchstart', onStart, { passive: true })
    area.addEventListener('contextmenu', onContextMenu, true)
    return () => {
      area.removeEventListener('touchstart', onStart)
      area.removeEventListener('contextmenu', onContextMenu, true)
      stopListening()
      cancelAnimationFrame(raf)
      window.clearTimeout(settleTimer)
      if (current) {
        clearFlip()
        current = null
        store.set(null)
        opts.current.onEnd()
      }
      session = null
    }
  }, [enabled, areaEl, store])

  return store
}

/** 往上找会滚动的那一层（手机外框里是 .app-main） */
function scrollParent(el: HTMLElement): HTMLElement | null {
  for (let p = el.parentElement; p; p = p.parentElement) {
    const { overflowY } = getComputedStyle(p)
    if ((overflowY === 'auto' || overflowY === 'scroll') && p.scrollHeight > p.clientHeight) return p
  }
  return document.scrollingElement instanceof HTMLElement ? document.scrollingElement : null
}

/** 把空位插进一组里：拿着的那一项留在原处（藏起来，手指的事件还要发给它），空位插在去掉它以后的第 index 个 */
export function withSlot<T extends { id: string }, N>(
  list: T[],
  drag: PhoneDrag | null,
  name: DragList,
  render: (item: T) => N,
  slot: () => N,
): N[] {
  const at = drag && drag.to.list === name ? drag.to.index : -1
  const out: N[] = []
  let seen = 0
  for (const item of list) {
    if (item.id === drag?.id) {
      out.push(render(item))
      continue
    }
    if (seen === at) out.push(slot())
    out.push(render(item))
    seen++
  }
  if (at >= seen) out.push(slot())
  return out
}
