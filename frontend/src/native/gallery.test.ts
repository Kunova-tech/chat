import { describe, expect, it, vi } from 'vitest'
import { readInChunks } from './gallery'

describe('reading a gallery file in chunks', () => {
  it('reads until the shell says the file ended, even past the size the gallery reported', async () => {
    // 刚截的图：相册记的大小（4）比文件实际（6）小。以前读到 4 就停，图片少一截，服务器当成普通文件
    const file = 'abcdef'
    const read = vi.fn(async (offset: number) => ({ base64: btoa(file.slice(offset, offset + 2)) }))
    const parts = await readInChunks(read, 4)
    expect(parts.map((p) => String.fromCharCode(...p)).join('')).toBe('abcdef')
    expect(read.mock.calls.map((c) => c[0])).toEqual([0, 2, 4, 6])
  })

  it('progress never goes past the reported size', async () => {
    const seen: number[] = []
    await readInChunks(async (offset) => ({ base64: offset < 6 ? btoa('xx') : '' }), 4, (done) => seen.push(done))
    expect(seen).toEqual([2, 4, 4])
  })
})
