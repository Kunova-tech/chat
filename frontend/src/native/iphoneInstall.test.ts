import { describe, expect, it } from 'vitest'
import { parseIphoneManifest } from './iphoneInstall'

describe('parseIphoneManifest', () => {
  it('takes a TestFlight invite link and the version', () => {
    expect(parseIphoneManifest({ version: '0.12.0', testflightUrl: 'https://testflight.apple.com/join/AbC123' })).toEqual({
      url: 'https://testflight.apple.com/join/AbC123',
      version: '0.12.0',
    })
  })

  it('refuses links that are not TestFlight invites', () => {
    expect(parseIphoneManifest({ version: '1', testflightUrl: 'https://evil.example/join/x' })).toBeNull()
    expect(parseIphoneManifest({ version: '1', testflightUrl: 'http://testflight.apple.com/join/x' })).toBeNull()
    expect(parseIphoneManifest({ version: '1', testflightUrl: 'https://testflight.apple.com/v1/app' })).toBeNull()
    expect(parseIphoneManifest({ version: '<b>', testflightUrl: 'https://testflight.apple.com/join/x' })).toBeNull()
    expect(parseIphoneManifest(null)).toBeNull()
  })
})
