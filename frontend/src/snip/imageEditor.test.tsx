import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ImageEditor } from './ImageEditor'

// jsdom 里读不出图片：直接给一张 800×600 的空画布
vi.mock('./loadImage', () => ({
  loadForEditing: vi.fn(async () => {
    const source = document.createElement('canvas')
    source.width = 800
    source.height = 600
    return { source, width: 800, height: 600 }
  }),
}))

beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) {
    this.setAttribute('open', '')
  }
  HTMLDialogElement.prototype.close = function (this: HTMLDialogElement) {
    this.removeAttribute('open')
    this.dispatchEvent(new Event('close'))
  }
  // jsdom 没有 canvas：画图的方法都是空的，导出给一段假的 PNG
  const ctx = new Proxy({} as Record<string | symbol, unknown>, {
    get: (target, key) => {
      if (key === 'getTransform') return () => ({ a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 })
      if (!(key in target)) target[key] = vi.fn()
      return target[key]
    },
    set: () => true,
  })
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(ctx as never)
  vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation((done, type) => done(new Blob(['img'], { type })))
})

afterEach(() => vi.restoreAllMocks())

const shot = () => new File(['x'], 'shot.webp', { type: 'image/webp' })

async function openEditor() {
  const onDone = vi.fn()
  const onClose = vi.fn()
  render(<ImageEditor file={shot()} onClose={onClose} onDone={onDone} />)
  const canvas = await screen.findByRole('img', { name: 'Image being edited' })
  return { canvas, onDone, onClose }
}

