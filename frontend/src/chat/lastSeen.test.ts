import { beforeEach, describe, expect, it } from 'vitest'
import i18n from '../i18n'
import { lastSeenLabel } from './presence'

describe('lastSeenLabel', () => {
  const now = new Date(2026, 11, 8, 15, 30)
  const at = (y: number, m: number, d: number, h: number, min: number) => new Date(y, m, d, h, min).toISOString()
  const label = (iso: string) => lastSeenLabel(iso, i18n.language, i18n.t, now)

  describe('zh', () => {
    beforeEach(() => i18n.changeLanguage('zh'))

    it('says 刚刚 within a minute, and for a time slightly in the future', () => {
      expect(label(at(2026, 11, 8, 15, 30))).toBe('最后在线：刚刚')
      expect(label(at(2026, 11, 8, 15, 31))).toBe('最后在线：刚刚')
    })
    it('counts minutes within the hour', () => {
      expect(label(at(2026, 11, 8, 15, 25))).toBe('最后在线：5 分钟前')
      expect(label(at(2026, 11, 8, 14, 31))).toBe('最后在线：59 分钟前')
    })
    it('gives the time today and yesterday, only the date before that', () => {
      expect(label(at(2026, 11, 8, 9, 5))).toBe('最后在线：今天 09:05')
      expect(label(at(2026, 11, 7, 22, 40))).toBe('最后在线：昨天 22:40')
      expect(label(at(2026, 11, 3, 10, 0))).toBe('最后在线：12月3日')
      expect(label(at(2025, 5, 1, 10, 0))).toBe('最后在线：2025/6/1')
    })
  })

  describe('en', () => {
    beforeEach(() => i18n.changeLanguage('en'))

    it('reads like Telegram', () => {
      expect(label(at(2026, 11, 8, 15, 30))).toBe('Last seen just now')
      expect(label(at(2026, 11, 8, 15, 25))).toBe('Last seen 5 min ago')
      expect(label(at(2026, 11, 8, 9, 5))).toBe('Last seen today at 09:05')
      expect(label(at(2026, 11, 7, 22, 40))).toBe('Last seen yesterday at 22:40')
      expect(label(at(2026, 11, 3, 10, 0))).toBe('Last seen Dec 3')
    })
  })
})
