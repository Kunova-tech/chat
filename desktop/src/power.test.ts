import assert from 'node:assert/strict'
import { test } from 'node:test'
import { newPids, parseUnthrottled } from './power'

test('只挑没设过的进程号，重复的、不合格的不要', () => {
  assert.deepEqual(newPids([10, 20, 20, 30, 0, -1, 1.5], new Set([20])), [10, 30])
})

test('都设过了就没有新的', () => {
  assert.deepEqual(newPids([10, 20], new Set([10, 20])), [])
})

test('读 power.exe 的输出：只要 ok 的', () => {
  assert.deepEqual(parseUnthrottled('10 ok\r\n20 fail\r\n30 ok\n\nabc ok\n'), [10, 30])
})
