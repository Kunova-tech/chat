import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  capturePixels,
  isPngBytes,
  parseSnipAction,
  parseSnipShortcut,
  snipFileName,
  snipLang,
  sourceForDisplay,
  toAccelerator,
} from './snip'

test('only known shortcuts are accepted, anything else falls back to Alt+A', () => {
  assert.equal(parseSnipShortcut('Ctrl+Alt+A'), 'Ctrl+Alt+A')
  assert.equal(parseSnipShortcut(' off\n'), 'off')
  assert.equal(parseSnipShortcut('Ctrl+Alt+Delete'), 'Alt+A')
  assert.equal(parseSnipShortcut(42), 'Alt+A')
  assert.equal(toAccelerator('Ctrl+Shift+A'), 'CommandOrControl+Shift+A')
  assert.equal(toAccelerator('Alt+A'), 'Alt+A')
})

test('captures at the real pixel size of a scaled screen', () => {
  assert.deepEqual(capturePixels({ id: 1, size: { width: 1920, height: 1080 }, scaleFactor: 1.5 }), { width: 2880, height: 1620 })
})

test('finds the screen under the mouse by display id, then by order', () => {
  const sources = [
    { id: 'window:9:0', display_id: '' },
    { id: 'screen:0:0', display_id: '111' },
    { id: 'screen:1:0', display_id: '222' },
  ]
  const display = (id: number) => ({ id, size: { width: 1, height: 1 }, scaleFactor: 1 })
  assert.equal(sourceForDisplay(sources, display(222), 0)?.id, 'screen:1:0')
  const noIds = sources.map((s) => ({ ...s, display_id: '' }))
  assert.equal(sourceForDisplay(noIds, display(222), 1)?.id, 'screen:1:0')
  assert.equal(sourceForDisplay(noIds, display(222), 5), null)
  assert.equal(sourceForDisplay([{ id: 'screen:0:0', display_id: '' }], display(3), 2)?.id, 'screen:0:0')
})

test('only PNG bytes of a sane size come back from the overlay', () => {
  const png = new Uint8Array(32)
  png.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
  assert.equal(isPngBytes(png), true)
  assert.equal(isPngBytes(new Uint8Array(32)), false)
  assert.equal(isPngBytes('not bytes'), false)
  assert.equal(isPngBytes(png.slice(0, 8)), false)
})

test('the overlay can only ask to send to chat, copy or save', () => {
  assert.equal(parseSnipAction('chat'), 'chat')
  assert.equal(parseSnipAction('copy'), 'copy')
  assert.equal(parseSnipAction('save'), 'save')
  assert.equal(parseSnipAction('delete'), null)
})

test('the snip overlay speaks the language picked in the chat page, else the Windows language', () => {
  assert.equal(snipLang('zh-CN', false), 'zh-CN')
  assert.equal(snipLang('en', true), 'en')
  assert.equal(snipLang('', true), 'zh-CN')
  assert.equal(snipLang(undefined, false), 'en')
})

test('saved screenshots get a dated file name without colons', () => {
  const at = new Date(2026, 11, 8, 9, 5, 7)
  assert.equal(snipFileName('zh-CN', at), '截图 2026-12-08 090507.png')
  assert.equal(snipFileName('en', at), 'Screenshot 2026-12-08 090507.png')
})
