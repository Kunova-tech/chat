import { afterEach, describe, expect, it, vi } from 'vitest'
import { addFiles, draftFile, removeDraft, replaceDraftFile, takeDrafts, useAttachmentDrafts } from './attachmentDrafts'

vi.mock('../api/files', async (original) => ({
  ...(await original<typeof import('../api/files')>()),
  // 上传立刻成功，返回服务器给的附件
  uploadFile: vi.fn(async (_c: string, file: File) => ({
    id: `id-${file.name}`,
    fileName: file.name,
    mimeType: 'text/plain',
    size: file.size,
    width: null,
    height: null,
    image: false,
    thumbnail: false,
  })),
}))

const file = (name: string, size = 10) => new File([new Uint8Array(size)], name)
const drafts = () => useAttachmentDrafts.getState().byConversation.c1 ?? []

describe('attachment drafts', () => {
  afterEach(() => useAttachmentDrafts.setState({ byConversation: {} }))

  it('uploads right away and hands the uploaded ids to the message', async () => {
    expect(addFiles('c1', [file('a.txt'), file('b.txt')])).toBeNull()
    await vi.waitFor(() => expect(drafts().every((d) => d.status === 'done')).toBe(true))
    expect(takeDrafts('c1').map((a) => a.id)).toEqual(['id-a.txt', 'id-b.txt'])
    expect(drafts()).toEqual([])
  })

  it('skips files over 25 MB and stops at 10 files', () => {
    expect(addFiles('c1', [file('big.bin', 25 * 1024 * 1024 + 1), file('ok.txt')])).toBe('too_large')
    expect(drafts().map((d) => d.name)).toEqual(['ok.txt'])
    const many = Array.from({ length: 12 }, (_, i) => file(`${i}.txt`))
    expect(addFiles('c1', many)).toBe('too_many')
    expect(drafts()).toHaveLength(10)
  })

  it('lets videos be up to 100 MB', () => {
    // 不真的分配 100 MB：只改 size
    const sized = (name: string, type: string, size: number) => {
      const f = new File(['x'], name, { type })
      Object.defineProperty(f, 'size', { value: size })
      return f
    }
    const MB = 1024 * 1024
    expect(addFiles('c1', [sized('VID_1.mp4', 'video/mp4', 80 * MB)])).toBeNull()
    expect(addFiles('c1', [sized('VID_2.mp4', 'video/mp4', 100 * MB + 1)])).toBe('too_large')
    expect(addFiles('c1', [sized('big.zip', 'application/zip', 30 * MB)])).toBe('too_large')
    expect(drafts().map((d) => d.name)).toEqual(['VID_1.mp4'])
  })

  it('swaps in an edited image in the same place and uploads it again', async () => {
    URL.createObjectURL = vi.fn(() => 'blob:preview')
    URL.revokeObjectURL = vi.fn()
    addFiles('c1', [new File(['a'], 'a.webp', { type: 'image/webp' }), file('b.txt')])
    await vi.waitFor(() => expect(drafts().every((d) => d.status === 'done')).toBe(true))
    const key = drafts()[0].key
    expect(drafts()[0].type).toBe('image/webp')
    const edited = new File(['edited'], 'a.png', { type: 'image/png' })
    expect(replaceDraftFile('c1', key, edited)).toBeNull()
    expect(draftFile(key)).toBe(edited)
    expect(drafts()[0]).toMatchObject({ key, name: 'a.png', type: 'image/png', size: 6 })
    await vi.waitFor(() => expect(drafts()[0].status).toBe('done'))
    expect(takeDrafts('c1').map((a) => a.id)).toEqual(['id-a.png', 'id-b.txt'])
  })

  it('keeps the old image when the edited one is too big', () => {
    addFiles('c1', [file('a.png')])
    const key = drafts()[0].key
    expect(replaceDraftFile('c1', key, file('big.png', 25 * 1024 * 1024 + 1))).toBe('too_large')
    expect(drafts()[0].name).toBe('a.png')
  })

  it('removes a draft', () => {
    addFiles('c1', [file('a.txt')])
    removeDraft('c1', drafts()[0].key)
    expect(drafts()).toEqual([])
  })
})
