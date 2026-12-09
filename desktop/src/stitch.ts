// 长截图的拼接：用户在选好的区域里往下滚，外壳每隔一会儿截一次这块区域，和上一张比，算出内容往上移了多少行，
// 把新露出来的行接到长图下面。只认往下滚；滚得太快（新旧两张对不上）就先不接，等用户往回滚一点。
//
// 怎么比：屏幕缩放 125%、150% 时网页常滚到「半个像素」的位置，文字边缘的抗锯齿每次都有一点点不一样，
// 逐像素比对不上。所以每一行只算一个粗的「特征」：横着分成 32 段，每段的平均亮度；两行的特征差得很少就算同一行。
// 区域顶上、底下不动的部分（网页的固定标题栏、底部输入框）两张一样，不参与比较；固定的顶栏只留第一张里的，
// 固定的底栏只在长图最后留一份。

/** 一张截图：Windows 的 BGRA 原始像素，一行 width*4 字节 */
export interface Frame {
  width: number
  height: number
  data: Uint8Array
}

/** 每行分成多少段 */
const BUCKETS = 32

/** 每一行的特征：height × BUCKETS 个平均亮度（0–255） */
export function rowFeatures(frame: Frame): Float32Array {
  const { width, height, data } = frame
  const out = new Float32Array(height * BUCKETS)
  // 每段的范围 [from, to)；区域比 32 像素还窄时几段共用一个像素，不会有空的段
  const from = new Int32Array(BUCKETS)
  const to = new Int32Array(BUCKETS)
  for (let b = 0; b < BUCKETS; b++) {
    from[b] = Math.min(width - 1, Math.floor((b * width) / BUCKETS))
    to[b] = Math.max(from[b] + 1, Math.floor(((b + 1) * width) / BUCKETS))
  }
  for (let y = 0; y < height; y++) {
    const row = y * width * 4
    for (let b = 0; b < BUCKETS; b++) {
      let sum = 0
      for (let x = from[b]; x < to[b]; x++) {
        const i = row + x * 4
        // 亮度（BGRA）：0.11 B + 0.59 G + 0.30 R
        sum += data[i] * 0.11 + data[i + 1] * 0.59 + data[i + 2] * 0.3
      }
      out[y * BUCKETS + b] = sum / (to[b] - from[b])
    }
  }
  return out
}

/** 两行差多少（各段亮度差的平均） */
function rowDiff(a: Float32Array, i: number, b: Float32Array, j: number): number {
  let sum = 0
  const ai = i * BUCKETS
  const bj = j * BUCKETS
  for (let k = 0; k < BUCKETS; k++) sum += Math.abs(a[ai + k] - b[bj + k])
  return sum / BUCKETS
}

export interface Shift {
  /** 内容往上移了多少行（新图第 i 行 = 旧图第 i+dy 行） */
  dy: number
  /** 顶上不动的行数 */
  top: number
  /** 底下不动的行数 */
  bottom: number
}

/** 至少要有这么多行重叠才算对上（太少容易对错） */
export const MIN_OVERLAP = 24
/** 一行差这么少算「没变」（顶栏、底栏）；固定的标题栏滚动时文字边缘也有一点点抗锯齿的差别，不能要求一模一样 */
const SAME_ROW = 2
/** 重叠部分平均差这么少才算对上 */
const MATCH = 3
/** 比较时一行的差最多算这么多 */
const CAP = 40
/** 和最好的结果差这么少算一样好：取移得最少的（一片空白的地方怎么移都对得上，别当成滚了很多） */
const TIE = 0.25

/**
 * 新旧两张比：返回内容移了多少；没动返回 dy=0；对不上（滚太快、内容整个变了、往上滚）返回 null
 */
