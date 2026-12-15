import assert from 'node:assert/strict'
import { test } from 'node:test'
import { isNewerVersion, macDownloadUrl, macManifestUrl, parseMacManifest } from './macUpdate'

test('Mac 的清单和 dmg 在聊天室网站的 /desktop/mac/ 下', () => {
  assert.equal(macManifestUrl('https://chat.example.com'), 'https://chat.example.com/desktop/mac/latest-mac.json')
  assert.equal(macManifestUrl('https://chat.example.com/chat/c/1'), 'https://chat.example.com/desktop/mac/latest-mac.json')
  assert.equal(
    macDownloadUrl('https://chat.example.com', { version: '0.4.0', path: 'Chat-0.4.0-mac.dmg' }),
    'https://chat.example.com/desktop/mac/Chat-0.4.0-mac.dmg',
  )
})

test('读得懂 scripts/mac-manifest.cjs 写的清单', () => {
  assert.deepEqual(parseMacManifest({ version: '0.4.0', path: 'Chat-0.4.0-mac.dmg', size: 210000000, sha512: 'x' }), {
    version: '0.4.0',
    path: 'Chat-0.4.0-mac.dmg',
    size: 210000000,
  })
  assert.deepEqual(parseMacManifest({ version: '0.4.0', path: 'Chat-0.4.0-mac.dmg', size: -1 }), {
    version: '0.4.0',
    path: 'Chat-0.4.0-mac.dmg',
  })
})

test('清单里不是旁边的普通 dmg 文件名一律不认', () => {
  assert.equal(parseMacManifest(null), null)
  assert.equal(parseMacManifest('0.4.0'), null)
  assert.equal(parseMacManifest({ version: '0.4.0', path: '../Chat.dmg' }), null)
  assert.equal(parseMacManifest({ version: '0.4.0', path: 'https://evil.example.com/Chat.dmg' }), null)
  assert.equal(parseMacManifest({ version: '0.4.0', path: 'Chat-Setup-0.4.0.exe' }), null)
  assert.equal(parseMacManifest({ version: '0.4.0', path: '.dmg' }), null)
  assert.equal(parseMacManifest({ version: 'latest', path: 'Chat.dmg' }), null)
})

test('版本号一段一段比', () => {
  assert.equal(isNewerVersion('0.4.0', '0.3.9'), true)
  assert.equal(isNewerVersion('0.10.0', '0.9.0'), true)
  assert.equal(isNewerVersion('1.0.0', '0.99.99'), true)
  assert.equal(isNewerVersion('0.4.0', '0.4.0'), false)
  assert.equal(isNewerVersion('0.3.1', '0.4.0'), false)
  assert.equal(isNewerVersion('0.4.0-beta', '0.3.0'), false)
})
