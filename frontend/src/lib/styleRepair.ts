// 样式文件没生效时自己补回来，不用人去删网站数据。
// 换新版本的那几秒，样式文件可能没拿到、或者拿到的是别的内容，还可能被 service worker 当成好的存下来，
// 之后每次打开都是没有样式的裸页面（2026-12-22 iPhone 上出现过）。脚本还能跑，就由脚本来修。

/** 没拿到时隔多久再试、最多试几次：换版本时新旧两个网页服务同时在的时间约 11 秒 */
export const RETRY_MS = 3_000
export const MAX_TRIES = 10

/** 主样式生效了没有：tokens.css 里的颜色变量在不在 */
function stylesApplied(): boolean {
  return getComputedStyle(document.documentElement).getPropertyValue('--night').trim() !== ''
}

/** 从 service worker 的预缓存里拿掉这个文件，下一次请求才会走网络；返回原来存着它的缓存 */
async function dropFromPrecache(url: string): Promise<Cache[]> {
  if (typeof caches === 'undefined') return []
  const held: Cache[] = []
  for (const name of await caches.keys()) {
    if (!name.includes('precache')) continue
    const cache = await caches.open(name)
    if (await cache.delete(url)) held.push(cache)
  }
  return held
}

/** 重新下载一个样式文件；拿到的真是 CSS 才算数，并放回原来的缓存（断网时还能用） */
async function refetch(url: string, held: Cache[]): Promise<boolean> {
  try {
    // reload：浏览器自己的缓存里也可能是坏的，不用它，并用新拿到的盖掉
    const res = await fetch(url, { cache: 'reload', credentials: 'same-origin' })
    if (!res.ok || !res.headers.get('content-type')?.includes('text/css')) return false
    await Promise.all(held.map((cache) => cache.put(url, res.clone()).catch(() => {})))
    return true
  } catch {
    return false
  }
}

/** 样式没生效就重新下载、换上。不刷新页面，打了一半的字不会丢 */
export async function repairStyles(applied: () => boolean = stylesApplied): Promise<void> {
  if (applied()) return
  const links = [...document.querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"][href]')]
  await Promise.all(
    links.map(async (link) => {
      const held = await dropFromPrecache(link.href).catch(() => [])
      for (let i = 0; i < MAX_TRIES; i++) {
        if (i > 0) await new Promise((resolve) => setTimeout(resolve, RETRY_MS))
        if (!(await refetch(link.href, held))) continue
        link.replaceWith(link.cloneNode())
        return
      }
    }),
  )
}

/** 页面加载完以后查一次（加载完之前样式可能还在下载） */
export function watchStyles() {
  const run = () => void repairStyles()
  if (document.readyState === 'complete') run()
  else window.addEventListener('load', run, { once: true })
}
