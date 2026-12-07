import assert from 'node:assert/strict'
import { test } from 'node:test'
import { orderSources, pickedSource } from './picker'

const list = [
  { id: 'window:1:0', name: 'Notepad' },
  { id: 'screen:0:0', name: 'Screen 1' },
  { id: 'window:2:0', name: 'Chrome' },
  { id: 'screen:1:0', name: 'Screen 2' },
]

test('screens come first, order inside each group is kept', () => {
  assert.deepEqual(
    orderSources(list).map((s) => s.id),
    ['screen:0:0', 'screen:1:0', 'window:1:0', 'window:2:0'],
  )
})

test('only an id that was offered can be picked', () => {
  assert.equal(pickedSource('window:2:0', list)?.name, 'Chrome')
  assert.equal(pickedSource('window:999:0', list), null)
  assert.equal(pickedSource(42, list), null)
  assert.equal(pickedSource(undefined, list), null)
})
