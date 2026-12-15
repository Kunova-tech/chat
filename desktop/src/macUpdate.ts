// Mac 版怎么知道有新版本（ADR-0033）：没有苹果开发者账号，App 只有 ad-hoc 签名，electron-updater 在 Mac 上装不了
// （Squirrel.Mac 要正式签名）。所以只读服务器上的清单 /desktop/mac/latest-mac.json，有新版就提示，
// 点了在浏览器里下载 dmg，用户自己拖进「应用程序」替换。清单由 scripts/mac-manifest.cjs 在打包时写。
// 这里只放不依赖 Electron 的部分，方便测试；请求和提示在 main.ts。

export interface MacRelease {
  version: string
  /** dmg 的文件名，和清单放在同一个文件夹 */
  path: string
  size?: number
}

/** 清单在网页版同一个网站的 /desktop/mac/ 下（Caddy 已经在提供 /desktop/，Mac 的放子文件夹） */
export const MAC_DIR = '/desktop/mac/'

export function macManifestUrl(appUrl: string): string {
  return new URL(`${MAC_DIR}latest-mac.json`, appUrl).toString()
}

/** dmg 的下载地址：只拼自己网站上的，清单里写什么地址都不跟 */
export function macDownloadUrl(appUrl: string, release: MacRelease): string {
  return new URL(`${MAC_DIR}${release.path}`, appUrl).toString()
}

/** 读清单。格式不对、文件名不是普通的 .dmg 名字（带路径、带网址）一律 null */
export function parseMacManifest(value: unknown): MacRelease | null {
  if (typeof value !== 'object' || value === null) return null
  const { version, path, size } = value as { version?: unknown; path?: unknown; size?: unknown }
  if (typeof version !== 'string' || !/^\d{1,4}\.\d{1,4}\.\d{1,4}$/.test(version)) return null
  if (typeof path !== 'string' || !/^[A-Za-z0-9._-]{1,120}\.dmg$/.test(path) || path.startsWith('.')) return null
  const bytes = typeof size === 'number' && Number.isInteger(size) && size > 0 ? size : undefined
  return bytes ? { version, path, size: bytes } : { version, path }
}

/** latest 比 current 新吗（三段数字，「大版本.功能.修复」）。认不出的版本号当作不新 */
export function isNewerVersion(latest: string, current: string): boolean {
  const parse = (v: string) => (/^\d+\.\d+\.\d+$/.test(v) ? v.split('.').map(Number) : null)
  const a = parse(latest)
  const b = parse(current)
  if (!a || !b) return false
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] > b[i]
  return false
}
