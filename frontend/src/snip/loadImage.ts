import { fitSize } from './shapes'

export interface EditableImage {
  /** 画好原图的画布（太大的图已经缩小过） */
  source: HTMLCanvasElement
  width: number
  height: number
}

/** 把图片文件读出来画到一张画布上，编辑和导出都从这张画布取原图。读不出来（坏图）会抛错 */
export async function loadForEditing(file: Blob): Promise<EditableImage> {
  const url = URL.createObjectURL(file)
  try {
    const img = new Image()
    img.src = url
    // 浏览器会按照片里记的方向（EXIF）转正
    await img.decode()
    const { width, height } = fitSize(img.naturalWidth, img.naturalHeight)
    if (width === 0 || height === 0) throw new Error('empty image')
    const source = document.createElement('canvas')
    source.width = width
    source.height = height
    const ctx = source.getContext('2d')
    if (!ctx) throw new Error('no canvas')
    ctx.imageSmoothingQuality = 'high'
    ctx.drawImage(img, 0, 0, width, height)
    return { source, width, height }
  } finally {
    URL.revokeObjectURL(url)
  }
}
