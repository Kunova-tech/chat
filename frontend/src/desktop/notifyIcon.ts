// 桌面版系统通知的图标：把发消息的人的头像照片变成 data: 地址交给外壳（外壳自己拿不到登录 Cookie）。
// 照片地址带版本号，换了照片地址就变，所以按地址缓存，最多留 50 个。拿不到就返回 undefined，外壳用应用图标。

const MAX_ICONS = 50
/** 外壳只收这么长的 data: 地址（desktop/src/links.ts 的 isNoticeIconDataUrl） */
const MAX_LENGTH = 200_000
const PREFIX = 'data:image/jpeg;base64,'
/** 照片太久拿不到就不等了，通知不能卡住 */
const TIMEOUT_MS = 3000

const cache = new Map<string, Promise<string | undefined>>()

export function iconFor(url: string | null): Promise<string | undefined> {
  if (!url || !sameOrigin(url)) return Promise.resolve(undefined)
  const hit = cache.get(url)
  if (hit) {
    // 挪到最后，最近用过的最晚被挤掉
    cache.delete(url)
    cache.set(url, hit)
    return hit
  }
  const loading = load(url)
  cache.set(url, loading)
  while (cache.size > MAX_ICONS) cache.delete(cache.keys().next().value as string)
  // 失败的不留，下次再试
  void loading.then((icon) => {
    if (icon === undefined && cache.get(url) === loading) cache.delete(url)
  })
  return loading
}

function sameOrigin(url: string): boolean {
  try {
    return new URL(url, location.href).origin === location.origin
  } catch {
    return false
  }
}

async function load(url: string): Promise<string | undefined> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS)
  try {
    const res = await fetch(url, { credentials: 'include', signal: controller.signal })
    if (!res.ok || !(res.headers.get('Content-Type') ?? '').startsWith('image/jpeg')) return undefined
    const icon = PREFIX + toBase64(new Uint8Array(await res.arrayBuffer()))
    return icon.length <= MAX_LENGTH ? icon : undefined
  } catch {
    return undefined
  } finally {
    clearTimeout(timer)
  }
}

function toBase64(bytes: Uint8Array): string {
  let text = ''
  // 分段拼，一次传太多参数给 fromCharCode 会超出调用栈
  for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(text)
}
