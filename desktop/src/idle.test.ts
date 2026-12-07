import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createLockTracker } from './idle'

test('刚开始没锁屏', () => {
  assert.equal(createLockTracker().isLocked(), false)
})

test('锁屏之后算锁着，解锁恢复', () => {
  const t = createLockTracker()
  t.onLock()
  assert.equal(t.isLocked(), true)
  t.onUnlock()
  assert.equal(t.isLocked(), false)
})

test('睡眠之后算锁着，唤醒恢复', () => {
  const t = createLockTracker()
  t.onSuspend()
  assert.equal(t.isLocked(), true)
  t.onResume()
  assert.equal(t.isLocked(), false)
})

test('睡眠时已经锁屏：唤醒后还是锁着，要解锁才恢复', () => {
  const t = createLockTracker()
  t.onLock()
  t.onSuspend()
  t.onResume()
  assert.equal(t.isLocked(), true)
  t.onUnlock()
  assert.equal(t.isLocked(), false)
})

test('重复事件不出错', () => {
  const t = createLockTracker()
  t.onLock()
  t.onLock()
  t.onUnlock()
  assert.equal(t.isLocked(), false)
})
