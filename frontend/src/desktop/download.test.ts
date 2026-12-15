import { describe, expect, it } from 'vitest'
import { desktopPlatform, formatInstallerSize, parseLatestYml, parseMacManifest } from './download'

describe('parseLatestYml', () => {
  it('reads the version and installer name that electron-builder writes', () => {
    const yml = [
      'version: 0.2.0',
      'files:',
      '  - url: Chat-Setup-0.2.0.exe',
      '    sha512: abc',
      'path: Chat-Setup-0.2.0.exe',
      'sha512: abc',
      "releaseDate: '2026-12-04T08:00:00.000Z'",
    ].join('\n')
    expect(parseLatestYml(yml)).toEqual({ platform: 'windows', url: '/desktop/Chat-Setup-0.2.0.exe', version: '0.2.0' })
  })

  it('ignores anything that is not a plain installer file name', () => {
    expect(parseLatestYml('version: 1.0.0\npath: ../../etc/passwd.exe')).toBeNull()
    expect(parseLatestYml('version: 1.0.0\npath: https://evil.example.com/x.exe')).toBeNull()
    expect(parseLatestYml('version: 1.0.0\npath: Chat-Setup.msi')).toBeNull()
    expect(parseLatestYml('<!doctype html><html></html>')).toBeNull()
  })

  it('reads the installer size from the files entry when it is there', () => {
    const yml = [
      'version: 0.1.0',
      'files:',
      '  - url: Chat-Setup-0.1.0.exe',
      '    sha512: abc',
      '    size: 121792200',
      'path: Chat-Setup-0.1.0.exe',
    ].join('\n')
    expect(parseLatestYml(yml)).toEqual({
      platform: 'windows',
      url: '/desktop/Chat-Setup-0.1.0.exe',
      version: '0.1.0',
      size: 121792200,
    })
    expect(parseLatestYml('version: 0.1.0\npath: Chat-Setup-0.1.0.exe\n    size: 0')?.size).toBeUndefined()
  })
})

describe('parseMacManifest', () => {
  it('reads the version, dmg name and size that desktop/scripts/mac-manifest.cjs writes', () => {
    const manifest = { version: '0.4.0', path: 'Chat-0.4.0-mac.dmg', size: 220200960, sha512: 'abc', releaseDate: '2026-12-15T08:00:00.000Z' }
    expect(parseMacManifest(manifest)).toEqual({ platform: 'mac', url: '/desktop/mac/Chat-0.4.0-mac.dmg', version: '0.4.0', size: 220200960 })
    expect(parseMacManifest({ version: '0.4.0', path: 'Chat-0.4.0-mac.dmg' })).toEqual({
      platform: 'mac',
      url: '/desktop/mac/Chat-0.4.0-mac.dmg',
      version: '0.4.0',
    })
  })

  it('ignores anything that is not a plain dmg file name', () => {
    expect(parseMacManifest(null)).toBeNull()
    expect(parseMacManifest('<!doctype html>')).toBeNull()
    expect(parseMacManifest({ version: '0.4.0', path: '../Chat.dmg' })).toBeNull()
    expect(parseMacManifest({ version: '0.4.0', path: 'https://evil.example.com/Chat.dmg' })).toBeNull()
    expect(parseMacManifest({ version: '0.4.0', path: 'Chat-Setup-0.4.0.exe' })).toBeNull()
    expect(parseMacManifest({ path: 'Chat-0.4.0-mac.dmg' })).toBeNull()
  })
})

describe('desktopPlatform', () => {
  it('offers the Windows app on Windows and the Mac app on a Mac', () => {
    expect(desktopPlatform('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0', 0)).toBe('windows')
    expect(desktopPlatform('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Safari/605.1.15', 0)).toBe('mac')
  })

  it('offers nothing on phones and iPads, which say Macintosh but have a touch screen', () => {
    expect(desktopPlatform('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Safari/605.1.15', 5)).toBeNull()
    expect(desktopPlatform('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15', 5)).toBeNull()
    expect(desktopPlatform('Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 Chrome/131.0 Mobile', 5)).toBeNull()
    expect(desktopPlatform('Mozilla/5.0 (Windows Phone 10.0; Android 6.0.1)', 1)).toBeNull()
  })
})

describe('formatInstallerSize', () => {
  it('rounds to whole megabytes the way Windows Explorer counts them', () => {
    expect(formatInstallerSize(121792200)).toBe('116 MB')
    expect(formatInstallerSize(1048576)).toBe('1 MB')
  })
})
