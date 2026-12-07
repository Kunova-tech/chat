import { describe, expect, it } from 'vitest'
import { formatListTime, initials, safeNext, teamInitials } from './format'

describe('safeNext', () => {
  it('keeps paths on this site', () => {
    expect(safeNext('/invite/abc')).toBe('/invite/abc')
  })

  it('rejects other sites and falls back', () => {
    expect(safeNext('https://evil.example')).toBe('/')
    expect(safeNext('//evil.example')).toBe('/')
    expect(safeNext('/\\evil.example')).toBe('/')
    expect(safeNext('http:evil.example')).toBe('/')
    expect(safeNext('javascript:alert(1)')).toBe('/')
    expect(safeNext('/\t/evil.example')).toBe('/')
    expect(safeNext(null, '/teams/new')).toBe('/teams/new')
  })
})

describe('initials', () => {
  it('uses the given name for Chinese names', () => {
    expect(initials('林雨')).toBe('雨')
  })

  it('uses up to two initials otherwise', () => {
    expect(initials('marco polo')).toBe('MP')
    expect(initials('Ana')).toBe('A')
    expect(initials('  ')).toBe('?')
  })

  it('takes the first and last word of long names', () => {
    expect(initials('HONG MING SOON')).toBe('HS')
    expect(initials('HONG MING SOON BIN ABDUL RAHMAN')).toBe('HR')
    expect(initials('Ali')).toBe('A')
    expect(initials('lee wei-jie')).toBe('LW')
    expect(initials('陈晨')).toBe('晨')
    expect(initials('  ')).toBe('?')
  })

  it('keeps the last character of long Chinese names', () => {
    expect(initials('欧阳陈晨林雨王芳李明张伟赵敏孙丽周杰吴')).toBe('吴')
  })
})

describe('teamInitials', () => {
  it('takes the first and last word of latin team names', () => {
    expect(teamInitials('Design Team North')).toBe('DN')
    expect(teamInitials('Ops')).toBe('O')
  })

  it('uses the first character of Chinese team names', () => {
    expect(teamInitials('设计部')).toBe('设')
  })
})

describe('formatListTime', () => {
  const now = new Date(2026, 11, 7, 15, 30)
  const at = (y: number, m: number, d: number, h = 9, min = 5) => new Date(y, m - 1, d, h, min).toISOString()

  it('shows the clock time for today', () => {
    expect(formatListTime(at(2026, 12, 7), 'zh', '昨天', now)).toBe('09:05')
    expect(formatListTime(at(2026, 12, 7, 0, 0), 'en', 'Yesterday', now)).toBe('00:00')
  })

  it('says yesterday, even just before midnight', () => {
    expect(formatListTime(at(2026, 12, 6, 23, 59), 'zh', '昨天', now)).toBe('昨天')
    expect(formatListTime(at(2026, 12, 6), 'en', 'Yesterday', now)).toBe('Yesterday')
  })

  it('shows month and day this year', () => {
    expect(formatListTime(at(2026, 3, 4), 'zh', '昨天', now)).toBe('3月4日')
    expect(formatListTime(at(2026, 3, 4), 'en', 'Yesterday', now)).toBe('Mar 4')
  })

  it('shows the full date for older years', () => {
    expect(formatListTime(at(2025, 12, 31), 'zh', '昨天', now)).toBe('2025/12/31')
  })

  it('returns nothing for a bad date', () => {
    expect(formatListTime('nope', 'zh', '昨天', now)).toBe('')
  })
})
