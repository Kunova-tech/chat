import { useSyncExternalStore } from 'react'

// 看视频全屏时横拍的会转成横屏（手机浏览器里网页自己锁、App 里外壳转）：屏幕一下变宽，过了 760px，
// 界面会从手机外框换成电脑的样子，看视频的界面跟着整个重建，全屏也就退出了。所以全屏时、和退出后转回来的这一会儿，
// 按宽窄决定的东西都保持全屏前的样子（全屏的视频盖着整个屏幕，下面是什么样子也看不到）
const SETTLE_MS = 1500

/** 每个条件最后一次「没在全屏」时的结果 */
const before = new Map<string, boolean>()
let settleUntil = 0
const waiting = new Set<() => void>()

function frozen() {
  return (typeof document !== 'undefined' && !!document.fullscreenElement) || Date.now() < settleUntil
}

if (typeof document !== 'undefined') {
  document.addEventListener('fullscreenchange', () => {
    if (document.fullscreenElement) return
    // 退出了：等屏幕转回来再按宽窄换
    settleUntil = Date.now() + SETTLE_MS
    window.setTimeout(() => {
      for (const notify of waiting) notify()
    }, SETTLE_MS + 50)
  })
}

// 每次渲染都要读一次：window.matchMedia 每次都重新解析条件、建对象，列表里每一行都读（拖动排序时一帧几十次），
// 建一次留着用（.matches 是活的，跟着屏幕变）。测试里会换掉 matchMedia，换了就重新建
const lists = new Map<string, MediaQueryList>()
let listsFor: typeof window.matchMedia | undefined

function mediaList(query: string) {
  if (listsFor !== window.matchMedia) {
    lists.clear()
    listsFor = window.matchMedia
  }
  let list = lists.get(query)
  if (!list) lists.set(query, (list = window.matchMedia(query)))
  return list
}

/** 这一刻条件成不成立（不跟着变，画的时候、点的时候问一下用） */
export const mediaMatches = (query: string) => mediaList(query).matches

function read(query: string) {
  const now = mediaList(query).matches
  if (frozen() && before.has(query)) return before.get(query)!
  before.set(query, now)
  return now
}

export function useMediaQuery(query: string) {
  return useSyncExternalStore(
    (onChange) => {
      const list = window.matchMedia(query)
      list.addEventListener('change', onChange)
      waiting.add(onChange)
      return () => {
        list.removeEventListener('change', onChange)
        waiting.delete(onChange)
      }
    },
    () => read(query),
    () => false,
  )
}

/**
 * 手机：屏幕窄（≤ 760px），或者是触屏、又很矮（≤ 500px，就是手机横过来）。只看宽度的话手机一横过来就超过 760px，
 * 整个 App 换成电脑的样子（竖栏、两栏），竖回来又换回去，乱跳。平板横过来高度在 600 以上，照旧是电脑的样子。
 * CSS 里的 @media 和这里写一样的条件（手机：这一句；电脑：(min-width: 761px) 且不是又矮又触屏）
 */
export const MOBILE = '(max-width: 760px), (pointer: coarse) and (max-height: 500px)'
