import { describe, expect, it } from 'vitest'
import { initials, safeNext, teamInitials } from './format'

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
