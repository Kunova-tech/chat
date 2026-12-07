import { describe, expect, it } from 'vitest'
import { landingOn } from './dropPlacement'

const ids = ['a', 'b', 'c']

describe('landingOn', () => {
  it('moving down inside pinned lands after the target', () => {
    expect(landingOn(ids, 'a', 'c', false)).toEqual({ afterId: 'c', side: 'after' })
    expect(landingOn(ids, 'a', 'b', true)).toEqual({ afterId: 'b', side: 'after' })
  })
  it('moving up inside pinned lands before the target', () => {
    expect(landingOn(ids, 'c', 'a', false)).toEqual({ afterId: null, side: 'before' })
    expect(landingOn(ids, 'c', 'b', true)).toEqual({ afterId: 'a', side: 'before' })
  })
  it('from outside: upper half goes before the target, lower half after', () => {
    expect(landingOn(ids, 'x', 'b', false)).toEqual({ afterId: 'a', side: 'before' })
    expect(landingOn(ids, 'x', 'b', true)).toEqual({ afterId: 'b', side: 'after' })
    expect(landingOn(ids, 'x', 'a', false)).toEqual({ afterId: null, side: 'before' })
    expect(landingOn(ids, 'x', 'c', true)).toEqual({ afterId: 'c', side: 'after' })
  })
})
