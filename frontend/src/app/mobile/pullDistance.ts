// 下拉刷新的距离（PullToRefresh 用）

/** 手指往下走这么多才算开始拉（小于它是点、或者手抖） */
export const SLOP = 8
/** 圆圈最多拉下来多远（越往下越费劲，像橡皮筋） */
export const MAX = 120
/** 拉到这里松手就刷新 */
export const PULL_READY = 70
/** 刷新时圆圈停在这里转 */
export const HOLD = 56
/** 转圈最少转这么久，免得一闪而过 */
export const MIN_SPIN_MS = 400
/** 松手后圆圈弹回去的时间 */
export const SETTLE_MS = 200

/** 手指走了 raw 像素，圆圈下来多少：开头跟手，越往下越慢，最多 MAX */
export const rubber = (raw: number) => MAX * (1 - Math.exp(-Math.max(0, raw) / MAX))
