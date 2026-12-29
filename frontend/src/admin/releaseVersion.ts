import type { ReleaseLevel } from '../api/releases'

/**
 * 下一版的版本号「大版本.功能.修复」：大改版加第一段，新功能加第二段，小修复加第三段，后面的归零。
 * 还没发过就是 1.0.0。后端 ReleaseVersion.java 照着算，两边一起改
 */
export function nextVersion(latest: string | undefined, level: ReleaseLevel) {
  if (!latest) return '1.0.0'
  const [major, minor, patch] = latest.split('.').map(Number)
  if (level === 'big') return `${major + 1}.0.0`
  if (level === 'feature') return `${major}.${minor + 1}.0`
  return `${major}.${minor}.${patch + 1}`
}
