import assert from 'node:assert/strict'
import path from 'node:path'
import { test } from 'node:test'
import { cleanName, PendingPaths, savePathFor } from './downloads'

const dir = path.join('C:', 'Users', 'me', 'Downloads')

test('没有同名的就用原来的名字', () => {
  assert.equal(savePathFor(dir, 'photo.png', () => false), path.join(dir, 'photo.png'))
})

test('同名的加 (1)、(2)，扩展名留在最后', () => {
  const taken = new Set([path.join(dir, 'files.zip'), path.join(dir, 'files (1).zip')])
  assert.equal(savePathFor(dir, 'files.zip', (p) => taken.has(p)), path.join(dir, 'files (2).zip'))
})

test('同时下大小写不同的同名文件：后一个也加序号', () => {
  const pending = new PendingPaths()
  const first = savePathFor(dir, 'Photo.png', (p) => pending.has(p))
  pending.add(first)
  assert.equal(savePathFor(dir, 'photo.png', (p) => pending.has(p)), path.join(dir, 'photo (1).png'))
  pending.delete(first)
  assert.equal(savePathFor(dir, 'photo.png', (p) => pending.has(p)), path.join(dir, 'photo.png'))
})

test('加了序号也不超过 255 个字符，扩展名留着，表情不切成两半', () => {
  const name = (p: string) => path.basename(p)
  const long = 'a'.repeat(251) + '.png'
  assert.equal(name(savePathFor(dir, long, () => false)), long)
  let tries = 0
  const tenth = name(savePathFor(dir, long, () => tries++ < 10))
  assert.equal(tenth.length, 255)
  assert.ok(tenth.endsWith('a (10).png'))
  let once = true
  const emoji = name(savePathFor(dir, '👨‍👩‍👧'.repeat(31) + '.png', () => once && !(once = false)))
  assert.ok(emoji.length <= 255)
  assert.match(emoji, /^(👨‍👩‍👧)+ \(1\)\.png$/u)
  // 点后面很长的不算扩展名
  assert.equal(name(savePathFor(dir, 'a.' + 'b'.repeat(300), () => false)).length, 255)
})

test('文件名里的路径和 Windows 不让用的字符去掉', () => {
  assert.equal(cleanName('..\\..\\evil.exe'), 'evil.exe')
  assert.equal(cleanName('a/b:c?.txt'), 'b_c_.txt')
  assert.equal(cleanName('..'), 'download')
  assert.equal(cleanName('name. '), 'name')
})
