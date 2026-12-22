import { IDBFactory } from 'fake-indexeddb'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { uploadFile } from '../api/files'

vi.mock('../api/files', async (original) => ({
  ...(await original<typeof import('../api/files')>()),
  uploadFile: vi.fn(async (_c: string, file: File) => ({
    id: `id-${file.name}`, fileName: file.name, mimeType: file.type, size: file.size,
    width: null, height: null, image: false, thumbnail: false,
  })),
}))

// 模块里记着打开的库、内存里的草稿：每次重新加载一遍，模拟刷新页面
const reload = async () => {
  vi.resetModules()
  return import('./attachmentDrafts')
}

const image = (name: string) => new File([new Uint8Array(8)], name, { type: 'image/png' })

describe('attachment drafts after a reload', () => {
  beforeEach(() => {
    vi.stubGlobal('indexedDB', new IDBFactory())
    localStorage.clear()
    URL.createObjectURL = vi.fn(() => 'blob:preview')
    URL.revokeObjectURL = vi.fn()
    vi.mocked(uploadFile).mockClear()
  })

  /** 存到本机是异步的：等它写完 */
  const settle = () => new Promise((resolve) => setTimeout(resolve, 50))

  it('puts images back in the same order, already uploaded ones are not uploaded again', async () => {
    const before = await reload()
    await before.restoreAttachmentDrafts('u1')
    before.addFiles('c1', [image('a.png'), image('b.png')])
    await vi.waitFor(() => expect(before.useAttachmentDrafts.getState().byConversation.c1.every((d) => d.status === 'done')).toBe(true))
    await settle()
    expect(uploadFile).toHaveBeenCalledTimes(2)

    const after = await reload()
    await after.restoreAttachmentDrafts('u1')
    const list = after.useAttachmentDrafts.getState().byConversation.c1
    expect(list.map((d) => d.name)).toEqual(['a.png', 'b.png'])
    expect(list.map((d) => d.status)).toEqual(['done', 'done'])
    expect(list[0].attachment?.id).toBe('id-a.png')
    expect(list[0].previewUrl).toBe('blob:preview')
    expect(after.draftFile(list[0].key)?.name).toBe('a.png')
    expect(uploadFile).toHaveBeenCalledTimes(2)
    expect(after.takeDrafts('c1').map((a) => a.id)).toEqual(['id-a.png', 'id-b.png'])
  })

  it('uploads again what never finished', async () => {
    const before = await reload()
    await before.restoreAttachmentDrafts('u1')
    vi.mocked(uploadFile).mockImplementationOnce(() => new Promise(() => {}))
    before.addFiles('c1', [image('slow.png')])
    await settle()

    const after = await reload()
    await after.restoreAttachmentDrafts('u1')
    await vi.waitFor(() => expect(after.useAttachmentDrafts.getState().byConversation.c1[0].status).toBe('done'))
    expect(uploadFile).toHaveBeenCalledTimes(2)
  })

  it('uploads again what was uploaded so long ago the server may have dropped it', async () => {
    const before = await reload()
    await before.restoreAttachmentDrafts('u1')
    before.addFiles('c1', [image('old.png')])
    await vi.waitFor(() => expect(before.useAttachmentDrafts.getState().byConversation.c1[0].status).toBe('done'))
    await settle()

    const now = Date.now()
    vi.spyOn(Date, 'now').mockReturnValue(now + before.REUPLOAD_AFTER_MS + 1)
    const after = await reload()
    await after.restoreAttachmentDrafts('u1')
    await vi.waitFor(() => expect(after.useAttachmentDrafts.getState().byConversation.c1[0].status).toBe('done'))
    expect(uploadFile).toHaveBeenCalledTimes(2)
    vi.restoreAllMocks()
  })

  it('a video comes back with its local preview (first frame, watch before sending); other files without', async () => {
    const before = await reload()
    await before.restoreAttachmentDrafts('u1')
    before.addFiles('c1', [new File([new Uint8Array(8)], 'clip.mp4', { type: 'video/mp4' }), new File(['x'], 'plan.pdf', {
      type: 'application/pdf',
    })])
    await vi.waitFor(() => expect(before.useAttachmentDrafts.getState().byConversation.c1.every((d) => d.status === 'done')).toBe(true))
    await settle()

    const after = await reload()
    await after.restoreAttachmentDrafts('u1')
    const list = after.useAttachmentDrafts.getState().byConversation.c1
    expect(list.map((d) => [d.name, d.type, d.previewUrl])).toEqual([
      ['clip.mp4', 'video/mp4', 'blob:preview'],
      ['plan.pdf', 'application/pdf', null],
    ])
  })

  it('a video is uploaded as it is (the server makes the smaller one to play), also after a reload', async () => {
    const before = await reload()
    await before.restoreAttachmentDrafts('u1')
    // 上传没完就刷新了
    vi.mocked(uploadFile).mockImplementationOnce(() => new Promise(() => {}))
    before.addFiles('c1', [new File([new Uint8Array(20)], 'IMG_0001.MOV', { type: 'video/quicktime' })])
    await vi.waitFor(() => expect(uploadFile).toHaveBeenCalledTimes(1))
    await settle()

    const after = await reload()
    await after.restoreAttachmentDrafts('u1')
    await vi.waitFor(() => expect(after.useAttachmentDrafts.getState().byConversation.c1[0].status).toBe('done'))
    const [d] = after.useAttachmentDrafts.getState().byConversation.c1
    // （fake-indexeddb 存不下 File 的内容，这里只看名字和类型）
    expect([d.name, d.type]).toEqual(['IMG_0001.MOV', 'video/quicktime'])
    expect(vi.mocked(uploadFile).mock.calls[1][1]).toMatchObject({ name: 'IMG_0001.MOV', type: 'video/quicktime' })
  })

  it('sent or removed drafts do not come back', async () => {
    const before = await reload()
    await before.restoreAttachmentDrafts('u1')
    before.addFiles('c1', [image('a.png')])
    before.addFiles('c2', [image('b.png')])
    await settle()
    before.takeDrafts('c1')
    before.removeDraft('c2', before.useAttachmentDrafts.getState().byConversation.c2[0].key)
    await settle()

    const after = await reload()
    await after.restoreAttachmentDrafts('u1')
    expect(after.useAttachmentDrafts.getState().byConversation).toEqual({})
  })

  it('someone else signing in, or signing out, leaves nothing behind', async () => {
    const before = await reload()
    await before.restoreAttachmentDrafts('u1')
    before.addFiles('c1', [image('a.png')])
    await settle()

    const other = await reload()
    await other.restoreAttachmentDrafts('u2')
    expect(other.useAttachmentDrafts.getState().byConversation).toEqual({})
    const back = await reload()
    await back.restoreAttachmentDrafts('u1')
    expect(back.useAttachmentDrafts.getState().byConversation).toEqual({})

    back.addFiles('c1', [image('b.png')])
    await settle()
    await back.forgetAttachmentDrafts()
    expect(back.useAttachmentDrafts.getState().byConversation).toEqual({})
    const last = await reload()
    await last.restoreAttachmentDrafts('u1')
    expect(last.useAttachmentDrafts.getState().byConversation).toEqual({})
  })

  it('works as before when the browser has no IndexedDB', async () => {
    vi.stubGlobal('indexedDB', undefined)
    const m = await reload()
    await m.restoreAttachmentDrafts('u1')
    m.addFiles('c1', [image('a.png')])
    await vi.waitFor(() => expect(m.useAttachmentDrafts.getState().byConversation.c1[0].status).toBe('done'))
  })
  it('a message that was waiting for its upload comes back with its words and @, and is not sent by itself', async () => {
    const before = await reload()
    await before.restoreAttachmentDrafts('u1')
    vi.mocked(uploadFile).mockImplementationOnce(() => new Promise(() => {}))
    before.addFiles('c1', [image('slow.png')])
    before.sendDrafts('c1', { text: 'see this', replyTo: null, picked: [['u2', '@Wang']], pickedAll: null })
    expect(before.useAttachmentDrafts.getState().queued.c1.map((q) => q.state)).toEqual(['waiting'])
    expect(before.useAttachmentDrafts.getState().byConversation.c1).toEqual([])
    await settle()

    const after = await reload()
    await after.restoreAttachmentDrafts('u1')
    const [q] = after.useAttachmentDrafts.getState().queued.c1
    expect(q).toMatchObject({ state: 'restored', text: 'see this', picked: [['u2', '@Wang']], pickedAll: null })
    expect(q.drafts.map((d) => d.name)).toEqual(['slow.png'])
    expect(after.useAttachmentDrafts.getState().byConversation.c1 ?? []).toEqual([])
    // 重新传完也不自动发，等输入框拿回去
    await vi.waitFor(() => expect(after.useAttachmentDrafts.getState().queued.c1[0].drafts[0].status).toBe('done'))
    expect(after.useAttachmentDrafts.getState().queued.c1[0].state).toBe('restored')
    expect(after.takeBackQueued('c1').map((back) => back.text)).toEqual(['see this'])
    expect(after.useAttachmentDrafts.getState().byConversation.c1.map((d) => [d.name, d.status])).toEqual([['slow.png', 'done']])
    expect(after.useAttachmentDrafts.getState().queued.c1).toEqual([])
    await settle()

    // 放回输入框以后就是普通草稿：再刷新一次还在输入框里，不再是等着发的消息
    const again = await reload()
    await again.restoreAttachmentDrafts('u1')
    expect(again.useAttachmentDrafts.getState().queued.c1 ?? []).toEqual([])
    expect(again.useAttachmentDrafts.getState().byConversation.c1.map((d) => d.name)).toEqual(['slow.png'])
  })

  it('messages waiting for uploads in two tabs are both kept', async () => {
    const one = await reload()
    await one.restoreAttachmentDrafts('u1')
    const two = await reload()
    await two.restoreAttachmentDrafts('u1')
    for (const [tab, id] of [[one, 'c1'], [two, 'c2']] as const) {
      vi.mocked(uploadFile).mockImplementationOnce(() => new Promise(() => {}))
      tab.addFiles(id, [image(`${id}.png`)])
      tab.sendDrafts(id, { text: `${id} 的字`, replyTo: null, picked: [], pickedAll: null })
    }
    await settle()
    const after = await reload()
    await after.restoreAttachmentDrafts('u1')
    expect(after.takeBackQueued('c1').map((q) => q.text)).toEqual(['c1 的字'])
    expect(after.takeBackQueued('c2').map((q) => q.text)).toEqual(['c2 的字'])
  })

  it('the words come back even when the file was too big to keep on this device; signing out forgets them', async () => {
    const before = await reload()
    await before.restoreAttachmentDrafts('u1')
    vi.mocked(uploadFile).mockImplementationOnce(() => new Promise(() => {}))
    const big = image('big.png')
    Object.defineProperty(big, 'size', { value: before.PERSIST_MAX_BYTES + 1 })
    before.addFiles('c1', [big])
    before.sendDrafts('c1', { text: 'huge one', replyTo: null, picked: [], pickedAll: null })
    await settle()

    const after = await reload()
    await after.restoreAttachmentDrafts('u1')
    expect(after.useAttachmentDrafts.getState().queued.c1.map((q) => [q.state, q.text, q.drafts.length])).toEqual([['restored', 'huge one', 0]])

    await after.forgetAttachmentDrafts()
    const last = await reload()
    await last.restoreAttachmentDrafts('u1')
    expect(last.useAttachmentDrafts.getState().queued).toEqual({})
  })
})
