// 表情面板的数据：全套 emoji（分类、中英文名字、关键词），在 emojiData.ts 里，第一次打开面板时才加载。
import { useEffect, useState } from 'react'

export const EMOJI_CATEGORIES = [
  'smileys',
  'hands',
  'people',
  'animals',
  'food',
  'travel',
  'activities',
  'objects',
  'symbols',
  'flags',
] as const
export type EmojiCategory = (typeof EMOJI_CATEGORIES)[number]

export interface EmojiInfo {
  emoji: string
  en: string
  zh: string
  /** 搜索用：中英文名字和关键词，小写 */
  words: string
}

export interface EmojiSet {
  categories: { key: EmojiCategory; list: EmojiInfo[] }[]
  byEmoji: Map<string, EmojiInfo>
}

/** 解析 make-emoji.mjs 生成的文本 */
export function parseEmoji(data: string): EmojiSet {
  const categories: EmojiSet['categories'] = []
  const byEmoji = new Map<string, EmojiInfo>()
  for (const line of data.split('\n')) {
    if (line.startsWith('@@')) {
      categories.push({ key: line.slice(2) as EmojiCategory, list: [] })
      continue
    }
    const [emoji, en, zh, enWords = '', zhWords = ''] = line.split('\t')
    if (!emoji || !categories.length) continue
    const info = { emoji, en, zh, words: `${en} ${zh} ${enWords} ${zhWords}`.toLowerCase() }
    categories[categories.length - 1].list.push(info)
    byEmoji.set(emoji, info)
  }
  return { categories, byEmoji }
}

let loading: Promise<EmojiSet> | null = null
/** 加载好了的：再打开面板时第一下就画得出来 */
let loaded: EmojiSet | null = null

export function loadEmoji(): Promise<EmojiSet> {
  // 下载失败（多半是新版本上线了、旧文件没了，或者网断了一下）不记住失败，下次打开表情面板再试
  loading ??= import('./emojiData').then((m) => (loaded = parseEmoji(m.EMOJI_DATA))).catch((e: unknown) => {
    loading = null
    throw e
  })
  return loading
}

/** 全套表情，还没加载完时是 null */
export function useEmojiSet(): EmojiSet | null {
  const [set, setSet] = useState<EmojiSet | null>(loaded)
  useEffect(() => {
    let live = true
    loadEmoji().then(
      (s) => {
        if (live) setSet(s)
      },
      () => {},
    )
    return () => {
      live = false
    }
  }, [])
  return set
}

/**
 * 按中英文名字和关键词找表情。空格隔开的每个词都要对上；名字开头对上的排前面，其次是名字里有的，最后是关键词里有的。
 * 直接输入一个表情也能找到它。
 */
export function searchEmoji(set: EmojiSet, query: string, limit = 160): EmojiInfo[] {
  const q = query.trim().toLowerCase()
  if (!q) return []
  const exact = set.byEmoji.get(q)
  if (exact) return [exact]
  const terms = q.split(/\s+/)
  const ranked: { info: EmojiInfo; rank: number; order: number }[] = []
  let order = 0
  for (const category of set.categories) {
    for (const info of category.list) {
      order++
      if (!terms.every((term) => info.words.includes(term))) continue
      const names = [info.en.toLowerCase(), info.zh.toLowerCase()]
      const rank = names.some((n) => n.startsWith(q)) ? 0 : names.some((n) => n.includes(q)) ? 1 : 2
      ranked.push({ info, rank, order })
    }
  }
  ranked.sort((a, b) => a.rank - b.rank || a.order - b.order)
  return ranked.slice(0, limit).map((r) => r.info)
}

/** 悬停提示里的名字：中文界面用中文名，英文界面用英文名（首字母大写，和 Teams 一样） */
export function emojiName(info: EmojiInfo | undefined, language: string): string {
  if (!info) return ''
  if (language.startsWith('zh')) return info.zh
  return info.en.charAt(0).toUpperCase() + info.en.slice(1)
}
