import { create } from 'zustand'
import { readStored, writeStored } from '../lib/storage'
import { COPIED_IMAGE_TTL } from './copiedImage'

// 「刚截的图，要发吗？」：输入框上方的一条（画在 PasteCopiedImage.tsx，从哪来的见 useShotSuggestions.ts）。
// 整个页面只有一条，换到别的聊天也在。图只在这台设备上：不上传、不存下来，点了才放进输入框，不会自己发

/** 拿不到图：剪贴板里已经没有图了 / 浏览器没让读 */
export type ShotProblem = 'none' | 'denied'

export interface ShotSuggestion {
  /** 认得出「还是那一张」：剪贴板变化的号码、相册里的 id。处理过的只记这个。认不出是 null */
  id: string | null
  /** 什么时候截的（Date.now()），两分钟后不再问 */
  at: number
  /** 缩略图地址（blob: 或 data:）；还没让读剪贴板时没有，画一个图标 */
  thumb: string | null
  /** 图已经在手里了：之后剪贴板换成别的，点它还是这一张。false 是点了才去剪贴板里读 */
  kept: boolean
  load: () => Promise<File | ShotProblem>
}

interface ShotSuggestionState {
  shot: ShotSuggestion | null
  /** 上一次处理掉的时间：比它更早截的（安卓「+」里刚选走的那张，这一条还没来得及问）不再问 */
  droppedAt: number
  /**
   * 来了一张，开始准备（读出来、做缩略图要一会儿）。准备好了拿返回的号码去 offer；
   * 这期间又来了新的，或者自己往输入框里放了图，号码就作废，不会晚一步再冒出来
   */
  begin: () => number
  offer: (turn: number, shot: ShotSuggestion) => void
  /** 处理过了（点了、点了 ×、自己往输入框里放了图）：收掉，记下这一张，刷新、换个标签页也不再问 */
  drop: () => void
  /** 只是收掉（剪贴板换成别的了、关了开关、退出登录） */
  clear: () => void
  /** 回到页面时再看一次：页面在后台计时器会慢，过了两分钟的、在别的标签页处理过的收掉 */
  refresh: () => void
}

let turn = 0
let timer = 0

const expired = (shot: ShotSuggestion) => Date.now() - shot.at >= COPIED_IMAGE_TTL
const release = (shot: ShotSuggestion | null) => {
  if (shot?.thumb?.startsWith('blob:')) URL.revokeObjectURL(shot.thumb)
}

export const useShotSuggestion = create<ShotSuggestionState>()((set, get) => {
  const show = (next: ShotSuggestion | null) => {
    window.clearTimeout(timer)
    const old = get().shot
    if (old === null && next === null) return
    release(old)
    set({ shot: next })
    if (next) timer = window.setTimeout(() => show(null), next.at + COPIED_IMAGE_TTL - Date.now())
  }
  return {
    shot: null,
    droppedAt: 0,
    begin: () => ++turn,
    offer: (mine, shot) => {
      if (mine !== turn || expired(shot) || shot.at < get().droppedAt) release(shot)
      else show(shot)
    },
    drop: () => {
      turn++
      set({ droppedAt: Date.now() })
      const id = get().shot?.id
      if (id) markShotHandled(id)
      show(null)
    },
    clear: () => {
      turn++
      show(null)
    },
    // 不动号码：回来时新的一张可能正在读
    refresh: () => {
      const { shot } = get()
      if (shot && (expired(shot) || (shot.id !== null && shotHandled(shot.id)))) show(null)
    },
  }
})

/** 点了以后在等图：这一条还算不算数。被处理掉、换成别的了就不算；只是等过了两分钟，照样算 */
export const shotStands = (shot: ShotSuggestion) => useShotSuggestion.getState().shot === shot || expired(shot)

// 处理过的几张（只有号码，没有图）。存着，刷新、重开以后也不再问；留最近几个就够，两分钟后本来就不问了
const HANDLED_KEY = 'chat:shots-handled'
const KEEP_HANDLED = 20

function handledIds(): unknown[] {
  try {
    const list: unknown = JSON.parse(readStored(HANDLED_KEY) ?? '[]')
    return Array.isArray(list) ? list : []
  } catch {
    return []
  }
}

export const shotHandled = (id: string) => handledIds().includes(id)

export function markShotHandled(id: string) {
  writeStored(HANDLED_KEY, JSON.stringify([...handledIds().filter((known) => known !== id), id].slice(-KEEP_HANDLED)))
}
