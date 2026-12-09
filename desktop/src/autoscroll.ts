// 长截图自动往下滚：每拼好一张，决定下一下滚多少（发给选区下面的窗口的滚轮，不动真的鼠标）。
// 滚轮一格（120）在浏览器、Electron 里是 100 个 CSS 像素。每次滚选区高度的三分之一左右，新旧两张有足够的重叠才拼得上；
// 滚过头（对不上）就往回滚一点、以后滚小一点；连着几次滚了画面都不动：滚到底了，或者这个程序不认这种滚轮，停下来提示。

import type { StitchResult } from './stitch'

/** 一格滚轮 */
const NOTCH = 120
/** 一格滚多少 CSS 像素（浏览器、Electron；别的程序是几行字，差不多） */
const NOTCH_PX = 100
/** 每次滚选区高度的多少 */
const STEP = 0.35
const MIN_DELTA = 20
/** 连着这么多次滚了不动就停 */
const IDLE_LIMIT = 4

export type AutoNote = 'end' | 'unsupported' | null

export class AutoScroll {
  on: boolean
  /** 为什么停了：end 到底了；unsupported 一次都没滚动（这个程序不认） */
  note: AutoNote = null
  delta: number
  private idle = 0
  private moved = false

  /** regionHeight：选区高度（CSS 像素）；on：能不能自动滚（没有发滚轮的小程序就不能） */
  constructor(regionHeight: number, on = true) {
    this.on = on
    this.delta = Math.max(MIN_DELTA, Math.min(NOTCH, Math.round(((regionHeight * STEP) / NOTCH_PX) * NOTCH)))
  }

  /** 拼好一张后调用：返回这次发的滚轮（负数往下、正数往上、0 不滚） */
  next(result: StitchResult): number {
    if (result === 'full') {
      this.on = false
      return 0
    }
    if (!this.on) return 0
    if (result === 'moved') {
      this.moved = true
      this.idle = 0
    } else if (result === 'lost') {
      // 滚过头了：往回滚一点，以后滚小一点
      this.idle = 0
      this.delta = Math.max(MIN_DELTA, Math.round(this.delta / 2))
      return this.delta
    } else if (result === 'still' && ++this.idle >= IDLE_LIMIT) {
      this.on = false
      this.note = this.moved ? 'end' : 'unsupported'
      return 0
    }
    return -this.delta
  }

  pause() {
    this.on = false
  }

  resume() {
    this.on = true
    this.idle = 0
    this.note = null
  }
}
