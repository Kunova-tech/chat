import { describe, expect, it } from 'vitest'
import type { Attachment } from '../api/types'
import i18n from '../i18n'
import { downloadLabel } from './downloadLabel'

const file = (change: Partial<Attachment>): Attachment => ({
  id: 'a', fileName: 'a.mp4', mimeType: 'video/mp4', size: 15 * 1024 * 1024, width: null, height: null, image: false, thumbnail: false, ...change,
})
const label = (change: Partial<Attachment>) => downloadLabel(file(change), i18n.getFixedT('zh'), 'zh')

describe('download label', () => {
  it('says how long the original stays, and when only the compressed copy is left', () => {
    const photo = { image: true, mimeType: 'image/jpeg' }
    expect(label({})).toContain('下载原视频')
    expect(label({ originalUntil: '2027-01-08T04:00:00Z' })).toMatch(/下载原视频（.*留到 1月8日）/)
    expect(label({ compressed: true })).toMatch(/下载视频（压缩版/)
    expect(label(photo)).toBe('下载')
    expect(label({ ...photo, originalUntil: '2027-01-08T04:00:00Z' })).toMatch(/下载原图（.*留到 1月8日）/)
    expect(label({ ...photo, compressed: true })).toMatch(/下载图片（压缩版/)
  })
})
