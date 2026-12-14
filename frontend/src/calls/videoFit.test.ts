import { describe, expect, it } from 'vitest'
import { wholeFrame } from './videoFit'

describe('wholeFrame', () => {
  it('a phone held upright in a wide desktop box shows the whole picture', () => {
    expect(wholeFrame(720, 1280, 1960, 970)).toBe(true)
  })

  it('a wide webcam in a tall phone screen shows the whole picture', () => {
    expect(wholeFrame(1280, 720, 390, 760)).toBe(true)
  })

  it('same direction fills the box', () => {
    expect(wholeFrame(1280, 720, 1960, 970)).toBe(false)
    expect(wholeFrame(720, 1280, 390, 760)).toBe(false)
  })

  it('fills the box until the sizes are known', () => {
    expect(wholeFrame(0, 0, 1960, 970)).toBe(false)
    expect(wholeFrame(720, 1280, 0, 0)).toBe(false)
  })
})
