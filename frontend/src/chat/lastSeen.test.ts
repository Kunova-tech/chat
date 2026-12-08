import { beforeEach, describe, expect, it } from 'vitest'
import i18n from '../i18n'
import { lastSeenLabel } from './presence'

describe('lastSeenLabel', () => {
  const now = new Date('2026-12-08T15:30:00Z')
  const ago = (minutes: number) => new Date(now.getTime() - minutes * 60_000).toISOString()
  const label = (iso: string) => lastSeenLabel(iso, i18n.t, now)

  describe('zh', () => {
    beforeEach(() => i18n.changeLanguage('zh'))

    it('says 刚刚 within a minute, and for a time slightly in the future', () => {
      expect(label(ago(0))).toBe('最后在线：刚刚')
      expect(label(ago(-1))).toBe('最后在线：刚刚')
    })
    it('counts minutes, then hours, then days, rounding down', () => {
      expect(label(ago(5))).toBe('最后在线：5 分钟前')
      expect(label(ago(59))).toBe('最后在线：59 分钟前')
      expect(label(ago(60))).toBe('最后在线：1 小时前')
      expect(label(ago(3 * 60 + 50))).toBe('最后在线：3 小时前')
      expect(label(ago(24 * 60 - 1))).toBe('最后在线：23 小时前')
      expect(label(ago(24 * 60))).toBe('最后在线：1 天前')
      expect(label(ago(45 * 24 * 60))).toBe('最后在线：45 天前')
    })
  })

  describe('en', () => {
    beforeEach(() => i18n.changeLanguage('en'))

    it('uses singular and plural', () => {
      expect(label(ago(0))).toBe('Last seen just now')
      expect(label(ago(5))).toBe('Last seen 5 min ago')
      expect(label(ago(60))).toBe('Last seen 1 hour ago')
      expect(label(ago(180))).toBe('Last seen 3 hours ago')
      expect(label(ago(24 * 60))).toBe('Last seen 1 day ago')
      expect(label(ago(3 * 24 * 60))).toBe('Last seen 3 days ago')
    })
  })
})
