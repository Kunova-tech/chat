import { afterEach, describe, expect, it, vi } from 'vitest'
import { api, post, setUnauthenticatedHandler } from './client'

/** 每个请求都回 401 unauthenticated */
function stubUnauthenticated() {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => {
      if (String(input) === '/api/auth/csrf') return new Response(null, { status: 204 })
      return new Response(JSON.stringify({ code: 'unauthenticated' }), { status: 401 })
    }),
  )
}

describe('401 handler', () => {
  afterEach(() => {
    setUnauthenticatedHandler(null)
    vi.unstubAllGlobals()
  })

  it('fires for a signed-in call that suddenly answers 401', async () => {
    stubUnauthenticated()
    const kicked = vi.fn()
    setUnauthenticatedHandler(kicked)

    await expect(api('/api/teams')).rejects.toMatchObject({ status: 401, code: 'unauthenticated' })

    expect(kicked).toHaveBeenCalledTimes(1)
  })

  it('does not fire for the sign-in calls or for asking who you are', async () => {
    stubUnauthenticated()
    const kicked = vi.fn()
    setUnauthenticatedHandler(kicked)

    await expect(post('/api/auth/login', { username: 'hms@kunzz', password: 'wrong-password' })).rejects.toBeTruthy()
    await expect(post('/api/auth/password/forgot', { username: 'hms@kunzz' })).rejects.toBeTruthy()
    await expect(api('/api/me')).rejects.toBeTruthy()

    expect(kicked).not.toHaveBeenCalled()
  })
})
