import path from 'node:path'

/**
 * 网页里点「下载」（消息右键、多选、看大图）时存到哪：不弹「另存为」，直接放进「下载」文件夹（像浏览器）。
 * 文件夹里已经有同名的（或者同时有一个正在下的同名文件），就加「 (1)」「 (2)」……
 * 文件名是服务器给的，先去掉路径和 Windows 不让用的字符
 */
export function savePathFor(dir: string, rawName: string, exists: (p: string) => boolean): string {
  const name = cleanName(rawName)
  const ext = path.extname(name)
  const stem = ext ? name.slice(0, -ext.length) : name
  let candidate = path.join(dir, name)
  for (let i = 1; exists(candidate); i++) candidate = path.join(dir, `${stem} (${i})${ext}`)
  return candidate
}

export function cleanName(rawName: string): string {
  const base = rawName.split(/[\\/]/).pop() ?? ''
  // eslint-disable-next-line no-control-regex
  const cleaned = base.replace(/[<>:"|?*\u0000-\u001f]/g, '_').replace(/[. ]+$/, '').trim()
  return cleaned === '' || cleaned === '.' || cleaned === '..' ? 'download' : cleaned
}
