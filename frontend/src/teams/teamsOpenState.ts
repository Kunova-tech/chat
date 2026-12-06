import type { Team } from '../api/types'

// 手机「团队」页上哪些团队是展开的，记在这台设备上。浏览器不让用 localStorage（无痕模式等）时就当没记过

const KEY = 'chat:mobile:open-teams'

export function readOpenTeams(): string[] | null {
  try {
    const raw = localStorage.getItem(KEY)
    if (raw === null) return null
    const parsed: unknown = JSON.parse(raw)
    return Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === 'string') : null
  } catch {
    return null
  }
}

export function writeOpenTeams(ids: string[]): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(ids))
  } catch {
    // 存不了就算了，下次按默认展开
  }
}

/**
 * 一开始展开哪些团队：记过就按记的（已经不在的团队去掉）；没记过时只有一个团队就展开它，否则展开有未读的。
 * focus（从频道返回、点了通知）一定展开
 */
export function initialOpen(teams: Team[], unread: Record<string, number>, saved: string[] | null, focus?: string): Set<string> {
  const ids = new Set(teams.map((team) => team.id))
  let open: string[]
  if (saved) open = saved.filter((id) => ids.has(id))
  else if (teams.length === 1) open = [teams[0].id]
  else open = teams.filter((team) => (unread[team.id] ?? 0) > 0).map((team) => team.id)
  if (focus && ids.has(focus) && !open.includes(focus)) open.push(focus)
  return new Set(open)
}
