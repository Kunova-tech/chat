import { QUICK_EMOJI, type Message } from '../api/types'

// 点表情那一排：前 3 个固定，后 3 格留给最近放过的（从「+」的表情库里搜出来的也算）。
// 只记点在消息上的，打字时插入的不算（那些在表情面板的「最近用过」里）。只记在这台设备上。
// 新的换掉后 3 格里最久没用的那个，占它的位置，别的不动：点惯了的地方不会变来变去
const KEY = 'chat:quick-emoji'
const FIXED = QUICK_EMOJI.slice(0, 3) as readonly string[]
const DEFAULTS = QUICK_EMOJI.slice(3) as readonly string[]

/** slots：后 3 格从左到右；used：同样 3 个，最近用过的在前 */
interface Recent {
  slots: string[]
  used: string[]
}

function load(): Recent {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Partial<Recent> | null
    const { slots, used } = saved ?? {}
    if (
      Array.isArray(slots) && Array.isArray(used) && slots.length === DEFAULTS.length && used.length === DEFAULTS.length &&
      new Set(slots).size === DEFAULTS.length && slots.every((e) => typeof e === 'string' && e.length > 0 && e.length <= 16 && !FIXED.includes(e) && used.includes(e))
    ) return { slots, used }
  } catch {
    // 读不了、存坏了就用原来的 6 个
  }
  return { slots: [...DEFAULTS], used: [...DEFAULTS] }
}

let recent = load()

/** 刚在消息上放了一个表情：记下来，下次在那一排里直接点 */
export function rememberReaction(emoji: string) {
  if (FIXED.includes(emoji)) return
  const { slots, used } = recent
  if (slots.includes(emoji)) {
    recent = { slots, used: [emoji, ...used.filter((e) => e !== emoji)] }
  } else {
    const oldest = used[used.length - 1]
    recent = { slots: slots.map((e) => (e === oldest ? emoji : e)), used: [emoji, ...used.slice(0, -1)] }
  }
  try {
    localStorage.setItem(KEY, JSON.stringify(recent))
  } catch {
    // 存不下就只在内存里
  }
}

/** 重新从本机读（测试里清掉记录用） */
export function reloadQuickEmoji() {
  recent = load()
}

/**
 * 这条消息上那一排表情：固定的加最近放过的。我在这条上放的不在里面时（很久以前放的、在别的设备上放的），
 * 占掉最后一格，再打开就看得到自己放的是哪个，点一下就能去掉。总数不变，手机上才放得下。
 * 画的时候现读，不订阅：每条消息都有这个组件，换一个表情不用几千条一起重画；工具栏、菜单打开时本来就会重画
 */
export function quickEmojiFor(message: Pick<Message, 'reactions'>, meId: string | undefined): string[] {
  const quick = [...FIXED, ...recent.slots]
  if (!meId) return quick
  // 每人每条消息只留一个表情（服务器换掉旧的），所以最多一个
  const mine = message.reactions.find((r) => r.userIds.includes(meId) && !quick.includes(r.emoji))
  return mine ? [...quick.slice(0, -1), mine.emoji] : quick
}
