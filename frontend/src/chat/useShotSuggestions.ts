import { useEffect } from 'react'
import { desktop } from '../desktop/bridge'
import i18n from '../i18n'
import { useAskShot } from '../lib/askShot'
import { isMac } from '../lib/mac'
import { native, type NativeInfo } from '../native/bridge'
import { galleryThumbnail, hasGallery, readGalleryItem } from '../native/gallery'
import { nativeInfo, useNativeInfo } from '../native/nativeInfo'
import { onComposerVisit } from '../native/onComposerVisit'
import { recentScreenshot } from '../native/recentScreenshot'
import { screenshotName } from '../snip/captureWeb'
import { canReadImage, readImage } from '../snip/imageClipboard'
import { takeOwnImage } from '../snip/ownImage'
import { COPIED_IMAGE_TTL } from './copiedImage'
import { markShotHandled, shotHandled, useShotSuggestion, type ShotProblem } from './shotSuggestion'

/**
 * 怎么知道刚截了图：
 * - clipboard：Chrome、Edge（144 起）的「剪贴板变了」通知，只说里面有哪几种内容。截图放进剪贴板的只有一张图；
 * - desktop：桌面版也是这个通知，图由外壳读（网页在外壳里读不了剪贴板）；
 * - gallery：安卓 App 看相册里最新的几项，截图不进剪贴板。
 */
export type ShotSource = 'clipboard' | 'desktop' | 'gallery'

/** 剪贴板变了（TypeScript 还没有这个类型）。只在页面有焦点、用户点过这一页以后才来；不在这一页时变的，回来补一次，只说最后那样 */
interface ClipboardChangeEvent extends Event {
  types: readonly string[]
  /** 这次变化的号码，同一个浏览器的几个标签页收到的一样 */
  changeId?: bigint
}

/** 这台设备用哪种办法；都不行（iPhone、Firefox、Safari、安卓浏览器、旧的桌面版和 App）是 null，什么都不出，设置里也没有这一项 */
function shotSource(info: NativeInfo | null | undefined): ShotSource | null {
  if (native) return hasGallery() && info?.readOffsets === true ? 'gallery' : null
  // 局域网 http 地址没有 navigator.clipboard
  if (!navigator.clipboard || !('onclipboardchange' in navigator.clipboard)) return null
  if (desktop) return desktop.readClipboardImage ? 'desktop' : null
  // 安卓的浏览器就算有这个通知，截图也不进剪贴板，里面的图是别处复制的
  return canReadImage() && !/Android/.test(navigator.userAgent) ? 'clipboard' : null
}

/** 设置里要不要画那个开关 */
export const useShotSource = () => shotSource(useNativeInfo())

/** 刚截了图就在输入框上方问一条「要发吗」。挂在登录后的外框上：在日历页截的图，再进聊天也有 */
export function useShotSuggestions() {
  const ask = useAskShot()
  useEffect(() => {
    if (!ask) return
    let stop: (() => void) | undefined
    let over = false
    const start = (info: NativeInfo | null) => {
      const source = shotSource(info)
      if (source && !over) stop = watch(source)
    }
    // App 里先问外壳有哪些接口。答案不放进 state：不然问到时整个外框要重画一遍
    if (native) void nativeInfo().then(start)
    else start(null)
    // 退出登录、关了开关：不再看，已经冒出来的也收掉
    return () => {
      over = true
      stop?.()
      useShotSuggestion.getState().clear()
    }
  }, [ask])
}

function watch(source: ShotSource): () => void {
  const stop = source === 'gallery' ? onComposerVisit(() => void lookInGallery()) : listenToClipboard(source)
  const onReturn = () => {
    if (document.visibilityState === 'visible') useShotSuggestion.getState().refresh()
  }
  document.addEventListener('visibilitychange', onReturn)
  window.addEventListener('focus', onReturn)
  return () => {
    stop()
    document.removeEventListener('visibilitychange', onReturn)
    window.removeEventListener('focus', onReturn)
  }
}

function listenToClipboard(source: 'clipboard' | 'desktop'): () => void {
  const { clipboard } = navigator
  const onChange = (e: Event) => void clipboardChanged(source, e as ClipboardChangeEvent)
  clipboard.addEventListener('clipboardchange', onChange)
  return () => clipboard.removeEventListener('clipboardchange', onChange)
}

async function clipboardChanged(source: 'clipboard' | 'desktop', { types, changeId }: ClipboardChangeEvent) {
  const { shot, begin, offer, clear } = useShotSuggestion.getState()
  // 剪贴板里已经是别的了：点了才读的那一条会读错，收掉。图已经在手里的还能发
  if (shot && !shot.kept) clear()
  const turn = begin()
  // 带文字、网页格式的是从网页、Word、Excel 复制的，不是截图
  const onlyImage = types.length > 0 && types.every((type) => type.startsWith('image/'))
  const id = changeId === undefined ? null : String(changeId)
  if (takeOwnImage()) {
    // 记下号码：别的标签页收到同一次变化时也不问
    if (id !== null) markShotHandled(id)
    return
  }
  if (!onlyImage || (id !== null && shotHandled(id))) return
  const at = Date.now()
  const may = await mayReadNow(source)
  // 浏览器里禁止了读剪贴板：问了也放不进来
  if (may === 'never') return
  const got = may === 'now' ? await readShot(source).catch((): ShotProblem => 'none') : 'denied'
  if (got === 'none') return
  offer(turn, got === 'denied'
    ? { id, at, thumb: null, kept: false, load: () => readShot(source) }
    : { id, at, thumb: URL.createObjectURL(got), kept: true, load: async () => got })
}

/**
 * 能不能不惊动人就先读出来做缩略图（now）。浏览器要已经允许过读剪贴板；没允许过的点了再读（onClick），那时浏览器自己会问；
 * 已经禁止了的读不了（never）。Mac 会在程序自己读剪贴板时弹窗问，网页版、桌面版都等点了再读
 */
async function mayReadNow(source: 'clipboard' | 'desktop'): Promise<'now' | 'onClick' | 'never'> {
  if (source === 'desktop') return desktop?.platform === 'mac' ? 'onClick' : 'now'
  try {
    const { state } = await navigator.permissions.query({ name: 'clipboard-read' as PermissionName })
    return state === 'denied' ? 'never' : state === 'granted' && !isMac() ? 'now' : 'onClick'
  } catch {
    return 'onClick'
  }
}

async function readShot(source: 'clipboard' | 'desktop'): Promise<File | ShotProblem> {
  if (source === 'clipboard') return readImage()
  const png = await desktop?.readClipboardImage?.()
  return png ? new File([png.slice()], screenshotName(i18n.t('snip.filePrefix')), { type: 'image/png' }) : 'none'
}

async function lookInGallery() {
  const { begin, offer } = useShotSuggestion.getState()
  const turn = begin()
  const found = await recentScreenshot(COPIED_IMAGE_TTL)
  if (!found) return
  const { item, at } = found
  if (shotHandled(item.id) || useShotSuggestion.getState().shot?.id === item.id) return
  const thumb = await galleryThumbnail(item.id)
  offer(turn, { id: item.id, at, thumb, kept: true, load: () => readGalleryItem(item) })
}
