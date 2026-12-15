import { describe, expect, it } from 'vitest'
import { focusPoint } from './cameraFocus'

describe('点画面对焦：屏幕上的点换成摄像头画面里的点', () => {
  // 竖屏 400×800 铺一个横的 1280×720 画面（cover）：只看得到中间一条
  const box = { left: 0, top: 0, width: 400, height: 800 }
  const video = { width: 1280, height: 720 }

  it('正中还是正中；左边缘是画面里被裁掉之后的左边', () => {
    expect(focusPoint(box, video, { mirrored: false, zoom: 1 }, 200, 400)).toEqual({ x: 0.5, y: 0.5 })
    const left = focusPoint(box, video, { mirrored: false, zoom: 1 }, 0, 400)!
    // 看得到的宽 = 400 / (800/720) = 360 像素，占 1280 的 0.28125
    expect(left.x).toBeCloseTo(0.5 - 0.28125 / 2)
  })

  it('前置摄像头左右翻；放大了按中心缩回去；点在外面不算', () => {
    const plain = focusPoint(box, video, { mirrored: false, zoom: 1 }, 100, 200)!
    const mirrored = focusPoint(box, video, { mirrored: true, zoom: 1 }, 100, 200)!
    expect(mirrored.x).toBeCloseTo(1 - plain.x)
    expect(mirrored.y).toBeCloseTo(plain.y)
    const zoomed = focusPoint(box, video, { mirrored: false, zoom: 2 }, 200, 0)!
    expect(zoomed.y).toBeCloseTo(0.25)
    expect(focusPoint(box, video, { mirrored: false, zoom: 1 }, 500, 10)).toBeNull()
  })
})
