import assert from 'node:assert/strict'
import { test } from 'node:test'
import { isGoodMoment, parseAttempt, windowAfterInstall, type InstallMoment } from './autoInstall'

const inUse: InstallMoment = { sinceStartMs: 3_600_000, used: true, hiddenMs: null, idleSeconds: 5, shellBusy: false }

test('installs right after start-up until someone touches the window', () => {
  assert.equal(isGoodMoment({ ...inUse, sinceStartMs: 10_000, used: false }), true)
  assert.equal(isGoodMoment({ ...inUse, sinceStartMs: 10_000 }), false)
})

test('installs from the tray or when nobody is at the computer, never while in use', () => {
  assert.equal(isGoodMoment(inUse), false)
  assert.equal(isGoodMoment({ ...inUse, hiddenMs: 30_000 }), false)
  assert.equal(isGoodMoment({ ...inUse, hiddenMs: 120_000 }), true)
  assert.equal(isGoodMoment({ ...inUse, idleSeconds: 600 }), true)
})

test('a snip, pin, picker or download holds the install back', () => {
  assert.equal(isGoodMoment({ ...inUse, sinceStartMs: 0, used: false, hiddenMs: 999_999, idleSeconds: 9999, shellBusy: true }), false)
})

test('the window comes back the way it was, only right after that version was installed', () => {
  const saved = parseAttempt('{"version":"0.8.0","window":"tray","at":1000}')
  assert.equal(windowAfterInstall(saved, '0.8.0', 20_000), 'tray')
  assert.equal(windowAfterInstall(saved, '0.7.0', 20_000), null)
  assert.equal(windowAfterInstall(saved, '0.8.0', 1000 + 11 * 60_000), null)
  for (const bad of [null, '', '{}', 'null', '{"version":"0.8.0","window":"x","at":1}']) assert.equal(parseAttempt(bad), null)
})
