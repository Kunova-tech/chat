import type { Team } from '../api/types'

// 「团队」里上次看的是哪个团队，记在这台设备上（电脑和手机一样）。浏览器不让用 localStorage（无痕模式等）时就当没记过

const KEY = 'chat:teams:current'

export function readCurrentTeam(): string | null {
  try {
    return localStorage.getItem(KEY)
  } catch {
    return null
  }
}

export function writeCurrentTeam(id: string): void {
  try {
    localStorage.setItem(KEY, id)
  } catch {
    // 存不了就算了，下次打开第一个团队
  }
}

/**
 * 一开始显示哪个团队：地址里的（打开了它的频道、从频道返回、点了通知）优先，其次是上次看的，
 * 都没有（或者已经不在那个团队了）就是第一个
 */
export function pickTeam(teams: Team[], saved: string | null, focus?: string): string | undefined {
  const has = (id: string | null | undefined): id is string => !!id && teams.some((team) => team.id === id)
  if (has(focus)) return focus
  if (has(saved)) return saved
  return teams[0]?.id
}
