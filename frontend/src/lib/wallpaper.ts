import { useSyncExternalStore, type CSSProperties } from 'react'
import { readStored, writeStored } from './storage'

/**
 * 聊天背景（设置 → 外观）：消息后面铺的图案，两套，或者自己的图片，或者不要图案。每人自己选，只有自己看得到。
 * 跟着账号走（Me.wallpaper、Me.wallpaperUrl），本机也记一份，打开时不用等账号。
 * 样子在 styles/wallpaper.css，图案由 scripts/make-wallpapers.mjs 画
 */
export const WALLPAPERS = ['doodle', 'stars', 'none'] as const
export type Wallpaper = (typeof WALLPAPERS)[number] | 'photo'

/** 没选过的人用这一套 */
export const DEFAULT_WALLPAPER: Wallpaper = 'doodle'

export interface WallpaperPhoto {
  url: string
  /** 宽 ÷ 高；图片还没载入过是 null */
  ratio: number | null
}

const KEY = 'wallpaper'
const PHOTO_KEY = 'wallpaper:photo'
const listeners = new Set<() => void>()

/** 不认识的（以后加的、老服务器没有的）当成没选过；选了自己的图片却没有图片也是 */
const known = (value: unknown, photo: WallpaperPhoto | null): Wallpaper => {
  if (value === 'photo') return photo ? 'photo' : DEFAULT_WALLPAPER
  return (WALLPAPERS as readonly unknown[]).includes(value) ? (value as Wallpaper) : DEFAULT_WALLPAPER
}

/** 只认自己服务器的图片地址：这个值会写进样式里 */
const ownUrl = (url: unknown): url is string => typeof url === 'string' && /^\/api\/me\/wallpaper\/[0-9a-f]+$/.test(url)

function storedPhoto(): WallpaperPhoto | null {
  try {
    const saved = JSON.parse(readStored(PHOTO_KEY) ?? 'null') as WallpaperPhoto | null
    return saved && ownUrl(saved.url) ? { url: saved.url, ratio: Number(saved.ratio) || null } : null
  } catch {
    return null
  }
}

let photo = storedPhoto()
let chosen = known(readStored(KEY), photo)

const changed = () => {
  for (const listener of listeners) listener()
}

function setPhoto(next: WallpaperPhoto | null) {
  photo = next
  writeStored(PHOTO_KEY, JSON.stringify(next))
}

/** 量一下图片的宽高比：铺的时候按整个屏幕的高算大小，手机上弹出键盘时背景才不会跟着缩 */
function measure(url: string) {
  const image = new Image()
  image.onload = () => {
    if (photo?.url !== url || !image.naturalHeight) return
    setPhoto({ url, ratio: image.naturalWidth / image.naturalHeight })
    changed()
  }
  image.src = url
}

/** photoUrl 不传就不动现在的图片（老服务器没有这个字段，或者只是换一套图案） */
export function applyWallpaper(value: string | null | undefined, photoUrl?: string | null) {
  const nextUrl = photoUrl === undefined ? (photo?.url ?? null) : ownUrl(photoUrl) ? photoUrl : null
  const newPhoto = nextUrl !== (photo?.url ?? null)
  if (newPhoto) {
    setPhoto(nextUrl ? { url: nextUrl, ratio: null } : null)
    if (nextUrl) measure(nextUrl)
  }
  const next = known(value, photo)
  if (next === chosen && !newPhoto) return
  chosen = next
  writeStored(KEY, next)
  changed()
}

const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export const useWallpaper = () => useSyncExternalStore(subscribe, () => chosen)

/** 自己上传的那张图片，没在用也有（设置里能换回来）；没上传过是 null */
export const useWallpaperPhoto = () => useSyncExternalStore(subscribe, () => photo)

/** 铺这套背景要挂的类；不要图案就没有 */
export const wallpaperClass = (value: Wallpaper) => (value === 'none' ? '' : ` wallpaper is-${value}`)

/** 自己的图片还要把地址和宽高比告诉样式 */
export function wallpaperStyle(value: Wallpaper, picture: WallpaperPhoto | null): CSSProperties | undefined {
  if (value !== 'photo' || !picture) return undefined
  const vars: Record<string, string> = { '--wall-photo': `url("${picture.url}")` }
  if (picture.ratio) vars['--wall-size'] = `max(100%, calc(100lvh * ${picture.ratio.toFixed(4)})) auto`
  return vars as CSSProperties
}
