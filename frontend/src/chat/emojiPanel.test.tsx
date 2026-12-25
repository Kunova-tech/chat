import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import i18n from '../i18n'
import { EMOJI_CATEGORIES, emojiName, loadEmoji, searchEmoji } from './emoji'
import { Emoji, EmojiText } from './EmojiImg'
import { emojiKey, emojiSrc, splitEmoji } from './emojiImage'
import { EmojiPanel } from './EmojiPanel'
import { seenText } from '../test/emojiText'
import { useRecentEmoji } from './recentEmoji'

describe('emoji data', () => {
  it('has every category, Chinese and English names, and no skin tone variants', async () => {
    const set = await loadEmoji()
    expect(set.categories.map((c) => c.key)).toEqual([...EMOJI_CATEGORIES])
    expect(set.byEmoji.size).toBeGreaterThan(1500)
    for (const c of set.categories) expect(c.list.length).toBeGreaterThan(10)
    expect(set.categories.find((c) => c.key === 'hands')!.list.map((i) => i.emoji)).toContain('👍')
    expect([...set.byEmoji.keys()].some((e) => /[\u{1F3FB}-\u{1F3FF}]/u.test(e))).toBe(false)
    const tear = set.byEmoji.get('🥲')!
    expect(emojiName(tear, 'en')).toBe('Smiling face with tear')
    expect(emojiName(tear, 'zh-CN')).toBe('含泪的笑脸')
    // 原来那 10 个都还在
    for (const e of ['👍', '❤️', '😂', '😆', '😮', '😢', '😡', '🙏', '🎉', '👀']) expect(set.byEmoji.has(e)).toBe(true)
  })

  it('searches Chinese and English names and keywords, names first', async () => {
    const set = await loadEmoji()
    expect(searchEmoji(set, '含泪').map((i) => i.emoji)).toContain('🥲')
    expect(searchEmoji(set, 'TEAR').map((i) => i.emoji)).toContain('🥲')
    expect(searchEmoji(set, 'party')[0].emoji).toBe('🥳')
    expect(searchEmoji(set, '庆祝').map((i) => i.emoji)).toContain('🎉')
    expect(searchEmoji(set, 'thumbs up').map((i) => i.emoji)).toEqual(['👍'])
    expect(searchEmoji(set, '🐼').map((i) => i.emoji)).toEqual(['🐼'])
    expect(searchEmoji(set, '  ')).toEqual([])
    expect(searchEmoji(set, 'zzzqqq')).toEqual([])
  })
})

