import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Me } from '../api/types'
import i18n from '../i18n'
import { renderAt } from '../test/render'

const me = (patch: Partial<Me> = {}): Me => ({
  id: 'u1',
  email: 'hms@example.com',
  displayName: 'HONG MING SOON',
  companyName: 'Kunzz Holdings Sdn.Bhd',
  role: 'employee',
  locale: 'zh-CN',
  theme: 'system',
  policyAccepted: true,
  avatarUrl: null,
  ...patch,
})

/** 假后端：PATCH /api/me 原样返回合并后的用户；工作时间 PUT 后 GET 拿到的是新的 */
function backend(current: Me) {
  let hours = { timeZone: 'Asia/Kuala_Lumpur', workDays: [1, 2, 3, 4, 5], workStart: '09:00', workEnd: '18:00' }
  return (url: string, init?: RequestInit) => {
    const method = init?.method ?? 'GET'
    if (url === '/api/me/avatar' && method === 'PUT') return { status: 200, body: { avatarUrl: '/api/users/u1/avatar/0123456789' } }
    if (url === '/api/me/avatar' && method === 'DELETE') return { status: 204 }
    if (url === '/api/me/cover' && method === 'PUT') return { status: 200, body: { coverUrl: '/api/users/u1/cover/abcdef0123' } }
    if (url === '/api/me/cover' && method === 'DELETE') return { status: 204 }
    if (url === '/api/me' && method === 'PATCH') return { status: 200, body: { ...current, ...JSON.parse(init!.body as string) } }
    if (url === '/api/me') return { status: 200, body: current }
    if (url === '/api/teams') return { status: 200, body: [] }
    if (url === '/api/calendar/settings') return { status: 200, body: hours }
    if (url === '/api/calendar/settings/work-hours' && method === 'PUT') {
      hours = { ...hours, ...JSON.parse(init!.body as string) }
      return { status: 200, body: hours }
    }
    if (url === '/api/auth/csrf') return { status: 204 }
    return { status: 404, body: { code: 'unknown' } }
  }
}

