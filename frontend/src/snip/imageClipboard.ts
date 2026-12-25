// 截好的图复制到剪贴板，复制不了就存成文件。
import { ownImageWriting, ownImageWritten } from './ownImage'

/** 能不能往剪贴板放图片：要 https 或 localhost，还要浏览器有 ClipboardItem（旧版 Firefox 没有） */
export function canCopyImage(): boolean {
  return window.isSecureContext !== false && typeof navigator.clipboard?.write === 'function'
    && typeof (window as { ClipboardItem?: unknown }).ClipboardItem === 'function'
}

/** 复制 PNG 图片，返回是否成功（没给权限、页面没焦点都会失败） */
export async function copyImage(png: Blob): Promise<boolean> {
  if (!canCopyImage()) return false
  ownImageWriting()
  return write(png)
}

/** 自己放进去的图不算刚截的（ownImage.ts） */
async function write(png: Blob | Promise<Blob>): Promise<boolean> {
  try {
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': png })])
    ownImageWritten(true)
    return true
  } catch {
    ownImageWritten(false)
    return false
  }
}

/**
 * 复制聊天里的一张图片（url 是原图地址）。剪贴板只认 PNG，jpeg、webp、gif 先画到画布上转成 PNG（动图只取第一帧）。
 * 下载要时间，先把「还没拿到的图」交给 ClipboardItem：这样写剪贴板还算在这次点击里，浏览器不会因为等太久拒绝。
 */
export async function copyImageFrom(url: string): Promise<boolean> {
  if (!canCopyImage()) return false
  let over = false
  const png = loadAsPng(url).then((blob) => {
    // 浏览器可能没等图下载好就拒绝了：没在写，别挡
    if (!over) ownImageWriting()
    return blob
  })
  const ok = await write(png)
  over = true
  return ok
}

async function loadAsPng(url: string): Promise<Blob> {
  if (url.startsWith('blob:')) {
    // 还没发的图是本机的预览：线上的安全规则（CSP 的 connect-src）不让 fetch 读 blob:，当图片加载可以
    const img = new Image()
    img.src = url
    await img.decode()
    return toPng(img, img.naturalWidth, img.naturalHeight)
  }
  const res = await fetch(url, { credentials: 'same-origin' })
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  const blob = await res.blob()
  if (blob.type === 'image/png') return blob
  const bitmap = await createImageBitmap(blob)
  try {
    return await toPng(bitmap, bitmap.width, bitmap.height)
  } finally {
    bitmap.close()
  }
}

function toPng(picture: CanvasImageSource, width: number, height: number): Promise<Blob> {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  canvas.getContext('2d')!.drawImage(picture, 0, 0)
  return new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('toBlob'))), 'image/png'))
}

/** 能不能从剪贴板读图片：要 https 或 localhost，浏览器有 clipboard.read（手机浏览器「+」里的「粘贴图片」） */
export function canReadImage(): boolean {
  return window.isSecureContext !== false && typeof navigator.clipboard?.read === 'function'
}

/**
 * 读剪贴板里的第一张图片（要在点击里调，浏览器会先问一次让不让读）。
 * 读到给 File；剪贴板里没有图片给 'none'；浏览器不让读（没允许、被拦了）给 'denied'
 */
export async function readImage(): Promise<File | 'none' | 'denied'> {
  if (!canReadImage()) return 'denied'
  let items: ClipboardItems
  try {
    items = await navigator.clipboard.read()
  } catch {
    return 'denied'
  }
  for (const item of items) {
    const type = item.types.find((ty) => ty.startsWith('image/'))
    if (!type) continue
    try {
      const blob = await item.getType(type)
      const ext = type === 'image/jpeg' ? 'jpg' : type.slice('image/'.length).replace(/[^a-z0-9]/g, '') || 'png'
      return new File([blob], `image.${ext}`, { type })
    } catch {
      return 'denied'
    }
  }
  return 'none'
}

/** 让浏览器把文件存到下载文件夹 */
export function downloadFile(file: File) {
  const url = URL.createObjectURL(file)
  const a = document.createElement('a')
  a.href = url
  a.download = file.name
  a.style.display = 'none'
  // 打开模态框时外面的元素点不了：放进打开的那个弹窗里
  const host = document.querySelector('dialog[open]') ?? document.body
  host.appendChild(a)
  a.click()
  a.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 10_000)
}
