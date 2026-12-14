import type { ReactNode } from 'react'
import type { EmojiCategory } from './emoji'

/**
 * 手机表情面板上面那一排分类的线条图标（像 WhatsApp）：和 ui/icons.tsx 一样的线条风格，
 * 没选中的灰色，选中的紫色、下面一条线。电脑上的面板还是用彩色的小表情当分类按钮
 */
const PATHS: Record<'recent' | EmojiCategory, ReactNode> = {
  recent: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v5l3 2" />
    </>
  ),
  smileys: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M8.5 14.5a4.5 4.5 0 0 0 7 0M9 9.5h.01M15 9.5h.01" />
    </>
  ),
  hands: (
    <path d="M8 13V6.5a1.5 1.5 0 0 1 3 0V11M11 10V4.5a1.5 1.5 0 0 1 3 0V11M14 10V6a1.5 1.5 0 0 1 3 0v7a7 7 0 0 1-7 7 6 6 0 0 1-5-3l-2-3.5a1.5 1.5 0 0 1 2.6-1.5L8 15" />
  ),
  people: (
    <>
      <circle cx="12" cy="8" r="4" />
      <path d="M4 21a8 8 0 0 1 16 0" />
    </>
  ),
  animals: (
    <>
      <circle cx="6" cy="9.5" r="2" />
      <circle cx="18" cy="9.5" r="2" />
      <circle cx="9.5" cy="5" r="2" />
      <circle cx="14.5" cy="5" r="2" />
      <path d="M12 11c-3 0-6 4-6 7 0 2 2 3 3.5 2.5S12 19 12 19s1 2 2.5 1.5S18 20 18 18c0-3-3-7-6-7Z" />
    </>
  ),
  food: <path d="M4 11h16a8 8 0 0 1-16 0ZM7 7c0-2 2-2 2-4M12 7c0-2 2-2 2-4M17 7c0-2 2-2 2-4" />,
  travel: (
    <>
      <path d="M5 16v-5l2-5h10l2 5v5H5ZM5 11h14" />
      <circle cx="8" cy="16.5" r="1.5" />
      <circle cx="16" cy="16.5" r="1.5" />
    </>
  ),
  activities: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18" />
    </>
  ),
  objects: <path d="M9 18h6M10 21h4M12 3a6 6 0 0 0-3.5 10.9c.6.4 1 1.1 1 1.8V16h5v-.3c0-.7.4-1.4 1-1.8A6 6 0 0 0 12 3Z" />,
  symbols: <path d="M5 9h14M5 15h14M10 4 8 20M16 4l-2 16" />,
  flags: <path d="M5 21V4M5 4h11l-2 4 2 4H5" />,
}

export function EmojiCategoryIcon({ section }: { section: 'recent' | EmojiCategory }) {
  return (
    <svg
      width="21"
      height="21"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {PATHS[section]}
    </svg>
  )
}
