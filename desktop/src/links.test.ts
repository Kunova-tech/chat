import assert from 'node:assert/strict'
import { test } from 'node:test'
import { inviteUrlFromDeepLink, isAppUrl, isSafeExternalUrl, sanitizeCount } from './links'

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
