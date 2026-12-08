// 截好的图复制到剪贴板，复制不了就存成文件。

/** 能不能往剪贴板放图片：要 https 或 localhost，还要浏览器有 ClipboardItem（旧版 Firefox 没有） */
export function canCopyImage(): boolean {
  return window.isSecureContext !== false && typeof navigator.clipboard?.write === 'function'
    && typeof (window as { ClipboardItem?: unknown }).ClipboardItem === 'function'
}

/** 复制 PNG 图片，返回是否成功（没给权限、页面没焦点都会失败） */
export async function copyImage(png: Blob): Promise<boolean> {
  if (!canCopyImage()) return false
  try {
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': png })])
    return true
  } catch {
    return false
  }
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
