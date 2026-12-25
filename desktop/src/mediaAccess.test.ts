import assert from 'node:assert/strict'
import { test } from 'node:test'
import { systemAllowsMedia, type SystemDevice } from './mediaAccess'

/** 假的系统：记下问过哪几样，refused 里的回「不允许」 */
function fakeSystem(...refused: SystemDevice[]) {
  const asked: SystemDevice[] = []
  const ask = async (device: SystemDevice) => {
    asked.push(device)
    return !refused.includes(device)
  }
  return { asked, ask }
}

test('a voice call asks the system for the microphone only', async () => {
  const system = fakeSystem()
  assert.equal(await systemAllowsMedia(['audio'], system.ask), true)
  assert.deepEqual(system.asked, ['microphone'])
})

test('a video call asks for the microphone and the camera', async () => {
  const system = fakeSystem()
  assert.equal(await systemAllowsMedia(['video', 'audio'], system.ask), true)
  assert.deepEqual(system.asked, ['microphone', 'camera'])
})

test('the page is refused when the system refuses any of them', async () => {
  assert.equal(await systemAllowsMedia(['audio'], fakeSystem('microphone').ask), false)
  assert.equal(await systemAllowsMedia(['video', 'audio'], fakeSystem('microphone').ask), false)
  assert.equal(await systemAllowsMedia(['video', 'audio'], fakeSystem('camera').ask), false)
})

test('a blocked microphone does not stop the camera on its own (photos without sound)', async () => {
  const system = fakeSystem('microphone')
  assert.equal(await systemAllowsMedia(['video'], system.ask), true)
  assert.deepEqual(system.asked, ['camera'])
})

test('nothing to ask about, or asking itself fails: left to the system as before', async () => {
  const system = fakeSystem('microphone', 'camera')
  assert.equal(await systemAllowsMedia(undefined, system.ask), true)
  assert.equal(await systemAllowsMedia([], system.ask), true)
  assert.deepEqual(system.asked, [])
  assert.equal(await systemAllowsMedia(['audio'], () => Promise.reject(new Error('boom'))), true)
})
