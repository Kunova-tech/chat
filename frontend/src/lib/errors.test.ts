import { describe, expect, it } from 'vitest'
import { ApiError } from '../api/client'
import { errorMessage } from './errors'

describe('errorMessage', () => {
  it('says calls are not set up when the server has no LiveKit', () => {
    const t = ((key: string) => key) as never
    expect(errorMessage(new ApiError(503, 'calls_unavailable'), t)).toBe('errors.calls_unavailable')
  })
})
