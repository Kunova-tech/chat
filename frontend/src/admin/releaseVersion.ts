import type { ReleaseTag } from '../api/releases'

/**
 * 下一版的版本号「大版本.功能.修复」：大改版加第一段，有「新增」加第二段，只有优化、修复加第三段，后面的归零。
 * 还没发过就是 1.0.0。后端 ReleaseVersion.java 照着算，两边一起改
 */
export function nextVersion(latest: string | undefined, tags: ReleaseTag[], big: boolean) {
  if (!latest) return { version: '1.0.0', why: 'first' as const }
  const [major, minor, patch] = latest.split('.').map(Number)
  if (big) return { version: `${major + 1}.0.0`, why: 'big' as const }
  if (tags.includes('new')) return { version: `${major}.${minor + 1}.0`, why: 'feature' as const }
  return { version: `${major}.${minor}.${patch + 1}`, why: 'fix' as const }
}
