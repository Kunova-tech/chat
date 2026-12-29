// 把「我读到哪」报给服务器。没报上（网络断了一下、服务器正好在更新）就过一会儿再报：
// 不然对方一直看不到「已读」，自己别的设备上也还是未读。人已经看过了，离开了这个会话也照样补报
import { ApiError } from '../api/client'
import { markRead } from '../api/conversations'

/** 没报上时隔多久再试，越来越久。都试完了就等重新连上（retryReads） */
const RETRY_MS = [2_000, 5_000, 15_000, 30_000, 60_000]

interface Report {
  seq: number
  tries: number
  /** 补报的（不是看到的那一刻报的） */
  late: boolean
  /** 读的那一刻我显示为离线：补报时已经换回来了，也不能让对方看到「已读」 */
  hidden: boolean
  timer?: number
}

/** 还没报上的：会话 → 读到哪 */
const waiting = new Map<string, Report>()

/** 网络不通、服务器出错或太忙才值得再试；不是成员了、没登录，再试也一样 */
const worthRetrying = (e: unknown) =>
  !(e instanceof ApiError) || e.status === 0 || e.status === 408 || e.status === 429 || e.status >= 500

export function reportRead(conversationId: string, seq: number, hidden = false) {
  void start(conversationId, seq, false, hidden)
}

function start(conversationId: string, seq: number, late: boolean, hidden: boolean) {
  const before = waiting.get(conversationId)
  window.clearTimeout(before?.timer)
  const report: Report = { seq: Math.max(seq, before?.seq ?? 0), tries: 0, late, hidden }
  waiting.set(conversationId, report)
  return send(conversationId, report)
}

/** 报一次。报上了返回 true */
async function send(conversationId: string, report: Report): Promise<boolean> {
  let done = false
  try {
    await markRead(conversationId, report.seq, report.late, report.hidden)
    done = true
  } catch (e) {
    // 等回音的时候又读到了更后面、标为未读了、退出登录了：这一次不管了
    if (waiting.get(conversationId) !== report) return false
    if (worthRetrying(e)) {
      report.late = true
      const wait = RETRY_MS[report.tries++]
      if (wait !== undefined) report.timer = window.setTimeout(() => void send(conversationId, report), wait)
      return false
    }
  }
  if (waiting.get(conversationId) === report) waiting.delete(conversationId)
  return done
}

/** 重新连上了：没报上的马上再报一次。有报上的返回 true（没有等着的、又没报上都是 false） */
export async function retryReads(): Promise<boolean> {
  const done = await Promise.all([...waiting].map(([conversationId, { seq, hidden }]) => start(conversationId, seq, true, hidden)))
  return done.includes(true)
}

/** 标为未读了：还没报上的别再报，不然过一会儿又变成已读。不给会话就全丢（退出登录、换人，不能记到别人头上） */
export function forgetReads(conversationId?: string) {
  for (const id of conversationId === undefined ? [...waiting.keys()] : [conversationId]) {
    window.clearTimeout(waiting.get(id)?.timer)
    waiting.delete(id)
  }
}
