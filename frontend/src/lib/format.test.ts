import { describe, expect, it } from 'vitest'
import { initials, safeNext } from './format'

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
})
