import { afterEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '../api/client'
import { editVideo } from '../api/files'
import {
  addFiles, draftFile, hasCompressedCopy, removeDraft, replaceDraftFile, retryUpload, sendDrafts, setKeepOriginal, setVideoEdit, takeDrafts,
  useAttachmentDrafts,
} from './attachmentDrafts'
import { send } from './sync'

vi.mock('./sync', () => ({ send: vi.fn(() => 'client-1') }))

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
  // 剪视频：返回一个新的附件
  editVideo: vi.fn(async (id: string) => ({
    id: `edited-${id}`, fileName: 'clip.mp4', mimeType: 'video/mp4', size: 5, width: 160, height: 180, image: false, thumbnail: true,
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

  // 不真的分配几 GB：只改 size
  const sized = (name: string, type: string, size: number) => {
    const f = new File(['x'], name, { type })
    Object.defineProperty(f, 'size', { value: size })
    return f
  }
  const GB = 1024 * 1024 * 1024

  it('offers the original only for what the server compresses, and sends the choice with the message', async () => {
    URL.createObjectURL = vi.fn(() => 'blob:x')
    URL.revokeObjectURL = vi.fn()
    expect(hasCompressedCopy({ type: 'video/mp4', size: 10 })).toBe(true)
    expect(hasCompressedCopy({ type: 'image/png', size: 600 * 1024 })).toBe(true)
    expect(hasCompressedCopy({ type: 'image/png', size: 100 * 1024 })).toBe(false)
    expect(hasCompressedCopy({ type: 'image/gif', size: 5 * 1024 * 1024 })).toBe(false)

    const message = { text: '', replyTo: null, picked: [] as [string, string][], pickedAll: null }
    addFiles('c1', [new File(['v'], 'a.mp4', { type: 'video/mp4' })])
    setKeepOriginal('c1', true)
    // 选了以后再加的也是；编辑换了文件也还是
    addFiles('c1', [new File(['v'], 'b.mp4', { type: 'video/mp4' })])
    replaceDraftFile('c1', drafts()[0].key, new File(['w'], 'a2.mp4', { type: 'video/mp4' }))
    expect(drafts().map((d) => d.original)).toEqual([true, true])
    await vi.waitFor(() => expect(drafts().every((d) => d.status === 'done')).toBe(true))
    sendDrafts('c1', message)
    expect(vi.mocked(send).mock.lastCall![1]).toMatchObject({ keepOriginals: true })

    // 下一条照默认的来
    addFiles('c1', [new File(['v'], 'c.mp4', { type: 'video/mp4' })])
    await vi.waitFor(() => expect(drafts().every((d) => d.status === 'done')).toBe(true))
    sendDrafts('c1', message)
    expect(vi.mocked(send).mock.lastCall![1]).not.toHaveProperty('keepOriginals')
  })

  it('an edited video is cut on the server after the upload, and only the cut one is sent', async () => {
    URL.createObjectURL = vi.fn(() => 'blob:clip')
    URL.revokeObjectURL = vi.fn()
    const cut = { startMs: 500, endMs: 1500, crop: null, turn: 1 as const, flip: false }
    addFiles('c1', [new File(['v'], 'clip.mov', { type: 'video/quicktime' })])
    const key = drafts()[0].key
    // 还在传的时候就剪好了：传完再剪
    setVideoEdit('c1', key, cut)
    await vi.waitFor(() => expect(drafts()[0].status).toBe('done'))
    expect(editVideo).toHaveBeenCalledWith('id-clip.mov', cut, expect.any(AbortSignal))
    expect(drafts()[0].attachment?.id).toBe('edited-id-clip.mov')
    // 剪好以后看的是剪好的那个
    expect(drafts()[0].previewUrl).toBe('/api/files/edited-id-clip.mov')

    // 不剪了：不用重传，发原片，看回本机的
    setVideoEdit('c1', key, null)
    expect(drafts()[0].attachment?.id).toBe('id-clip.mov')
    expect(drafts()[0].previewUrl).toBe('blob:clip')
    expect(takeDrafts('c1').map((a) => a.id)).toEqual(['id-clip.mov'])
  })

  it('a failed cut can be retried without uploading again', async () => {
    URL.createObjectURL = vi.fn(() => 'blob:clip')
    URL.revokeObjectURL = vi.fn()
    vi.mocked(editVideo).mockRejectedValueOnce(new ApiError(503, 'video_edit_busy'))
    addFiles('c1', [new File(['v'], 'clip.mp4', { type: 'video/mp4' })])
    await vi.waitFor(() => expect(drafts()[0].status).toBe('done'))
    setVideoEdit('c1', drafts()[0].key, { startMs: 0, endMs: 900, crop: null, turn: 0, flip: false })
    await vi.waitFor(() => expect(drafts()[0].status).toBe('failed'))
    expect(drafts()[0].errorCode).toBe('video_edit_busy')
    retryUpload('c1', drafts()[0].key)
    await vi.waitFor(() => expect(drafts()[0].status).toBe('done'))
    expect(drafts()[0].attachment?.id).toBe('edited-id-clip.mp4')
  })

  it('skips files over 2 GB and stops at 10 files', () => {
    expect(addFiles('c1', [sized('big.bin', '', 2 * GB + 1), file('ok.txt')])).toBe('too_large')
    expect(drafts().map((d) => d.name)).toEqual(['ok.txt'])
    const many = Array.from({ length: 12 }, (_, i) => file(`${i}.txt`))
    expect(addFiles('c1', many)).toBe('too_many')
    expect(drafts()).toHaveLength(10)
  })

  it('any kind of file can be up to 2 GB', () => {
    expect(addFiles('c1', [sized('KH总结1.0.mp4', 'video/mp4', 2 * GB)])).toBeNull()
    expect(addFiles('c1', [sized('big.zip', 'application/zip', GB)])).toBeNull()
    expect(drafts().map((d) => d.name)).toEqual(['KH总结1.0.mp4', 'big.zip'])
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
    expect(replaceDraftFile('c1', key, sized('big.png', 'image/png', 2 * GB + 1))).toBe('too_large')
    expect(drafts()[0].name).toBe('a.png')
  })

  it('removes a draft', () => {
    addFiles('c1', [file('a.txt')])
    removeDraft('c1', drafts()[0].key)
    expect(drafts()).toEqual([])
  })
})
