import assert from 'node:assert/strict'
import { test } from 'node:test'
import { findShift, rowFeatures, Stitcher, type Frame } from './stitch'

const W = 8

/** 一页「网页」：每行一种颜色（按行号算，不会重复） */
function pageRow(n: number): number[] {
  return [(n * 37) % 256, (n * 11) % 256, Math.floor(n / 7) % 256]
}

/** 从这一页的第 offset 行开始截 height 行；header / footer 是固定在顶上、底下不动的几行 */
function frameAt(offset: number, height: number, header = 0, footer = 0, noise = 0): Frame {
  const data = new Uint8Array(W * height * 4)
  for (let y = 0; y < height; y++) {
    const color = y < header ? [250, 0, 250] : y >= height - footer ? [0, 250, 250] : pageRow(offset + y)
    // noise：每个像素随机偏一点（像缩放屏上滚到半个像素时文字边缘的抗锯齿）
    for (let x = 0; x < W; x++) data.set([...color.map((c) => Math.max(0, Math.min(255, c + (noise ? ((x * 7 + y * 13 + offset) % (2 * noise + 1)) - noise : 0)))), 255], (y * W + x) * 4)
  }
  return { width: W, height, data }
}

/** 长图每一行的颜色（看第一个像素） */
function colors(pixels: Uint8Array, height: number): number[][] {
  return Array.from({ length: height }, (_, y) => Array.from(pixels.subarray(y * W * 4, y * W * 4 + 3)))
}

test('content moved up by dy rows is found', () => {
  const a = rowFeatures(frameAt(0, 100))
  const b = rowFeatures(frameAt(30, 100))
  assert.deepEqual(findShift(a, b), { dy: 30, top: 0, bottom: 0 })
  assert.deepEqual(findShift(a, a), { dy: 0, top: 100, bottom: 0 })
})

test('scrolling too far, or upwards, does not match', () => {
  const a = rowFeatures(frameAt(0, 100))
  assert.equal(findShift(a, rowFeatures(frameAt(90, 100))), null)
  assert.equal(findShift(rowFeatures(frameAt(40, 100)), rowFeatures(frameAt(10, 100))), null)
})

test('stitching three scrolls gives the page rows in order', () => {
  const s = new Stitcher(W)
  assert.equal(s.add(frameAt(0, 100)), 'first')
  assert.equal(s.add(frameAt(0, 100)), 'still')
  assert.equal(s.add(frameAt(40, 100)), 'moved')
  assert.equal(s.add(frameAt(95, 100)), 'moved')
  assert.equal(s.height, 195)
  assert.deepEqual(colors(s.pixels(), s.height), Array.from({ length: 195 }, (_, n) => pageRow(n)))
})

test('a fixed header stays once at the top and a fixed footer once at the bottom', () => {
  const s = new Stitcher(W)
  s.add(frameAt(0, 100, 10, 12))
  s.add(frameAt(30, 100, 10, 12))
  s.add(frameAt(60, 100, 10, 12))
  const got = colors(s.pixels(), s.height)
  const header = Array.from({ length: 10 }, () => [250, 0, 250])
  const body = Array.from({ length: 60 + 78 }, (_, n) => pageRow(10 + n))
  const footer = Array.from({ length: 12 }, () => [0, 250, 250])
  assert.deepEqual(got, [...header, ...body, ...footer])
})

test('a frame that does not match is skipped, and the stitch stops at the height limit', () => {
  const s = new Stitcher(W, 150)
  s.add(frameAt(0, 100))
  assert.equal(s.add(frameAt(500, 100)), 'lost')
  assert.equal(s.add(frameAt(40, 100)), 'moved')
  assert.equal(s.add(frameAt(70, 100)), 'full')
  assert.equal(s.height, 140)
})

test('preview is scaled down to the width and capped in height', () => {
  const s = new Stitcher(W)
  s.add(frameAt(0, 100))
  const p = s.preview(4, 1000)
  assert.equal(p.width, 4)
  assert.equal(p.height, 50)
  const tall = s.preview(4, 20)
  assert.equal(tall.height, 20)
})

test('small pixel differences (anti-aliasing after a half-pixel scroll) still match', () => {
  const a = rowFeatures(frameAt(0, 100))
  const b = rowFeatures(frameAt(30, 100, 0, 0, 3))
  assert.equal(findShift(a, b)?.dy, 30)
})

test('a fixed header whose text edges differ a little between shots is still treated as fixed', () => {
  const s = new Stitcher(W)
  s.add(frameAt(0, 100, 10, 0, 1))
  assert.equal(s.add(frameAt(30, 100, 10, 0, 2)), 'moved')
  assert.equal(s.height, 130)
})
