import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '../api/client'
import { uploadFile } from '../api/files'
import { addFiles, BIG_AT_ONCE, forgetAttachmentDrafts, removeDraft, retryUpload, UPLOADS_AT_ONCE, useAttachmentDrafts } from './attachmentDrafts'

vi.mock('../api/files', async (original) => ({ ...(await original<typeof import('../api/files')>()), uploadFile: vi.fn() }))

const MB = 1024 * 1024
/** 不真的分配几十 MB：只改 size */
const sized = (name: string, size: number) => {
  const f = new File(['x'], name)
  Object.defineProperty(f, 'size', { value: size })
  return f
}
const big = (name: string) => sized(name, 36 * MB)
const drafts = (c = 'c1') => useAttachmentDrafts.getState().byConversation[c] ?? []
const waiting = (c = 'c1') => drafts(c).filter((d) => d.waiting).map((d) => d.name)

/** 正在传的：名字 → 让它传完、让它失败。停掉的请求故意不结束，像卡死的连接 */
let going: Map<string, { done: () => void; fail: () => void }>

describe('attachments wait in line', () => {
  beforeEach(() => {
    going = new Map()
    vi.mocked(uploadFile).mockImplementation((_c, file) => new Promise((resolve, reject) => {
      const end = (then: () => void) => () => {
        going.delete(file.name)
        then()
      }
      going.set(file.name, {
        done: end(() => resolve({
          id: `id-${file.name}`, fileName: file.name, mimeType: 'x', size: file.size, width: null, height: null, image: false, thumbnail: false,
        })),
        fail: end(() => reject(new ApiError(0, 'network'))),
      })
    }))
  })
  afterEach(() => forgetAttachmentDrafts())

  it('sends only two big files at once, the next starts when one is done', async () => {
    addFiles('c1', ['1', '2', '3', '4'].map(big))
    addFiles('c2', [big('5')])
    expect([...going.keys()]).toEqual(['1', '2'])
    expect(going.size).toBe(BIG_AT_ONCE)
    expect(waiting()).toEqual(['3', '4'])
    expect(waiting('c2')).toEqual(['5'])
    going.get('1')!.done()
    await vi.waitFor(() => expect([...going.keys()]).toEqual(['2', '3']))
    expect(waiting()).toEqual(['4'])
    going.get('2')!.done()
    going.get('3')!.done()
    await vi.waitFor(() => expect([...going.keys()]).toEqual(['4', '5']))
  })

  it('a small file does not wait behind big ones', () => {
    addFiles('c1', [big('1'), big('2'), big('3'), sized('photo', MB), sized('photo2', MB)])
    expect([...going.keys()]).toEqual(['1', '2', 'photo'])
    expect(going.size).toBe(UPLOADS_AT_ONCE)
  })

  it('removing a stuck one frees its place at once; removing a waiting one never starts it', async () => {
    addFiles('c1', ['1', '2', '3', '4'].map(big))
    removeDraft('c1', drafts().find((d) => d.name === '3')!.key)
    removeDraft('c1', drafts().find((d) => d.name === '1')!.key)
    await vi.waitFor(() => expect(going.has('4')).toBe(true))
    expect(going.has('3')).toBe(false)
  })

  it('a failed one makes room, and waits its turn again on retry', async () => {
    addFiles('c1', ['1', '2', '3'].map(big))
    going.get('1')!.fail()
    await vi.waitFor(() => expect(going.has('3')).toBe(true))
    const failed = drafts().find((d) => d.name === '1')!
    expect(failed.status).toBe('failed')
    retryUpload('c1', failed.key)
    expect(waiting()).toEqual(['1'])
    going.get('2')!.done()
    await vi.waitFor(() => expect(going.has('1')).toBe(true))
  })

  it('signing out starts nothing that was waiting', async () => {
    addFiles('c1', ['1', '2', '3', '4'].map(big))
    await forgetAttachmentDrafts()
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect([...going.keys()]).toEqual(['1', '2'])
  })
})
