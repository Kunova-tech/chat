import assert from 'node:assert/strict'
import path from 'node:path'
import { test } from 'node:test'
import { cleanName, savePathFor } from './downloads'

const dir = path.join('C:', 'Users', 'me', 'Downloads')

test('没有同名的就用原来的名字', () => {
  assert.equal(savePathFor(dir, 'photo.png', () => false), path.join(dir, 'photo.png'))
})

test('同名的加 (1)、(2)，扩展名留在最后', () => {
  const taken = new Set([path.join(dir, 'files.zip'), path.join(dir, 'files (1).zip')])
  assert.equal(savePathFor(dir, 'files.zip', (p) => taken.has(p)), path.join(dir, 'files (2).zip'))
})

test('文件名里的路径和 Windows 不让用的字符去掉', () => {
  assert.equal(cleanName('..\\..\\evil.exe'), 'evil.exe')
  assert.equal(cleanName('a/b:c?.txt'), 'b_c_.txt')
  assert.equal(cleanName('..'), 'download')
  assert.equal(cleanName('name. '), 'name')
})
