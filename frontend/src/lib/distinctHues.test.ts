import { describe, expect, it } from 'vitest'
import { avatarHue, distinctHues } from './format'

describe('distinctHues', () => {
  it('八个以内不撞色，和传进来的顺序无关', () => {
    const ids = ['ai-1', 'aios', 'chat-7', 'it-x', 'bk', 'ds9', 'q', 'z']
    const hues = distinctHues(ids)
    expect(new Set(hues.values()).size).toBe(8)
    expect([...distinctHues([...ids].reverse())]).toEqual([...hues])
  })

  it('只有一个时就是它自己的颜色；超过八个也都有颜色', () => {
    expect(distinctHues(['aios']).get('aios')).toBe(avatarHue('aios'))
    expect(distinctHues(Array.from({ length: 20 }, (_, i) => `c${i}`)).size).toBe(20)
  })
})
