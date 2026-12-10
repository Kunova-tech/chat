import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  inviteUrlFromDeepLink,
  isAppUrl,
  isBadgeDataUrl,
  isNoticeIconDataUrl,
  isPermissionAllowed,
  isSafeExternalUrl,
  resolveAppUrl,
  safeAppPath,
  sanitizeCount,
  titleBarColors,
  unreadLabel,
} from './links'

const app = 'https://chat.example.com'

test('only same-origin pages open inside the window', () => {
  assert.equal(isAppUrl('https://chat.example.com/c/123', app), true)
  assert.equal(isAppUrl('https://evil.example.com/', app), false)
  assert.equal(isAppUrl('http://chat.example.com/', app), false)
  assert.equal(isAppUrl('not a url', app), false)
})

test('only http and https links go to the system browser', () => {
  assert.equal(isSafeExternalUrl('https://example.org'), true)
  assert.equal(isSafeExternalUrl('file:///C:/Windows/system32'), false)
  assert.equal(isSafeExternalUrl('javascript:alert(1)'), false)
})

test('invite deep links map to the invite page and reject anything else', () => {
  assert.equal(
    inviteUrlFromDeepLink('chatapp://invite/abcDEF0123456789_-', app),
    'https://chat.example.com/invite/abcDEF0123456789_-',
  )
  assert.equal(inviteUrlFromDeepLink('chatapp://invite/short', app), null)
  assert.equal(inviteUrlFromDeepLink('chatapp://invite/../../etc/passwd0000', app), null)
  assert.equal(inviteUrlFromDeepLink('chatapp://settings', app), null)
})

test('unread counts are clamped to sane integers', () => {
  assert.equal(sanitizeCount(5), 5)
  assert.equal(sanitizeCount(-1), 0)
  assert.equal(sanitizeCount(2.5), 0)
  assert.equal(sanitizeCount('7'), 0)
  assert.equal(sanitizeCount(123456), 9999)
})

test('notification clicks only navigate to paths inside the app', () => {
  assert.equal(safeAppPath('/t/abc/c/def'), '/t/abc/c/def')
  assert.equal(safeAppPath('/t/abc/c/def?m=1&seq=2'), '/t/abc/c/def?m=1&seq=2')
  assert.equal(safeAppPath('//evil.example.com/'), null)
  assert.equal(safeAppPath('/\\evil.example.com'), null)
  assert.equal(safeAppPath('https://evil.example.com/'), null)
  assert.equal(safeAppPath('javascript:alert(1)'), null)
  assert.equal(safeAppPath('/t/<script>'), null)
  assert.equal(safeAppPath(42), null)
})

test('the taskbar badge must be a small png data url', () => {
  assert.equal(isBadgeDataUrl('data:image/png;base64,iVBORw0KGgo='), true)
  assert.equal(isBadgeDataUrl('data:image/svg+xml;base64,PHN2Zz4='), false)
  assert.equal(isBadgeDataUrl('file:///C:/x.png'), false)
  assert.equal(isBadgeDataUrl('data:image/png;base64,' + 'A'.repeat(30_000)), false)
  assert.equal(isBadgeDataUrl(null), false)
})

test('the notification icon must be a jpeg data url of at most 200 000 characters', () => {
  assert.equal(isNoticeIconDataUrl('data:image/jpeg;base64,/9j/4AECAw=='), true)
  assert.equal(isNoticeIconDataUrl('data:image/png;base64,iVBORw0KGgo='), false)
  assert.equal(isNoticeIconDataUrl('data:image/svg+xml;base64,PHN2Zz4='), false)
  assert.equal(isNoticeIconDataUrl('file:///C:/x.jpg'), false)
  const prefix = 'data:image/jpeg;base64,'
  assert.equal(isNoticeIconDataUrl(prefix + 'A'.repeat(200_000 - prefix.length)), true)
  assert.equal(isNoticeIconDataUrl(prefix + 'A'.repeat(200_001 - prefix.length)), false)
  assert.equal(isNoticeIconDataUrl(''), false)
  assert.equal(isNoticeIconDataUrl(undefined), false)
})

test('the app url comes from the environment, then the packaged config, then local vite', () => {
  assert.equal(resolveAppUrl('https://staging.example.com/x', 'https://chat.example.com', true), 'https://staging.example.com')
  assert.equal(resolveAppUrl(undefined, 'https://chat.example.com/', true), 'https://chat.example.com')
  // 正式版不接受 http，开发时可以
  assert.equal(resolveAppUrl(undefined, 'http://chat.example.com', true), 'http://localhost:5173')
  assert.equal(resolveAppUrl('http://192.168.1.5:5173', undefined, false), 'http://192.168.1.5:5173')
  assert.equal(resolveAppUrl('not a url', undefined, false), 'http://localhost:5173')
})

test('unread labels', () => {
  assert.equal(unreadLabel(0, true), 'Chat')
  assert.equal(unreadLabel(3, true), 'Chat：3 条未读')
  assert.equal(unreadLabel(3, false), 'Chat: 3 unread')
})

test('the title bar colors follow the theme and ignore anything else', () => {
  assert.deepEqual(titleBarColors('light'), { color: 'rgba(0,0,0,0)', symbolColor: '#141a2e', height: 39 })
  assert.deepEqual(titleBarColors('dark'), { color: 'rgba(0,0,0,0)', symbolColor: '#f5f7fa', height: 39 })
  assert.deepEqual(titleBarColors('#ff0000'), titleBarColors('dark'))
  assert.deepEqual(titleBarColors(undefined), titleBarColors('dark'))
})

test('camera and microphone are allowed for the app address only', () => {
  assert.equal(isPermissionAllowed('media', 'https://chat.example.com/chat', app), true)
  assert.equal(isPermissionAllowed('display-capture', 'https://chat.example.com/', app), true)
  assert.equal(isPermissionAllowed('media', 'https://evil.example.com/', app), false)
  assert.equal(isPermissionAllowed('media', 'not a url', app), false)
  assert.equal(isPermissionAllowed('geolocation', 'https://chat.example.com/', app), false)
  assert.equal(isPermissionAllowed('clipboard-sanitized-write', 'https://chat.example.com/', app), true)
})