describe('ImageEditor', () => {
  it('is a box in the middle by default; can fill the window, or lie over just the chat', async () => {
    const { unmount } = render(<ImageEditor file={shot()} onClose={vi.fn()} onDone={vi.fn()} />)
    await screen.findByRole('img', { name: 'Image being edited' })
    expect(document.querySelector('.image-editor-dialog')).not.toHaveClass('is-full', 'is-pane')
    unmount()

    const full = render(<ImageEditor file={shot()} place="full" onClose={vi.fn()} onDone={vi.fn()} />)
    await screen.findByRole('img', { name: 'Image being edited' })
    expect(document.querySelector('.image-editor-dialog')).toHaveClass('is-full')
    full.unmount()

    render(<ImageEditor file={shot()} place={{ top: 60, left: 300, width: 900, height: 740 }} onClose={vi.fn()} onDone={vi.fn()} />)
    await screen.findByRole('img', { name: 'Image being edited' })
    const pane = document.querySelector<HTMLElement>('.image-editor-dialog')!
    expect(pane).toHaveClass('is-pane')
    expect([pane.style.top, pane.style.left, pane.style.width, pane.style.height]).toEqual(['60px', '300px', '900px', '740px'])
  })

  it('closes without a new file when nothing was changed', async () => {
    const { onDone, onClose } = await openEditor()
    expect(screen.getByRole('button', { name: 'Undo' })).toBeDisabled()
    fireEvent.click(screen.getByRole('button', { name: 'Done' }))
    expect(onClose).toHaveBeenCalled()
    expect(onDone).not.toHaveBeenCalled()
  })

  it('draws a box, undoes and redoes it, and hands over a PNG', async () => {
    const { canvas, onDone } = await openEditor()
    expect(screen.getByRole('button', { name: 'Box' })).toHaveAttribute('aria-pressed', 'true')
    fireEvent.pointerDown(canvas, { button: 0, clientX: 10, clientY: 10, pointerId: 1 })
    fireEvent.pointerMove(canvas, { clientX: 120, clientY: 90, pointerId: 1 })
    fireEvent.pointerUp(canvas, { pointerId: 1 })
    const undo = screen.getByRole('button', { name: 'Undo' })
    expect(undo).toBeEnabled()
    fireEvent.click(undo)
    expect(undo).toBeDisabled()
    fireEvent.keyDown(canvas, { key: 'y', ctrlKey: true })
    expect(undo).toBeEnabled()
    fireEvent.click(screen.getByRole('button', { name: 'Done' }))
    await waitFor(() => expect(onDone).toHaveBeenCalled())
    const edited = onDone.mock.calls[0][0] as File
    expect(edited.name).toBe('shot.png')
    expect(edited.type).toBe('image/png')
  })

  it('Ctrl+Z still undoes after clicking an empty spot (focus left the editor)', async () => {
    const { canvas } = await openEditor()
    fireEvent.pointerDown(canvas, { button: 0, clientX: 10, clientY: 10, pointerId: 1 })
    fireEvent.pointerMove(canvas, { clientX: 120, clientY: 90, pointerId: 1 })
    fireEvent.pointerUp(canvas, { pointerId: 1 })
    const undo = screen.getByRole('button', { name: 'Undo' })
    expect(undo).toBeEnabled()
    // 点了图外面的空白：焦点落到 <body>，按键从那里来
    ;(document.activeElement as HTMLElement | null)?.blur()
    fireEvent.keyDown(document.body, { key: 'z', ctrlKey: true })
    expect(undo).toBeDisabled()
    fireEvent.keyDown(document.body, { key: 'z', ctrlKey: true, shiftKey: true })
    expect(undo).toBeEnabled()
  })

  it('a click without dragging draws nothing', async () => {
    const { canvas } = await openEditor()
    fireEvent.click(screen.getByRole('button', { name: 'Arrow' }))
    fireEvent.pointerDown(canvas, { button: 0, clientX: 10, clientY: 10, pointerId: 1 })
    fireEvent.pointerUp(canvas, { pointerId: 1 })
    expect(screen.getByRole('button', { name: 'Undo' })).toBeDisabled()
  })

  it('writes text: Enter places it, Esc throws it away without closing the editor', async () => {
    const { canvas, onClose } = await openEditor()
    fireEvent.click(screen.getByRole('button', { name: 'Text' }))
    // 文字和画笔有颜色可选，裁剪没有
    expect(screen.getByRole('button', { name: 'Yellow' })).toBeInTheDocument()
    fireEvent.pointerDown(canvas, { button: 0, clientX: 30, clientY: 40, pointerId: 1 })
    const box = screen.getByRole('textbox', { name: 'Text on the image' })
    expect(box).toHaveFocus()
    fireEvent.change(box, { target: { value: 'look here' } })
    fireEvent.keyDown(box, { key: 'Enter' })
    expect(screen.queryByRole('textbox', { name: 'Text on the image' })).toBeNull()
    expect(screen.getByRole('button', { name: 'Undo' })).toBeEnabled()

    fireEvent.pointerDown(canvas, { button: 0, clientX: 200, clientY: 40, pointerId: 1 })
    fireEvent.change(screen.getByRole('textbox', { name: 'Text on the image' }), { target: { value: 'nope' } })
    fireEvent.keyDown(screen.getByRole('textbox', { name: 'Text on the image' }), { key: 'Escape' })
    expect(screen.queryByRole('textbox', { name: 'Text on the image' })).toBeNull()
    expect(onClose).not.toHaveBeenCalled()
    // 撤销一次就回到没写字的样子：放弃的那段没进历史
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }))
    expect(screen.getByRole('button', { name: 'Undo' })).toBeDisabled()
  })

  const drag = (on: Element, from: [number, number], to: [number, number], pointerType = 'touch') => {
    fireEvent.pointerDown(on, { button: 0, clientX: from[0], clientY: from[1], pointerId: 1, pointerType })
    fireEvent.pointerMove(on, { clientX: to[0], clientY: to[1], pointerId: 1, pointerType })
    fireEvent.pointerUp(on, { pointerId: 1, pointerType })
  }
  const grips = () => [...document.querySelectorAll<HTMLElement>('.image-editor-grip')].map((g) => [parseFloat(g.style.left), parseFloat(g.style.top)])

  it('a finger moves the box just drawn from inside, and resizes it by a corner', async () => {
    const { canvas } = await openEditor()
    drag(canvas, [100, 100], [300, 250])
    expect(grips()).toEqual([[100, 100], [300, 100], [300, 250], [100, 250]])
    drag(canvas, [200, 180], [240, 200])
    expect(grips()).toEqual([[140, 120], [340, 120], [340, 270], [140, 270]])
    drag(canvas, [340, 270], [400, 300])
    expect(grips()).toContainEqual([140, 120])
    expect(grips()).toContainEqual([400, 300])
    // 画、挪、改大小各是一步
    const undo = screen.getByRole('button', { name: 'Undo' })
    fireEvent.click(undo)
    fireEvent.click(undo)
    expect(undo).toBeEnabled()
    fireEvent.click(undo)
    expect(undo).toBeDisabled()
  })

  it('a mouse still draws a new box inside the selected one', async () => {
    const { canvas } = await openEditor()
    drag(canvas, [100, 100], [400, 400], 'mouse')
    drag(canvas, [200, 200], [300, 300], 'mouse')
    expect(grips()[0]).toEqual([200, 200])
  })

  it('text can be dragged while typing and after; a tap opens it again', async () => {
    const { canvas } = await openEditor()
    fireEvent.click(screen.getByRole('button', { name: 'Text' }))
    fireEvent.pointerDown(canvas, { button: 0, clientX: 100, clientY: 100, pointerId: 1, pointerType: 'touch' })
    const typing = () => screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Text on the image' })
    fireEvent.change(typing(), { target: { value: 'hello' } })
    drag(typing(), [110, 110], [160, 130])
    expect([typing().style.left, typing().style.top]).toEqual(['150px', '120px'])
    fireEvent.keyDown(typing(), { key: 'Enter' })

    drag(canvas, [160, 130], [260, 230])
    const chosen = document.querySelector<HTMLElement>('.image-editor-chosen')!
    expect([chosen.style.left, chosen.style.top]).toEqual(['250px', '220px'])
    expect(screen.queryByRole('textbox', { name: 'Text on the image' })).toBeNull()

    // 点一下接着改，还在原来的地方；删光就没有这段字了
    drag(canvas, [260, 230], [260, 230])
    expect(typing()).toHaveValue('hello')
    expect([typing().style.left, typing().style.top]).toEqual(['250px', '220px'])
    fireEvent.change(typing(), { target: { value: '' } })
    fireEvent.keyDown(typing(), { key: 'Enter' })
    expect(document.querySelector('.image-editor-chosen')).toBeNull()
  })

  it('crop has no colors; a crop alone counts as a change', async () => {
    const { canvas, onDone } = await openEditor()
    fireEvent.click(screen.getByRole('button', { name: 'Crop' }))
    expect(screen.queryByRole('button', { name: 'Yellow' })).toBeNull()
    fireEvent.pointerDown(canvas, { button: 0, clientX: 100, clientY: 100, pointerId: 1 })
    fireEvent.pointerMove(canvas, { clientX: 300, clientY: 250, pointerId: 1 })
    fireEvent.pointerUp(canvas, { pointerId: 1 })
    fireEvent.click(screen.getByRole('button', { name: 'Done' }))
    await waitFor(() => expect(onDone).toHaveBeenCalled())
  })

  it('crop can rotate, flip and pick a ratio; reset puts it back', async () => {
    const { canvas, onDone } = await openEditor()
    fireEvent.click(screen.getByRole('button', { name: 'Crop' }))
    const reset = screen.getByRole('button', { name: 'Reset' })
    expect(reset).toBeDisabled()
    // 800×600 的图往左转：画布变成竖的 600×800
    fireEvent.click(screen.getByRole('button', { name: 'Rotate left' }))
    expect(canvas).toHaveAttribute('width', '600')
    expect(canvas).toHaveAttribute('height', '800')
    fireEvent.click(screen.getByRole('button', { name: 'Flip' }))
    fireEvent.click(screen.getByRole('button', { name: '1:1' }))
    expect(screen.getByRole('button', { name: '1:1' })).toHaveAttribute('aria-pressed', 'true')
    // 换到别的工具：只显示裁好的那块（600×600）
    fireEvent.click(screen.getByRole('button', { name: 'Box' }))
    expect(canvas).toHaveAttribute('width', '600')
    expect(canvas).toHaveAttribute('height', '600')
    fireEvent.click(screen.getByRole('button', { name: 'Crop' }))
    fireEvent.click(screen.getByRole('button', { name: 'Reset' }))
    expect(canvas).toHaveAttribute('width', '800')
    expect(screen.getByRole('button', { name: 'Free' })).toHaveAttribute('aria-pressed', 'true')
    // 撤销一步回到转过、翻过、裁成方的样子
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }))
    expect(canvas).toHaveAttribute('width', '600')
    fireEvent.click(screen.getByRole('button', { name: 'Done' }))
    await waitFor(() => expect(onDone).toHaveBeenCalled())
  })

  it('a rotation alone counts as a change', async () => {
    const { onDone } = await openEditor()
    fireEvent.click(screen.getByRole('button', { name: 'Crop' }))
    fireEvent.click(screen.getByRole('button', { name: 'Rotate left' }))
    fireEvent.click(screen.getByRole('button', { name: 'Done' }))
    await waitFor(() => expect(onDone).toHaveBeenCalled())
  })
})

