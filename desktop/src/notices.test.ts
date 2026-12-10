import assert from 'node:assert/strict'
import { test } from 'node:test'
import { isNoticeKey, NoticeBook } from './notices'

const fake = () => {
  const n = { closed: 0, close() { n.closed++ } }
  return n
}

test('a new notice for the same chat replaces the old one; other chats stay', () => {
  const book = new NoticeBook<ReturnType<typeof fake>>()
  const a1 = fake()
  const a2 = fake()
  const b1 = fake()
  book.replace('a', a1)
  book.replace('b', b1)
  book.replace('a', a2)
  assert.equal(a1.closed, 1)
  assert.equal(a2.closed, 0)
  assert.equal(b1.closed, 0)
  assert.equal(book.size, 2)
})

test('reading a chat takes its notice away; clearing again or an unknown chat does nothing', () => {
  const book = new NoticeBook<ReturnType<typeof fake>>()
  const a = fake()
  book.replace('a', a)
  book.clear('a')
  book.clear('a')
  book.clear('zzz')
  assert.equal(a.closed, 1)
  assert.equal(book.size, 0)
})

test('a notice that went away by itself is forgotten, but only if it is still the current one', () => {
  const book = new NoticeBook<ReturnType<typeof fake>>()
  const a1 = fake()
  const a2 = fake()
  book.replace('a', a1)
  book.replace('a', a2)
  book.forget('a', a1)
  assert.equal(book.size, 1)
  book.forget('a', a2)
  assert.equal(book.size, 0)
  assert.equal(a2.closed, 0)
})

test('a notice that throws on close does not break the book', () => {
  const book = new NoticeBook<{ close(): void }>()
  book.replace('a', { close() { throw new Error('gone') } })
  assert.doesNotThrow(() => book.clear('a'))
})

test('only short ids are accepted as keys', () => {
  assert.equal(isNoticeKey('6f1c2d3e-aaaa-bbbb-cccc-1234567890ab'), true)
  assert.equal(isNoticeKey(''), false)
  assert.equal(isNoticeKey('a'.repeat(65)), false)
  assert.equal(isNoticeKey('../x'), false)
  assert.equal(isNoticeKey(42), false)
})
