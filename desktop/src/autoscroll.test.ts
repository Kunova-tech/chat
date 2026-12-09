import assert from 'node:assert/strict'
import { test } from 'node:test'
import { AutoScroll } from './autoscroll'

test('step is about a third of the region, between 20 and one notch', () => {
  assert.equal(new AutoScroll(200).delta, 84)
  assert.equal(new AutoScroll(1000).delta, 120)
  assert.equal(new AutoScroll(30).delta, 20)
})

test('keeps scrolling down while the content moves', () => {
  const a = new AutoScroll(1000)
  assert.equal(a.next('first'), -120)
  assert.equal(a.next('moved'), -120)
  assert.equal(a.next('still'), -120)
  assert.equal(a.next('moved'), -120)
  assert.equal(a.on, true)
})

test('scrolled too far: goes back up a little and uses smaller steps', () => {
  const a = new AutoScroll(1000)
  a.next('first')
  assert.equal(a.next('lost'), 60)
  assert.equal(a.next('moved'), -60)
})

test('stops at the bottom after a few scrolls without movement', () => {
  const a = new AutoScroll(1000)
  a.next('first')
  a.next('moved')
  for (let i = 0; i < 3; i++) assert.equal(a.next('still'), -120)
  assert.equal(a.next('still'), 0)
  assert.equal(a.on, false)
  assert.equal(a.note, 'end')
  assert.equal(a.next('still'), 0)
})

test('a window that never moves is reported as not supporting automatic scrolling', () => {
  const a = new AutoScroll(1000)
  a.next('first')
  for (let i = 0; i < 4; i++) a.next('still')
  assert.equal(a.note, 'unsupported')
})

test('pause, resume, and stop at the height limit', () => {
  const a = new AutoScroll(1000)
  a.pause()
  assert.equal(a.next('moved'), 0)
  a.resume()
  assert.equal(a.next('moved'), -120)
  assert.equal(a.next('full'), 0)
  assert.equal(a.on, false)
  assert.equal(new AutoScroll(1000, false).next('first'), 0)
})
