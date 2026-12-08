import { act, render, screen, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import i18n from '../i18n'
import { loadEmoji, type EmojiSet } from './emoji'
import { SpriteLoader, useEmojiSprites, type SpriteBackend } from './emojiSprites'

/** 假的画图和存储：draw 记下画了什么，等测试放行才画完 */
function fakeBackend(stored: Record<string, Blob> = {}) {
  const drawn: string[][] = []
  const pending: (() => void)[] = []
  const backend: SpriteBackend = {
    draw: (list) => {
      drawn.push(list)
      return new Promise((ok) => pending.push(() => ok(new Blob([list.join('')]))))
    },
    load: async (key) => stored[key],
    save: async (key, blob) => {
      stored[key] = blob
    },
    prune: async () => {},
  }
  /** 让排着的画完一张（再等它处理完） */
  const finishOne = async () => {
    await vi.waitFor(() => expect(pending.length).toBeGreaterThan(0))
    await act(async () => {
      pending.shift()!()
      await new Promise((r) => setTimeout(r, 0))
    })
  }
  return { backend, drawn, stored, finishOne }
}

let n = 0
const url = () => `blob:sprite-${n++}`

describe('emoji sprites', () => {
  let set: EmojiSet
  beforeEach(async () => {
    set = await loadEmoji()
    useEmojiSprites.setState({ urls: {}, failed: false })
  })

  it('puts every emoji at a fixed place, 48 to a sheet', () => {
    const loader = new SpriteLoader(set, fakeBackend().backend, 'p', url)
    const all = set.categories.flatMap((c) => c.list.map((i) => i.emoji))
    expect(loader.count).toBe(Math.ceil(all.length / 48))
    expect(loader.position(all[0])).toEqual({ sprite: 0, col: 0, row: 0 })
    expect(loader.position(all[9])).toEqual({ sprite: 0, col: 1, row: 1 })
    expect(loader.position(all[50])).toEqual({ sprite: 1, col: 2, row: 0 })
    expect(loader.position('not an emoji')).toBeUndefined()
    expect(loader.spritesOf([all[50], all[0], all[1], all[100]])).toEqual([1, 0, 2])
  })

  it('draws what I am looking at first, then saves it so next time needs no drawing', async () => {
    const { backend, drawn, stored, finishOne } = fakeBackend()
    const loader = new SpriteLoader(set, backend, 'p', url)
    loader.want([0, 1, 2])
    loader.want([5])
    await finishOne() // 0 已经开始画了
    await finishOne() // 然后是刚点的 5
    // 0 先、刚点的 5 插到前面，接着才是 1
    expect(drawn.map((list) => loader.position(list[0])!.sprite)).toEqual([0, 5, 1])
    expect(Object.keys(useEmojiSprites.getState().urls).map(Number).sort()).toEqual([0, 5])
    expect(Object.keys(stored).sort()).toEqual(['p|0', 'p|5'])

    // 再要已经有的不会重画
    await finishOne()
    await finishOne()
    loader.want([0, 1])
    await new Promise((r) => setTimeout(r, 0))
    expect(drawn).toHaveLength(4)

    // 下次打开（新的 loader，存的还在）：直接用存的
    useEmojiSprites.setState({ urls: {}, failed: false })
    const again = fakeBackend(stored)
    new SpriteLoader(set, again.backend, 'p', url).want([0, 5])
    await vi.waitFor(() => expect(Object.keys(useEmojiSprites.getState().urls)).toHaveLength(2))
    expect(again.drawn).toHaveLength(0)
  })

  it('falls back to plain emoji text when drawing fails', async () => {
    const backend: SpriteBackend = {
      draw: () => Promise.reject(new Error('no font')),
      load: async () => undefined,
      save: async () => {},
      prune: async () => {},
    }
    new SpriteLoader(set, backend, 'p', url).want([0])
    await vi.waitFor(() => expect(useEmojiSprites.getState().failed).toBe(true))
  })
})

describe('EmojiPanel with sprites', () => {
  it('shows a loading dot until the sheet is drawn, then the picture; buttons keep their names', async () => {
    await i18n.changeLanguage('zh')
    useEmojiSprites.setState({ urls: {}, failed: false })
    const fake = fakeBackend()
    const set = await loadEmoji()
    const loader = new SpriteLoader(set, fake.backend, 'p', url)
    vi.resetModules()
    vi.doMock('./emojiSprites', async (orig) => ({
      ...(await orig<typeof import('./emojiSprites')>()),
      spriteLoader: (s: EmojiSet | null) => (s ? loader : null),
    }))
    const { EmojiPanel } = await import('./EmojiPanel')
    const { useEmojiSprites: store } = await import('./emojiSprites')
    store.setState({ urls: {}, failed: false })

    const { container } = render(<EmojiPanel onPick={() => {}} />)
    const smileys = await screen.findByRole('region', { name: '笑脸和心情' })
    const grin = within(smileys).getByRole('button', { name: '😀' })
    expect(grin.querySelector('.emoji-loading')).not.toBeNull()

    // 第一张画好：😀 换成拼图里的第一格，别的分类还在等
    await act(async () => {
      store.setState((s) => ({ urls: { ...s.urls, 0: 'blob:first' } }))
    })
    const face = grin.querySelector<HTMLElement>('.emoji-sprite')!
    expect(face.style.backgroundImage).toContain('blob:first')
    expect(face.style.backgroundPosition).toBe('0px 0px')
    const animals = screen.getByRole('region', { name: '动物和自然' })
    expect(within(animals).getByRole('button', { name: '🐼' }).querySelector('.emoji-loading')).not.toBeNull()
    expect(container.querySelectorAll('.emoji-sprite').length).toBeGreaterThan(40)

    // 画不出来：全部退回用字
    await act(async () => {
      store.setState({ failed: true })
    })
    expect(within(smileys).getByRole('button', { name: '😀' }).textContent).toBe('😀')
    vi.doUnmock('./emojiSprites')
  })
})
