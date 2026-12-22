import { afterEach, describe, expect, it } from 'vitest'
import { rememberOpened, waitForLastOpened } from './lastOpened'

describe('waitForLastOpened', () => {
  afterEach(() => localStorage.clear())

  it('waits only while the fresh list is loading and the last opened one is missing', () => {
    expect(waitForLastOpened('t1', [{ id: 'general' }], true)).toBe(false)
    rememberOpened('t1', 'topic')
    expect(waitForLastOpened('t1', [{ id: 'general' }], true)).toBe(true)
    expect(waitForLastOpened('t1', [{ id: 'general' }, { id: 'topic' }], true)).toBe(false)
    // 拉完了还是没有（被删了）、断网：不等，去默认的
    expect(waitForLastOpened('t1', [{ id: 'general' }], false)).toBe(false)
    expect(waitForLastOpened(null, [{ id: 'general' }], true)).toBe(false)
  })
})
