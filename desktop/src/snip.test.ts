import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  capturePixels,
  isPngBytes,
  parsePinRect,
  parseHexColor,
  parseSnipAction,
  parseWindowList,
  parseSnipShortcut,
  shortcutLabel,
  snipFileName,
  snipLang,
  sourceForDisplay,
  toAccelerator,
  windowsOnDisplay,
} from './snip'

test('only known shortcuts are accepted, anything else falls back to Alt+A', () => {
  assert.equal(parseSnipShortcut('Ctrl+Alt+A'), 'Ctrl+Alt+A')
  assert.equal(parseSnipShortcut(' off\n'), 'off')
  assert.equal(parseSnipShortcut('Ctrl+Alt+Delete'), 'Alt+A')
  assert.equal(parseSnipShortcut(42), 'Alt+A')
  assert.equal(toAccelerator('Ctrl+Shift+A'), 'CommandOrControl+Shift+A')
  assert.equal(toAccelerator('Alt+A'), 'Alt+A')
})

test('the Mac has its own shortcuts, Alt+A (⌥A) by default like Windows', () => {
  assert.equal(parseSnipShortcut('Ctrl+Cmd+A', true), 'Ctrl+Cmd+A')
  assert.equal(parseSnipShortcut('Ctrl+Cmd+A'), 'Alt+A')
  assert.equal(parseSnipShortcut('Ctrl+Shift+A', true), 'Alt+A')
  assert.equal(parseSnipShortcut(undefined, true), 'Alt+A')
  assert.equal(toAccelerator('Alt+A', true), 'Alt+A')
  assert.equal(toAccelerator('Ctrl+Cmd+A', true), 'Control+Command+A')
  assert.equal(toAccelerator('Shift+Cmd+A', true), 'Shift+Command+A')
  assert.equal(shortcutLabel('Alt+A', true), '⌥A')
  assert.equal(shortcutLabel('Ctrl+Cmd+A', true), '⌃⌘A')
  assert.equal(shortcutLabel('Shift+Cmd+A', true), '⇧⌘A')
  assert.equal(shortcutLabel('Ctrl+Alt+A', false), 'Ctrl+Alt+A')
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

test('the overlay can only ask for the known actions', () => {
  assert.equal(parseSnipAction('chat'), 'chat')
  assert.equal(parseSnipAction('copy'), 'copy')
  assert.equal(parseSnipAction('save'), 'save')
  assert.equal(parseSnipAction('pin'), 'pin')
  assert.equal(parseSnipAction('ocr'), 'ocr')
  assert.equal(parseSnipAction('scroll'), 'scroll')
  assert.equal(parseSnipAction('delete'), null)
})

test('only a plain colour value goes to the clipboard', () => {
  assert.equal(parseHexColor('#1E1E1F'), '#1E1E1F')
  for (const bad of ['#1e1e1f', '1E1E1F', '#1E1E1F\n', '#1E1E1F0', '', null, 5]) assert.equal(parseHexColor(bad), null)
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

test('window list lines become rects, junk lines are skipped', () => {
  const list = parseWindowList('196988 0 1528 2560 1600\r\nbad line\n3477814 -8 -8 2568 1536\n5 10 10 10 20\n')
  assert.deepEqual(list, [
    { handle: '196988', rect: { x: 0, y: 1528, width: 2560, height: 72 } },
    { handle: '3477814', rect: { x: -8, y: -8, width: 2576, height: 1544 } },
  ])
})

test('windows are clipped to the snipped screen, relative to it, with the whole screen last', () => {
  const display = { x: 1920, y: 0, width: 1707, height: 1067 }
  const rects = [
    { x: 1900, y: -5, width: 400, height: 300 }, // 跨屏：只留这块屏上的部分
    { x: 0, y: 0, width: 1920, height: 1080 }, // 另一块屏上的
    { x: 2000, y: 100, width: 4, height: 300 }, // 太窄
  ]
  assert.deepEqual(windowsOnDisplay(rects, display), [
    { x: 0, y: 0, width: 380, height: 295 },
    { x: 0, y: 0, width: 1707, height: 1067 },
  ])
})

test('pin rects must lie on the screen', () => {
  const display = { x: 1920, y: 0, width: 1707, height: 1067 }
  assert.deepEqual(parsePinRect({ x: 10.4, y: 20, width: 300, height: 200 }, display), { x: 1930, y: 20, width: 300, height: 200 })
  assert.equal(parsePinRect({ x: 10, y: 20, width: 3000, height: 200 }, display), null)
  assert.equal(parsePinRect({ x: 10, y: 20, width: 0, height: 200 }, display), null)
  assert.equal(parsePinRect('x', display), null)
})
