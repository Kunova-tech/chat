import { describe, expect, it } from 'vitest'
import { mediaErrorMessage } from './mediaErrors'

const denied = Object.assign(new Error('Permission denied'), { name: 'NotAllowedError' })

describe('mediaErrorMessage', () => {
  it('says how to allow the microphone on each platform', () => {
    const browser = mediaErrorMessage(denied, 'browser', true)
    const desktop = mediaErrorMessage(denied, 'desktop', true)
    const android = mediaErrorMessage(denied, 'android', true)
    const ios = mediaErrorMessage(denied, 'ios', true)
    expect(browser).toMatch(/address bar/)
    expect(desktop).toMatch(/Windows Settings/)
    expect(android).toMatch(/phone Settings/)
    expect(ios).toMatch(/iPhone Settings → Safari/)
    expect(new Set([browser, desktop, android, ios]).size).toBe(4)
  })

  it('on an insecure address says to use https or localhost, whatever the error', () => {
    const text = "This address can't use the microphone. Use https or localhost."
    expect(mediaErrorMessage(denied, 'browser', false)).toBe(text)
    expect(mediaErrorMessage(new TypeError('x'), 'browser', false)).toBe(text)
  })

  it('names a missing device and falls back to a general message', () => {
    expect(mediaErrorMessage(Object.assign(new Error(), { name: 'NotFoundError' }), 'browser', true)).toMatch(/No microphone/)
    expect(mediaErrorMessage(new Error('boom'), 'browser', true)).toMatch(/Couldn't turn on/)
  })
})
