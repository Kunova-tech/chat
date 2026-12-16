import { createContext } from 'react'

/** 手机搜索页顶部栏里放搜索框的地方（MobileShell 画出来，search/SearchPage.tsx 把输入框放进去）；不在手机外框里是 null */
export const SearchSlot = createContext<HTMLElement | null>(null)
