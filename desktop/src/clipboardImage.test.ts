import assert from 'node:assert/strict'
import { test } from 'node:test'
import { clipboardShot, type ClipboardEntry } from './clipboardImage'

const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4, 5, 6, 7, 8]
const MAX = 100

/** 假的剪贴板里的一项：记下读了哪些内容 */
function entry(content: Record<string, number[]>) {
  const read: string[] = []
  const getType = async (type: string) => {
    read.push(type)
    if (!content[type]) throw new Error('no such type')
    return new Blob([new Uint8Array(content[type])], { type })
  }
  return { item: { types: Object.keys(content), getType } as ClipboardEntry, read }
}

test('只有图片：给 PNG 的内容', async () => {
  const { item } = entry({ 'image/png': PNG })
  assert.deepEqual(await clipboardShot([item], MAX), new Uint8Array(PNG))
})

test('带着文字、网页格式的不是截图（从 Word、网页复制的）：不给，也不去读', async () => {
  for (const type of ['text/plain', 'text/html']) {
    const { item, read } = entry({ [type]: [104, 105], 'image/png': PNG })
    assert.equal(await clipboardShot([item], MAX), null)
    assert.deepEqual(read, [])
  }
  // 文字和图片分在两项里也一样
  const image = entry({ 'image/png': PNG })
  assert.equal(await clipboardShot([image.item, entry({ 'text/plain': [104] }).item], MAX), null)
  assert.deepEqual(image.read, [])
})

test('截图工具顺便放了文件位置：还是截图，只给图', async () => {
  const { item, read } = entry({ 'text/uri-list': [102], 'image/png': PNG })
  assert.deepEqual(await clipboardShot([item], MAX), new Uint8Array(PNG))
  assert.deepEqual(read, ['image/png'])
})

test('没有图片、剪贴板是空的：null', async () => {
  assert.equal(await clipboardShot([], MAX), null)
  assert.equal(await clipboardShot([entry({}).item], MAX), null)
  assert.equal(await clipboardShot([entry({ 'image/svg+xml': PNG }).item], MAX), null)
})

test('太大的、内容不是 PNG 的：null', async () => {
  assert.equal(await clipboardShot([entry({ 'image/png': [...PNG, ...new Array<number>(MAX).fill(0)] }).item], MAX), null)
  assert.equal(await clipboardShot([entry({ 'image/png': new Array<number>(20).fill(7) }).item], MAX), null)
  assert.equal(await clipboardShot([entry({ 'image/png': [] }).item], MAX), null)
})
