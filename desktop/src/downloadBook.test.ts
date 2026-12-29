import assert from 'node:assert/strict'
import { test } from 'node:test'
import { DownloadBook, isOwner, MAX_RECORDS, sitePath } from './downloadBook'

const file = (id: string, owner = 'u1', size = 100) => ({
  id, owner, url: `/api/files/${id}?download=true`, name: `${id}.pdf`, path: `C:/Downloads/${id}.pdf`, size, at: 1,
})

test('新下的在最前面，不把存在哪里告诉网页', () => {
  const book = new DownloadBook()
  book.start(file('a'))
  book.start(file('b'))
  assert.deepEqual(book.view('u1').map((r) => r.id), ['b', 'a'])
  assert.equal('path' in book.view('u1')[0], false)
})

test('换人登录各看各的，清空也只清自己的、不动正在下的', () => {
  const book = new DownloadBook()
  for (const f of [file('a'), file('b'), file('c', 'u2')]) book.start(f)
  book.update('a', { state: 'done' })
  book.update('c', { state: 'done' })
  assert.deepEqual(book.clear('u1').map((r) => r.id), ['a'])
  assert.deepEqual(book.view('u1').map((r) => r.id), ['b'])
  assert.deepEqual(book.view('u2').map((r) => r.id), ['c'])
})

test('关掉再打开记录还在，没下完的变成没下成', () => {
  const book = new DownloadBook()
  book.start(file('a'))
  book.update('a', { state: 'done', received: 100, missing: true })
  book.start(file('b'))
  const again = new DownloadBook(book.serialize())
  assert.deepEqual(again.view('u1').map((r) => [r.id, r.state, r.missing]), [['b', 'failed', false], ['a', 'done', false]])
})

test('存的文件坏了就当没有', () => {
  assert.deepEqual(new DownloadBook('{oops').view('u1'), [])
  assert.deepEqual(new DownloadBook('[{"id":1},null]').view('u1'), [])
})

test('重试同一条不会变成两条', () => {
  const book = new DownloadBook()
  book.start(file('a'))
  book.update('a', { state: 'failed', received: 40 })
  book.start(file('a'))
  assert.deepEqual(book.view('u1').map((r) => [r.state, r.received]), [['active', 0]])
})

test('太多了丢掉最早的，正在下的不丢', () => {
  const book = new DownloadBook()
  book.start(file('first'))
  for (let i = 0; i < MAX_RECORDS + 5; i++) {
    book.start(file(`f${i}`))
    book.update(`f${i}`, { state: 'done' })
  }
  assert.ok(book.get('first'))
  assert.equal(book.get('f0'), undefined)
})

test('任务栏进度把几个加起来', () => {
  const book = new DownloadBook()
  assert.equal(book.taskbarProgress(), -1)
  book.start(file('a', 'u1', 300))
  book.start(file('b', 'u1', 100))
  book.update('b', { received: 100 })
  assert.equal(book.taskbarProgress(), 0.25)
  book.start(file('zip', 'u1', 0))
  assert.equal(book.taskbarProgress(), 2)
})

test('只记自己网站的地址', () => {
  assert.equal(sitePath('https://chat.test/api/files/1?download=true', 'https://chat.test/'), '/api/files/1?download=true')
  assert.equal(sitePath('https://other.test/api/files/1', 'https://chat.test'), '')
  assert.equal(sitePath('blob:https://chat.test/123', 'https://chat.test'), '')
  assert.equal(isOwner('0190-ab'), true)
  assert.equal(isOwner('../x'), false)
})
