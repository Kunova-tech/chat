import { describe, expect, it, vi } from 'vitest'
import { readInChunks } from './gallery'

describe('reading a gallery file in chunks', () => {
  it('a shell that can read to the end: keeps reading past the size the gallery reported, until an empty chunk', async () => {
    // 刚截的图：相册记的大小（4）比文件实际（6）小。读到 4 就停的话图片少一截，服务器当成普通文件
    const file = 'abcdef'
    const read = vi.fn(async (offset: number) => ({ base64: btoa(file.slice(offset, offset + 2)) }))
    const parts = await readInChunks(read, 4, undefined, true)
    expect(parts.map((p) => String.fromCharCode(...p)).join('')).toBe('abcdef')
    expect(read.mock.calls.map((c) => c[0])).toEqual([0, 2, 4, 6])
  })

  it('an older shell: stops at the reported size and never asks past it (those shells hang at the end of the file)', async () => {
    const read = vi.fn(async (offset: number) => ({ base64: btoa('abcdef'.slice(offset, offset + 2)) }))
    const parts = await readInChunks(read, 4)
    expect(parts.map((p) => String.fromCharCode(...p)).join('')).toBe('abcd')
    expect(read.mock.calls.map((c) => c[0])).toEqual([0, 2])
  })

  it('progress never goes past the reported size', async () => {
    const seen: number[] = []
    await readInChunks(async (offset) => ({ base64: offset < 6 ? btoa('xx') : '' }), 4, (done) => seen.push(done), true)
    expect(seen).toEqual([2, 4, 4])
  })
})
