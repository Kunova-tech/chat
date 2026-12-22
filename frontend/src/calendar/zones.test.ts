import { expect, it } from 'vitest'
import { dateInZone, midnightInZone } from './dates'

it('finds midnight of a day in another time zone, also around daylight saving', () => {
  expect(midnightInZone('2026-12-09', 'America/New_York')?.toISOString()).toBe('2026-12-09T05:00:00.000Z')
  expect(midnightInZone('2026-07-01', 'America/New_York')?.toISOString()).toBe('2026-07-01T04:00:00.000Z')
  // 换夏令时的当天和第二天
  expect(midnightInZone('2026-03-08', 'America/New_York')?.toISOString()).toBe('2026-03-08T05:00:00.000Z')
  expect(midnightInZone('2026-03-09', 'America/New_York')?.toISOString()).toBe('2026-03-09T04:00:00.000Z')
  expect(midnightInZone('2026-12-09', 'Asia/Shanghai')?.toISOString()).toBe('2026-12-08T16:00:00.000Z')
  expect(midnightInZone('2026-12-09', 'Pacific/Kiritimati')?.toISOString()).toBe('2026-12-08T10:00:00.000Z')
  // 贝鲁特 2026-03-29 从 0 点直接跳到 1 点：那天最早的时刻
  expect(midnightInZone('2026-03-29', 'Asia/Beirut')?.toISOString()).toBe('2026-03-28T22:00:00.000Z')
  expect(midnightInZone('2026-02-30', 'UTC')).toBeNull()
})

it('says which day a moment is in another time zone', () => {
  expect(dateInZone(new Date('2026-12-09T04:59:00Z'), 'America/New_York')).toBe('2026-12-08')
  expect(dateInZone(new Date('2026-12-08T16:00:00Z'), 'Asia/Shanghai')).toBe('2026-12-09')
})