describe('EmojiPanel', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('zh')
    useRecentEmoji.setState({ list: ['🎉', '👍'] })
  })

  it('shows recent first, then every category; tabs jump and names show on hover', async () => {
    const onPick = vi.fn()
    render(<EmojiPanel onPick={onPick} isPressed={(e) => e === '🎉'} />)
    const recent = screen.getByRole('region', { name: '最近用过' })
    expect(within(recent).getAllByRole('button').map(seenText)).toEqual(['🎉', '👍'])
    expect(within(recent).getByRole('button', { name: '🎉' })).toHaveAttribute('aria-pressed', 'true')

    const animals = await screen.findByRole('region', { name: '动物和自然' })
    expect(within(animals).getByRole('button', { name: '🐼' })).toHaveAttribute('title', '熊猫')
    const tabs = screen.getByRole('toolbar', { name: '表情分类' })
    expect(within(tabs).getAllByRole('button')).toHaveLength(EMOJI_CATEGORIES.length + 1)
    fireEvent.click(within(tabs).getByRole('button', { name: '旗帜' }))
    await waitFor(() => expect(within(tabs).getByRole('button', { name: '旗帜' })).toHaveClass('is-active'))

    fireEvent.click(within(animals).getByRole('button', { name: '🐼' }))
    expect(onPick).toHaveBeenCalledWith('🐼')
  })

  it('search filters the grid and Enter picks the first match', async () => {
    const onPick = vi.fn()
    render(<EmojiPanel onPick={onPick} focusSearch />)
    await screen.findByRole('region', { name: '笑脸和心情' })
    const search = screen.getByRole('searchbox', { name: '找个表情' })
    expect(search).toHaveFocus()

    fireEvent.change(search, { target: { value: '熊猫' } })
    const results = screen.getByRole('region', { name: '搜索结果' })
    expect(within(results).getAllByRole('button').map(seenText)).toEqual(['🐼'])
    expect(screen.queryByRole('region', { name: '最近用过' })).toBeNull()
    fireEvent.keyDown(search, { key: 'Enter' })
    expect(onPick).toHaveBeenCalledWith('🐼')

    fireEvent.change(search, { target: { value: 'zzzqqq' } })
    expect(screen.getByText('没找到这样的表情')).toBeInTheDocument()
  })

  it('Enter in the search never submits the form around it, even with nothing found', async () => {
    const submit = vi.fn((e: { preventDefault: () => void }) => e.preventDefault())
    const onPick = vi.fn()
    render(
      <form onSubmit={submit}>
        <EmojiPanel onPick={onPick} />
      </form>,
    )
    await screen.findByRole('region', { name: '笑脸和心情' })
    const search = screen.getByRole('searchbox', { name: '找个表情' })
    fireEvent.change(search, { target: { value: 'zzzqqq' } })
    // jsdom 不会因为回车自己提交表单：看回车的默认动作有没有被拦下
    expect(fireEvent.keyDown(search, { key: 'Enter' })).toBe(false)
    expect(onPick).not.toHaveBeenCalled()
  })

  it('keeps its order while open: tapping the same place three times picks the same emoji three times', () => {
    const picked: string[] = []
    const pick = (emoji: string) => {
      useRecentEmoji.getState().use(emoji)
      picked.push(emoji)
    }
    const first = render(<EmojiPanel onPick={pick} />)
    const second = () => within(screen.getByRole('region', { name: '最近用过' })).getAllByRole('button')[1]
    for (let i = 0; i < 3; i++) fireEvent.click(second())
    expect(picked).toEqual(['👍', '👍', '👍'])
    // 再打开时刚用过的排第一个
    first.unmount()
    render(<EmojiPanel onPick={pick} />)
    expect(within(screen.getByRole('region', { name: '最近用过' })).getAllByRole('button').map(seenText)).toEqual(['👍', '🎉'])
  })

  it('remembers what I used, newest first, at most 24', () => {
    useRecentEmoji.setState({ list: [] })
    for (let i = 0; i < 30; i++) useRecentEmoji.getState().use(String.fromCodePoint(0x1f600 + i))
    useRecentEmoji.getState().use('😃')
    const list = useRecentEmoji.getState().list
    expect(list).toHaveLength(24)
    expect(list[0]).toBe('😃')
    expect(list.filter((e) => e === '😃')).toHaveLength(1)
    expect(JSON.parse(localStorage.getItem('chat:recent-emoji')!)[0]).toBe('😃')
  })

  it('two tabs: what the other tab just used is kept', () => {
    useRecentEmoji.getState().use('🍌')
    // 另一个标签页里用了 🍎（storage 事件还没到）
    localStorage.setItem('chat:recent-emoji', JSON.stringify(['🍎', '🍌', '👍']))
    useRecentEmoji.getState().use('🎂')
    expect(useRecentEmoji.getState().list).toEqual(['🎂', '🍎', '🍌', '👍'])
    localStorage.setItem('chat:recent-emoji', JSON.stringify(['🦄', '🎂']))
    window.dispatchEvent(new StorageEvent('storage', { key: 'chat:recent-emoji' }))
    expect(useRecentEmoji.getState().list).toEqual(['🦄', '🎂'])
  })
})

describe('emoji images', () => {
  it('names each picture after its code points, without FE0F; emoji without a picture stay text', () => {
    expect(emojiKey('❤️')).toBe('2764')
    expect(emojiSrc('❤️')).toBe('/emoji/noto/2764.webp')
    expect(emojiSrc('❤')).toBe('/emoji/noto/2764.webp')
    expect(emojiSrc('🇲🇾')).toBe('/emoji/noto/1f1f2-1f1fe.webp')
    expect(emojiSrc('🏳️‍🌈')).toBe('/emoji/noto/1f3f3-200d-1f308.webp')
    expect(emojiSrc('👨‍👩‍👧')).toBe('/emoji/noto/1f468-200d-1f469-200d-1f467.webp')
    expect(emojiSrc('👍🏽')).toBeNull() // 换了肤色的没有图
    expect(emojiSrc('a')).toBeNull()
  })

  it('splits text into words and pictures, keeping joined emoji and flags whole', () => {
    expect(splitEmoji('没有表情')).toEqual(['没有表情'])
    expect(splitEmoji('好的👍🏳️‍🌈谢谢🇲🇾')).toEqual(['好的', { emoji: '👍' }, { emoji: '🏳️‍🌈' }, '谢谢', { emoji: '🇲🇾' }])
    // 换了肤色的没有图，留在文字里
    expect(splitEmoji('好的👍🏽')).toEqual(['好的👍🏽'])
  })

  it('shows a loading dot until the picture arrives, and falls back to text if it cannot load', () => {
    const { container } = render(<p><EmojiText text="好的👍" /></p>)
    const img = container.querySelector('img.emoji')!
    expect(img).toHaveAttribute('alt', '👍')
    expect(img).toHaveClass('is-loading')
    fireEvent.load(img)
    expect(img).not.toHaveClass('is-loading')
    expect(seenText(container.firstElementChild)).toBe('好的👍')

    const broken = render(<Emoji emoji="🎉" />)
    fireEvent.error(broken.container.querySelector('img')!)
    expect(broken.container.textContent).toBe('🎉')
  })
})
