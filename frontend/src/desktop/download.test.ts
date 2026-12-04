import { describe, expect, it } from 'vitest'
import { parseLatestYml } from './download'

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
    expect(parseLatestYml(yml)).toEqual({ url: '/desktop/Chat-Setup-0.2.0.exe', version: '0.2.0' })
  })

  it('ignores anything that is not a plain installer file name', () => {
    expect(parseLatestYml('version: 1.0.0\npath: ../../etc/passwd.exe')).toBeNull()
    expect(parseLatestYml('version: 1.0.0\npath: https://evil.example.com/x.exe')).toBeNull()
    expect(parseLatestYml('version: 1.0.0\npath: Chat-Setup.msi')).toBeNull()
    expect(parseLatestYml('<!doctype html><html></html>')).toBeNull()
  })
})