describe('profile page', () => {
  beforeEach(() => i18n.changeLanguage('zh'))
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('name is read-only', async () => {
    renderAt('/profile', backend(me()))

    // 设置左栏也有名字，这里只看右边的内容
    await screen.findByRole('main')
    const name = await within(screen.getByRole('main')).findByText('HONG MING SOON')
    expect(name.tagName).not.toBe('INPUT')
    for (const text of ['Kunzz Holdings Sdn.Bhd', 'hms@example.com']) {
      expect(screen.getByText(text)).toBeInTheDocument()
    }
    // 2026-12 改版：唯一的输入框是电话（那一行本身就能改）；邮箱带锁，名字不能改
    expect(screen.queryAllByRole('textbox').map((box) => box.getAttribute('aria-label'))).toEqual(['电话'])
    expect(screen.queryByRole('button', { name: '保存名字' })).not.toBeInTheDocument()
    expect(screen.getByLabelText('只有管理员能改')).toBeInTheDocument()
  })

  // 2026-12：电话没有保存按钮，离开输入框（或回车）就存；格式不对不存
  it('shows the department read-only, and saves the phone when leaving the box', async () => {
    const { fetchMock } = renderAt('/profile', backend(me({ department: { id: 'd1', nameZh: '财务部', nameEn: 'Finance' }, phone: null })))

    expect(await within(await screen.findByRole('main')).findByText('财务部')).toBeInTheDocument()
    expect(screen.getByPlaceholderText('还没填电话')).toBeInTheDocument()
    const phone = screen.getByLabelText('电话')
    expect(screen.queryByRole('button', { name: /保存/ })).not.toBeInTheDocument()
    const patched = () => fetchMock.mock.calls.some(([, init]) => (init as RequestInit | undefined)?.method === 'PATCH')

    fireEvent.change(phone, { target: { value: '12#3' } })
    expect(screen.getByText('电话只能有数字、空格和 + - ( )')).toBeInTheDocument()
    fireEvent.blur(phone)
    expect(patched()).toBe(false)

    fireEvent.change(phone, { target: { value: ' +60 12-345 678 ' } })
    fireEvent.blur(phone)
    await waitFor(() => expect(fetchMock.mock.calls.some(([, init]) => (init as RequestInit | undefined)?.method === 'PATCH')).toBe(true))
    const call = fetchMock.mock.calls.find(([, init]) => (init as RequestInit | undefined)?.method === 'PATCH')!
    expect(JSON.parse((call[1] as RequestInit).body as string)).toEqual({ phone: '+60 12-345 678' })
    expect(await screen.findByText(/已保存/)).toBeInTheDocument()
    expect(phone).toHaveValue('+60 12-345 678')
  })

  // 2026-12：工作时间也没有保存按钮，改了停一下就存；下班早于上班不存
  it('saves work hours by itself after a change', async () => {
    const { fetchMock } = renderAt('/profile', backend(me()))
    const puts = () => fetchMock.mock.calls.filter(([url, init]) => url === '/api/calendar/settings/work-hours' && (init as RequestInit)?.method === 'PUT')

    // 2026-12 改版：直接在图上改：标题右边两个时间框，点星期切换上班、休息
    const end = await screen.findByLabelText('下班')
    fireEvent.change(end, { target: { value: '08:00' } })
    expect(screen.getByText('下班时间要晚于上班时间')).toBeInTheDocument()
    await new Promise((r) => setTimeout(r, 800))
    expect(puts()).toHaveLength(0)

    fireEvent.change(end, { target: { value: '17:30' } })
    const saturday = screen.getByRole('button', { name: '周六' })
    expect(saturday).toHaveAttribute('aria-pressed', 'false')
    fireEvent.click(saturday)
    expect(saturday).toHaveAttribute('aria-pressed', 'true')
    await waitFor(() => expect(puts()).toHaveLength(1))
    expect(JSON.parse((puts()[0][1] as RequestInit).body as string)).toEqual({ workDays: [1, 2, 3, 4, 5, 6], workStart: '09:00', workEnd: '17:30' })
    expect(await screen.findByText(/已保存/)).toBeInTheDocument()
  })

  it('the status under my name sets my status', async () => {
    const { fetchMock } = renderAt('/profile', backend(me()))
    const pill = await screen.findByRole('button', { name: /设置状态/ })
    fireEvent.click(pill)
    const menu = await screen.findByRole('menu')
    expect(within(menu).getAllByRole('menuitemradio')).toHaveLength(6)
    fireEvent.click(within(menu).getByRole('menuitemradio', { name: /请勿打扰/ }))
    await waitFor(() => expect(fetchMock.mock.calls.some(([url, init]) => String(url).endsWith('/api/me/presence') && (init as RequestInit | undefined)?.method === 'PUT')).toBe(true))
    expect(screen.queryByRole('radiogroup', { name: '设置状态' })).not.toBeInTheDocument()
  })

  it('has no username row', async () => {
    renderAt('/profile', backend(me()))

    await screen.findByText('Kunzz Holdings Sdn.Bhd')
    expect(screen.queryByText('用户名')).not.toBeInTheDocument()
  })

  // 2026-12 改版：主题在「外观」里（夜间 / 浅色 / 跟随系统三张卡片）
  it('theme still saves', async () => {
    const { fetchMock } = renderAt('/settings/appearance', backend(me()))

    const group = await screen.findByRole('radiogroup', { name: '主题' })
    fireEvent.click(within(group).getByLabelText('夜间'))

    await waitFor(() => expect(fetchMock.mock.calls.some(([, init]) => (init as RequestInit | undefined)?.method === 'PATCH')).toBe(true))
    const call = fetchMock.mock.calls.find(([, init]) => (init as RequestInit | undefined)?.method === 'PATCH')!
    const body = JSON.parse((call[1] as RequestInit).body as string)
    expect(body).toEqual({ theme: 'dark' })
    expect(body).not.toHaveProperty('displayName')
  })

  it('rejects files over 10 MB', async () => {
    const bitmap = vi.fn()
    vi.stubGlobal('createImageBitmap', bitmap)
    const { fetchMock } = renderAt('/profile', backend(me()))

    await screen.findByRole('button', { name: '上传照片' })
    const big = new File(['x'], 'big.jpg', { type: 'image/jpeg' })
    Object.defineProperty(big, 'size', { value: 10 * 1024 * 1024 + 1 })
    fireEvent.change(fileInput(), { target: { files: [big] } })

    expect(await screen.findByText('图片不能超过 10 MB')).toBeInTheDocument()
    expect(bitmap).not.toHaveBeenCalled()
    expect(avatarCalls(fetchMock)).toHaveLength(0)
    expect(screen.queryByText('调整头像照片')).not.toBeInTheDocument()
  })

  it('rejects files that are not pictures', async () => {
    const bitmap = vi.fn()
    vi.stubGlobal('createImageBitmap', bitmap)
    const { fetchMock } = renderAt('/profile', backend(me()))

    await screen.findByRole('button', { name: '上传照片' })
    fireEvent.change(fileInput(), { target: { files: [new File(['GIF89a'], 'a.gif', { type: 'image/gif' })] } })

    expect(await screen.findByText('只能选 JPG、PNG 或 WebP 图片')).toBeInTheDocument()
    expect(bitmap).not.toHaveBeenCalled()
    expect(avatarCalls(fetchMock)).toHaveLength(0)
  })

  it('upload sends a jpeg', async () => {
    const close = vi.fn()
    const bitmap = vi.fn(async () => ({ width: 800, height: 600, close }))
    vi.stubGlobal('createImageBitmap', bitmap)
    const drawImage = vi.fn()
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(
      () => ({ drawImage, fillRect: vi.fn(), clearRect: vi.fn() }) as unknown as CanvasRenderingContext2D,
    )
    const toBlob = vi
      .spyOn(HTMLCanvasElement.prototype, 'toBlob')
      .mockImplementation((done: BlobCallback, type?: string) => done(new Blob(['jpeg'], { type })))
    const { fetchMock } = renderAt('/profile', backend(me()))

    await screen.findByRole('button', { name: '上传照片' })
    const photo = new File(['png'], 'me.png', { type: 'image/png' })
    fireEvent.change(fileInput(), { target: { files: [photo] } })

    const dialog = (await screen.findByText('调整头像照片')).closest('dialog')!
    expect(bitmap).toHaveBeenCalledWith(photo, { imageOrientation: 'from-image' })
    fireEvent.click(within(dialog).getByRole('button', { name: '保存', hidden: true }))

    await waitFor(() => expect(avatarCalls(fetchMock, 'PUT')).toHaveLength(1))
    expect(toBlob).toHaveBeenCalledWith(expect.any(Function), 'image/jpeg', 0.9)
    // 最后一次画的是 512×512 的导出画布
    expect(drawImage.mock.calls.at(-1)!.slice(5)).toEqual([0, 0, 512, 512])
    const form = (avatarCalls(fetchMock, 'PUT')[0][1] as RequestInit).body as FormData
    const sent = form.get('file') as File
    expect(sent.type).toBe('image/jpeg')
    await waitFor(() => expect(screen.queryByText('调整头像照片')).not.toBeInTheDocument())
    expect(close).toHaveBeenCalled()
    expect(await screen.findByRole('button', { name: '换照片' })).toBeInTheDocument()
  })

  it('changes and removes the cover photo', async () => {
    vi.stubGlobal('createImageBitmap', vi.fn(async () => ({ width: 1200, height: 900, close: vi.fn() })))
    const drawImage = vi.fn()
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(
      () => ({ drawImage, fillRect: vi.fn(), clearRect: vi.fn() }) as unknown as CanvasRenderingContext2D,
    )
    vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation((done: BlobCallback, type?: string) =>
      done(new Blob(['jpeg'], { type })),
    )
    const { fetchMock } = renderAt('/profile', backend(me()))
    const cover = (method: string) => fetchMock.mock.calls.filter(([u, i]) => u === '/api/me/cover' && (i?.method ?? 'GET') === method)

    await screen.findByRole('button', { name: '换封面' })
    expect(screen.queryByRole('button', { name: '删除封面' })).not.toBeInTheDocument()
    const input = document.querySelector<HTMLInputElement>('.profile-cover-wrap input[type="file"]')!
    fireEvent.change(input, { target: { files: [new File(['png'], 'c.png', { type: 'image/png' })] } })

    // 弹窗里先是盖满框（4:1）的中间一块，点保存才传
    const dialog = (await screen.findByText('调整封面')).closest('dialog')!
    fireEvent.click(within(dialog).getByRole('button', { name: '保存', hidden: true }))
    await waitFor(() => expect(cover('PUT')).toHaveLength(1))
    // 1200×900 的图取中间 4:1 的一块（1200×300，从第 300 行起），画成 1600×400
    expect(drawImage.mock.calls.at(-1)!.slice(1)).toEqual([0, 300, 1200, 300, 0, 0, 1600, 400])
    fireEvent.click(await screen.findByRole('button', { name: '删除封面' }))
    await waitFor(() => expect(cover('DELETE')).toHaveLength(1))
    await waitFor(() => expect(screen.queryByRole('button', { name: '删除封面' })).not.toBeInTheDocument())
  })

  it('shows what the server says is wrong with the picture', async () => {
    vi.stubGlobal('createImageBitmap', vi.fn(async () => ({ width: 800, height: 600, close: vi.fn() })))
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(
      () => ({ drawImage: vi.fn(), fillRect: vi.fn(), clearRect: vi.fn() }) as unknown as CanvasRenderingContext2D,
    )
    vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation((done: BlobCallback, type?: string) =>
      done(new Blob(['jpeg'], { type })),
    )
    const base = backend(me())
    renderAt('/profile', (url, init) =>
      url === '/api/me/avatar' && init?.method === 'PUT' ? { status: 400, body: { code: 'invalid_image' } } : base(url, init),
    )

    await screen.findByRole('button', { name: '上传照片' })
    fireEvent.change(fileInput(), { target: { files: [new File(['png'], 'me.png', { type: 'image/png' })] } })
    const dialog = (await screen.findByText('调整头像照片')).closest('dialog')!
    fireEvent.click(within(dialog).getByRole('button', { name: '保存', hidden: true }))

    expect(await within(dialog).findByText('这张图片打不开，换一张 JPG 或 PNG')).toBeInTheDocument()
  })

  it('delete asks first', async () => {
    const { fetchMock } = renderAt('/profile', backend(me({ avatarUrl: '/api/users/u1/avatar/0123456789' })))

    fireEvent.click(await screen.findByRole('button', { name: '删除照片' }))
    expect(avatarCalls(fetchMock, 'DELETE')).toHaveLength(0)

    const dialog = (await screen.findByText('删除头像照片？')).closest('dialog')!
    fireEvent.click(within(dialog).getByRole('button', { name: '确认删除', hidden: true }))

    await waitFor(() => expect(avatarCalls(fetchMock, 'DELETE')).toHaveLength(1))
    expect(await screen.findByRole('button', { name: '上传照片' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '删除照片' })).not.toBeInTheDocument()
  })

  it('no delete without a photo', async () => {
    renderAt('/profile', backend(me()))

    await screen.findByRole('button', { name: '上传照片' })
    expect(screen.queryByRole('button', { name: '删除照片' })).not.toBeInTheDocument()
  })
})

const fileInput = () => document.querySelector<HTMLInputElement>('.profile-card input[type="file"]')!

const avatarCalls = (fetchMock: ReturnType<typeof renderAt>['fetchMock'], method?: string) =>
  fetchMock.mock.calls.filter(([url, init]) => {
    const m = (init as RequestInit | undefined)?.method
    return url === '/api/me/avatar' && m !== undefined && (method === undefined || m === method)
  })