export function findShift(prev: Float32Array, next: Float32Array): Shift | null {
  const h = Math.min(prev.length, next.length) / BUCKETS
  let top = 0
  while (top < h && rowDiff(prev, top, next, top) < SAME_ROW) top++
  if (top === h) return { dy: 0, top: h, bottom: 0 }
  let bottom = 0
  while (bottom < h - top && rowDiff(prev, h - 1 - bottom, next, h - 1 - bottom) < SAME_ROW) bottom++
  const end = h - bottom // 中间会动的部分是 [top, end)
  const span = end - top
  if (span < MIN_OVERLAP) return null
  // 每种移法的平均差；dy=0 也算进去：一片空白时「没动」和「动了」一样好，当成没动
  const scores: number[] = []
  let min = Infinity
  for (let dy = 0; dy <= span - MIN_OVERLAP; dy++) {
    let sum = 0
    // 每行最多算 CAP：个别对不上的行（没认出来的固定栏边缘、正在变的小图标）不至于拖垮整体
    for (let i = top; i < end - dy; i++) sum += Math.min(CAP, rowDiff(prev, i + dy, next, i))
    const score = sum / (span - dy)
    scores.push(score)
    if (score < min) min = score
  }
  if (min > MATCH) return null
  const dy = scores.findIndex((s) => s <= min + TIE)
  return { dy, top, bottom }
}

export type StitchResult = 'first' | 'moved' | 'still' | 'lost' | 'full'

/** 拼好的长图：一行一行的引用（不复制像素），最后再拼成一块 */
export class Stitcher {
  readonly width: number
  private rows: Uint8Array[] = []
  private last: Float32Array | null = null

  constructor(
    width: number,
    /** 最高多少行（太长的图又大又没法看） */
    readonly maxHeight = 30000,
  ) {
    this.width = width
  }

  get height(): number {
    return this.rows.length
  }

  /** 接一张新截的；返回这一张怎么处理的：first 第一张，moved 接上了，still 没动，lost 对不上，full 长图到顶了 */
  add(frame: Frame): StitchResult {
    if (frame.width !== this.width) return 'lost'
    const features = rowFeatures(frame)
    const rowOf = (y: number) => frame.data.subarray(y * this.width * 4, (y + 1) * this.width * 4)
    if (!this.last) {
      for (let y = 0; y < frame.height; y++) this.rows.push(rowOf(y))
      this.last = features
      return 'first'
    }
    const shift = findShift(this.last, features)
    if (!shift) return 'lost'
    if (shift.dy === 0) return 'still'
    if (this.rows.length + shift.dy > this.maxHeight) return 'full'
    // 长图的最后 bottom 行是上一张的底栏，和这一张的一样：先拿掉，接上新露出来的行，再接这一张的底栏
    this.rows.length -= shift.bottom
    for (let y = frame.height - shift.bottom - shift.dy; y < frame.height; y++) this.rows.push(rowOf(y))
    this.last = features
    return 'moved'
  }

  /** 整张长图（BGRA） */
  pixels(): Uint8Array {
    const out = new Uint8Array(this.width * 4 * this.rows.length)
    this.rows.forEach((row, y) => out.set(row, y * this.width * 4))
    return out
  }

  /** 缩略图（最近邻取样）：宽 targetWidth，高按比例、最多 maxHeight */
  preview(targetWidth: number, maxHeight: number): Frame {
    const scale = Math.min(targetWidth / this.width, maxHeight / Math.max(1, this.rows.length))
    const width = Math.max(1, Math.round(this.width * scale))
    const height = Math.max(1, Math.round(this.rows.length * scale))
    const data = new Uint8Array(width * height * 4)
    for (let y = 0; y < height; y++) {
      const row = this.rows[Math.min(this.rows.length - 1, Math.floor(y / scale))]
      for (let x = 0; x < width; x++) {
        const s = Math.min(this.width - 1, Math.floor(x / scale)) * 4
        const d = (y * width + x) * 4
        data[d] = row[s]
        data[d + 1] = row[s + 1]
        data[d + 2] = row[s + 2]
        data[d + 3] = 255
      }
    }
    return { width, height, data }
  }
}
