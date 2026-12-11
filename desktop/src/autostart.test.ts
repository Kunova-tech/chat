import assert from 'node:assert/strict'
import { test } from 'node:test'
import { autostartArgs, HIDDEN_FLAG, wantsAutostart, wantsBackground } from './autostart'

test('autostart is on unless the user turned it off', () => {
  assert.equal(wantsAutostart(null), true)
  assert.equal(wantsAutostart('on'), true)
  assert.equal(wantsAutostart('off\n'), false)
})

test('starting in the background is off unless the user turned it on (older versions had no such file)', () => {
  assert.equal(wantsBackground(null), false)
  assert.equal(wantsBackground('off'), false)
  assert.equal(wantsBackground('on'), true)
})

test('only the background start carries the hidden flag', () => {
  assert.deepEqual(autostartArgs(false), [])
  assert.deepEqual(autostartArgs(true), [HIDDEN_FLAG])
})
