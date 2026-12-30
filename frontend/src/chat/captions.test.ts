import { describe, expect, it } from 'vitest'
import { captionsOf, mergeCaptions, splitByCaption } from './captions'
import { IMAGE_MARK as M } from './inlineImages'

const pc = (...keys: string[]) => keys.map((key) => ({ key, inline: true }))
const phone = (...keys: string[]) => keys.map((key) => ({ key, inline: false }))

describe('a caption for each picture', () => {
  it('on a computer the words after a picture are its caption; words before the first one too', () => {
    expect(mergeCaptions(pc('a', 'b'), { a: '一', b: '二' })).toBe(`${M}一${M}二`)
    expect(captionsOf(`${M}一\n${M}二`, pc('a', 'b'), {}, 'b')).toEqual({ a: '一', b: '二' })
    expect(captionsOf(`先打的${M}`, pc('a'), {}, 'a')).toEqual({ a: '先打的' })
    // 字在所有图下面：说的是整组，算第一张的
    expect(captionsOf(`${M}${M}这两张`, pc('a', 'b'), {}, 'b')).toEqual({ a: '这两张' })
  })

  it('on a phone the box only has the words: whose they are is remembered while they are unchanged', () => {
    const saved = { a: '一', c: '三' }
    const text = mergeCaptions(phone('a', 'b', 'c'), saved)
    expect(text).toBe('一\n三')
    expect(captionsOf(text, phone('a', 'b', 'c', 'd'), saved, 'd')).toEqual(saved)
    // 在输入框里改过：看不出是哪张的，整段归打开预览时看的那张
    expect(captionsOf('一\n三四', phone('a', 'b', 'c'), saved, 'b')).toEqual({ b: '一\n三四' })
  })

  it('goes out as one message with no caption or one on the first; otherwise each captioned picture on its own', () => {
    expect(splitByCaption(['a', 'b'], {}, 'a')).toEqual([{ keys: ['a', 'b'], text: '' }])
    expect(splitByCaption(['a', 'b'], { a: ' 这两张 ', b: ' ' }, 'a')).toEqual([{ keys: ['a', 'b'], text: '这两张' }])
    expect(splitByCaption(['a', 'b', 'c', 'd'], { a: '一', d: '四' }, 'a')).toEqual([
      { keys: ['a'], text: '一' }, { keys: ['b', 'c'], text: '' }, { keys: ['d'], text: '四' },
    ])
  })
})
