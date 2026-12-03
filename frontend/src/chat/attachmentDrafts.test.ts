import { afterEach, describe, expect, it, vi } from 'vitest'
import { addFiles, removeDraft, takeDrafts, useAttachmentDrafts } from './attachmentDrafts'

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

  it('removes a draft', () => {
    addFiles('c1', [file('a.txt')])
    removeDraft('c1', drafts()[0].key)
    expect(drafts()).toEqual([])
  })
})
