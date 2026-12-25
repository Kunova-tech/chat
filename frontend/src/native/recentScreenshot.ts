// 安卓 App：相册里有没有刚截的图。安卓的截图不进剪贴板，只存进相册，靠文件名认（文件名里就有时间）
import { native, type GalleryItem } from './bridge'

/** 看最新的几项：截图后面可能又拍了照、录了像 */
const LOOK_AT = 8

/**
 * 截图的文件名里写着什么时候截的（手机的时间），不像截图的给 null。各家手机的写法：
 * Screenshot_20261225_154512_Chrome.jpg、Screenshot_20261225-154512.png、Screenshot_2026-12-25-15-45-12-123_com.app.jpg、
 * Screenshot_20261225154512.jpg，也有 Screen_Shot、ScreenShot、截屏、截图开头的
 */
export function screenshotTime(name: string): number | null {
  const rest = /^(?:screen[ _-]?shot|截屏|截图)(.*)$/i.exec(name)?.[1]
  if (rest === undefined) return null
  const digits = rest.replace(/\D/g, '')
  if (digits.length < 14) return null
  const [year, month, day, hour, minute, second] = [[0, 4], [4, 6], [6, 8], [8, 10], [10, 12], [12, 14]]
    .map(([from, to]) => Number(digits.slice(from, to)))
  const date = new Date(year, month - 1, day, hour, minute, second)
  // 13 月、25 点这种 Date 会自己往后进位，对不上就不是时间
  const real = date.getFullYear() === year && date.getMonth() === month - 1 && date.getDate() === day
    && date.getHours() === hour && date.getMinutes() === minute && date.getSeconds() === second
  return real ? date.getTime() : null
}

/**
 * 相册里最新的一张刚截的图（within 毫秒以内）和截的时间，没有给 null。
 * 只有已经给了「全部照片」的权限才看：不为这个去弹权限，只给了选定照片的也看不到新截的
 */
export async function recentScreenshot(within: number): Promise<{ item: GalleryItem; at: number } | null> {
  if (!native?.galleryAccess || !native.listGallery) return null
  try {
    if ((await native.galleryAccess()).access !== 'full') return null
    const { items } = await native.listGallery({ offset: 0, limit: LOOK_AT })
    const now = Date.now()
    for (const item of items) {
      const at = item.kind === 'image' ? screenshotTime(item.name) : null
      if (at !== null && at <= now && now - at < within) return { item, at }
    }
    return null
  } catch {
    return null
  }
}