describe('ImageEditor for a fresh screenshot', () => {
  afterEach(() => vi.unstubAllGlobals())

  const png = () => new File(['x'], 'screenshot-1.png', { type: 'image/png' })

  it('starts on crop and hands over the screenshot even when nothing was changed', async () => {
    const onDone = vi.fn()
    render(<ImageEditor file={png()} screenshot onClose={vi.fn()} onDone={onDone} />)
    await screen.findByRole('img', { name: 'Image being edited' })
    expect(screen.getByRole('heading', { name: 'Screenshot' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Crop' })).toHaveAttribute('aria-pressed', 'true')
    fireEvent.click(screen.getByRole('button', { name: 'Add to message' }))
    expect(onDone).toHaveBeenCalledWith(expect.objectContaining({ name: 'screenshot-1.png' }))
  })

  it('copies the image as PNG', async () => {
    const write = vi.fn(async () => undefined)
    vi.stubGlobal('isSecureContext', true)
    vi.stubGlobal('ClipboardItem', class {
      items: Record<string, Blob>
      constructor(items: Record<string, Blob>) {
        this.items = items
      }
    })
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { write } })
    const onCopied = vi.fn()
    render(<ImageEditor file={png()} screenshot onClose={vi.fn()} onDone={vi.fn()} onCopied={onCopied} />)
    await screen.findByRole('img', { name: 'Image being edited' })
    fireEvent.click(screen.getByRole('button', { name: 'Copy' }))
    await waitFor(() => expect(onCopied).toHaveBeenCalledWith('copied'))
    expect(write).toHaveBeenCalled()
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: undefined })
  })

  it('offers a download instead where the clipboard cannot take images', async () => {
    vi.stubGlobal('isSecureContext', false)
    URL.createObjectURL = vi.fn(() => 'blob:x')
    URL.revokeObjectURL = vi.fn()
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined)
    const onCopied = vi.fn()
    render(<ImageEditor file={png()} screenshot onClose={vi.fn()} onDone={vi.fn()} onCopied={onCopied} />)
    await screen.findByRole('img', { name: 'Image being edited' })
    fireEvent.click(screen.getByRole('button', { name: 'Download' }))
    await waitFor(() => expect(onCopied).toHaveBeenCalledWith('downloaded'))
    expect(click).toHaveBeenCalled()
  })
})
