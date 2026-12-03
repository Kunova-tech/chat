import { describe, expect, it } from 'vitest'
import { formatSize } from './files'

describe('formatSize', () => {
  it('uses the largest unit that keeps the number readable', () => {
    expect(formatSize(512, 'en')).toBe('512 B')
    expect(formatSize(1536, 'en')).toBe('1.5 KB')
    expect(formatSize(25 * 1024 * 1024, 'en')).toBe('25 MB')
    expect(formatSize(150 * 1024 * 1024, 'en')).toBe('150 MB')
  })
})
