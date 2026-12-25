import { useState } from 'react'
import { QUICK_EMOJI, type Message } from '../api/types'
import { useRecentEmoji } from './recentEmoji'

// 点表情那一排（6 个）：放过的排在最左边，刚放的在第一个（像 WhatsApp），没放过的用默认的补在后面。
// 从「+」的表情库里搜出来的、点别人的标签跟着放的都算；打字时插入的不算（那些在表情面板的「最近用过」里）。只记在这台设备上。
// 已经在左边 3 格里的再放一次不挪：常用的那几个不会每次换位置，不容易点错。👍❤️😆 一直都在，不会被挤出去
const KEY = 'chat:quick-emoji'
const ALWAYS: readonly string[] = QUICK_EMOJI.slice(0, 3)
/** 左边这几格是「刚放过的」 */
const LEFT = 3

/** 从最右边往左找，能让出来的那一格（👍❤️😆 不让） */
function spare(row: readonly string[]) {
  for (let i = row.length - 1; i >= 0; i--) if (!ALWAYS.includes(row[i])) return i
  return -1
}

/** 放了一个：排到最左边，挤掉最右边那个 */
function put(row: readonly string[], emoji: string): string[] {
  if (row.slice(0, LEFT).includes(emoji)) return [...row]
  const drop = row.includes(emoji) ? row.indexOf(emoji) : spare(row)
  return [emoji, ...row.filter((_, i) => i !== drop)]
}

const isEmoji = (e: unknown): e is string => typeof e === 'string' && e.length > 0 && e.length <= 16

/** 正好 6 个、不重复、👍❤️😆 都在 */
const whole = (row: readonly string[]) =>
  row.length === QUICK_EMOJI.length && new Set(row).size === row.length && ALWAYS.every((e) => row.includes(e))

function load(): string[] {
  const fresh: string[] = [...QUICK_EMOJI]
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? 'null') as { row?: unknown; used?: unknown } | null
    if (Array.isArray(saved?.row)) {
      const row = saved.row.filter(isEmoji)
      return whole(row) ? row : fresh
    }
    // 2026-12-25 以前的记法：左边 3 个固定，后 3 格是放过的（used，最近的在前）。还是那 6 个，只把放过的挪到左边。
    // 默认的 😮😢😡 没放过也在 used 里，垫在最后；排在自己选的前面的，就是真放过的
    if (Array.isArray(saved?.used)) {
      const used = saved.used.filter(isEmoji)
      const placed = used.slice(0, used.map((e) => fresh.includes(e)).lastIndexOf(false) + 1)
      const row = [...placed, ...fresh.filter((e) => !placed.includes(e) && (ALWAYS.includes(e) || used.includes(e)))]
      return whole(row) ? row : fresh
    }
  } catch {
    // 读不了、存坏了就用原来的 6 个
  }
  return fresh
}

let row = load()
/** 存不下（私密窗口）时只在内存里记，不再从本机读 */
let stored = true

if (typeof window !== 'undefined') {
  // 别的窗口、标签页里放了：这里也跟着换
  window.addEventListener('storage', (e) => {
    if (e.key === KEY) row = load()
  })
}

/** 在消息上放了一个表情（去掉的不算）：表情面板的「最近用过」和那一排都记下来，下次直接点 */
export function rememberReaction(emoji: string) {
  useRecentEmoji.getState().use(emoji)
  // 先读最新的再放：别的窗口刚记的不冲掉
  row = put(stored ? load() : row, emoji)
  try {
    localStorage.setItem(KEY, JSON.stringify({ row }))
    stored = true
  } catch {
    stored = false
  }
}

/** 重新从本机读（测试里清掉记录用） */
export function reloadQuickEmoji() {
  row = load()
}

/**
 * 这条消息上那一排（最左边 count 个）。when 没变就一直是这几个：开着的时候不能重排，不然刚点的跑到最左边，
 * 手指、鼠标底下就换成了别的，再点一下（想去掉）就点错。我放的那个占了一格，去掉以后那一格也不换。
 * 收起来再打开（when 变了）才是新的顺序
 */
export function useQuickRow(when: unknown, message: Pick<Message, 'reactions'> | undefined, meId: string | undefined,
  count: number = QUICK_EMOJI.length): readonly string[] {
  const [shown, setShown] = useState<{ when: unknown; row: readonly string[] }>(() => ({ when, row: row.slice(0, count) }))
  const reopened = !Object.is(shown.when, when)
  const before = reopened ? row.slice(0, count) : shown.row
  const now = message ? quickEmojiFor(message, meId, before) : before
  if (reopened || now !== before) setShown({ when, row: now })
  return now
}

/**
 * 这条消息上那一排表情。我在这条上放的不在里面时（很久以前放的、在别的设备上放的），占掉一格，
 * 再打开就看得到自己放的是哪个，点一下就能去掉。总数不变，手机上才放得下
 */
export function quickEmojiFor(message: Pick<Message, 'reactions'>, meId: string | undefined, shown: readonly string[] = row): readonly string[] {
  if (!meId) return shown
  // 每人每条消息只留一个表情（服务器换掉旧的），所以最多一个
  const mine = message.reactions.find((r) => r.userIds.includes(meId) && !shown.includes(r.emoji))
  if (!mine) return shown
  const at = spare(shown)
  return shown.map((e, i) => (i === (at < 0 ? shown.length - 1 : at) ? mine.emoji : e))
}
