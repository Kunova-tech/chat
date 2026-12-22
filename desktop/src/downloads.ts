import path from 'node:path'

/**
 * 网页里点「下载」（消息右键、多选、看大图）时存到哪：不弹「另存为」，直接放进「下载」文件夹（像浏览器）。
 * 文件夹里已经有同名的（或者同时有一个正在下的同名文件），就加「 (1)」「 (2)」……
 * 文件名是服务器给的，先去掉路径和 Windows 不让用的字符；太长的截短主文件名，扩展名和序号留着
 */
export function savePathFor(dir: string, rawName: string, exists: (p: string) => boolean): string {
  const name = cleanName(rawName)
  const found = path.extname(name)
  // 太长的不是扩展名，只是名字里有个点
  const ext = found.length <= MAX_EXT ? found : ''
  const stem = ext ? name.slice(0, -ext.length) : name
  let candidate = path.join(dir, shorten(stem, MAX_NAME - ext.length) + ext)
  for (let i = 1; exists(candidate); i++) {
    const tail = ` (${i})${ext}`
    candidate = path.join(dir, shorten(stem, MAX_NAME - tail.length) + tail)
  }
  return candidate
}

/** Windows 和 Mac 一个文件名最多 255 个字符 */
const MAX_NAME = 255
const MAX_EXT = 20

/** 最多留 max 个字符，不把一个表情切成两半；切完末尾的空格和点去掉（Windows 不让用） */
function shorten(stem: string, max: number): string {
  if (stem.length <= max) return stem
  let out = ''
  for (const { segment } of new Intl.Segmenter().segment(stem)) {
    if (out.length + segment.length > max) break
    out += segment
  }
  return out.replace(/[. ]+$/, '')
}

/**
 * 正在下、可能还没落到硬盘上的几个。Windows 和 Mac 的文件夹不分大小写：Photo.png 和 photo.png 是同一个文件，
 * 比的时候也不分
 */
export class PendingPaths {
  private readonly paths = new Set<string>()
  private static key(p: string) {
    return p.normalize('NFC').toLowerCase()
  }
  has(p: string) {
    return this.paths.has(PendingPaths.key(p))
  }
  add(p: string) {
    this.paths.add(PendingPaths.key(p))
  }
  delete(p: string) {
    this.paths.delete(PendingPaths.key(p))
  }
}

export function cleanName(rawName: string): string {
  const base = rawName.split(/[\\/]/).pop() ?? ''
  // eslint-disable-next-line no-control-regex
  const cleaned = base.replace(/[<>:"|?*\u0000-\u001f]/g, '_').replace(/[. ]+$/, '').trim()
  return cleaned === '' || cleaned === '.' || cleaned === '..' ? 'download' : cleaned
}
