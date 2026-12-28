import { act, renderHook } from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'
import { applyAccountPreferences } from './accountPreferences'
import { applyWallpaper, useWallpaper, wallpaperClass } from './wallpaper'

afterEach(() => applyWallpaper(null))

it('聊天背景跟着账号走：没选过、不认识的（去掉了的「海浪」）用默认，老服务器没有这个字段就不动', () => {
  const { result } = renderHook(() => useWallpaper())
  const account = { locale: 'zh-CN', theme: 'dark' } as const
  expect(result.current).toBe('doodle')

  act(() => applyAccountPreferences({ ...account, wallpaper: 'stars' }))
  expect(result.current).toBe('stars')
  expect(localStorage.getItem('wallpaper')).toContain('stars')

  act(() => applyAccountPreferences(account))
  expect(result.current).toBe('stars')

  act(() => applyAccountPreferences({ ...account, wallpaper: 'waves' }))
  expect(result.current).toBe('doodle')

  // 换成一个没选过的人登录：不留着上一个人的
  act(() => applyAccountPreferences({ ...account, wallpaper: 'none' }))
  act(() => applyAccountPreferences({ ...account, wallpaper: null }))
  expect(result.current).toBe('doodle')
})

it('不要图案时不挂类', () => {
  expect(wallpaperClass('none')).toBe('')
  expect(wallpaperClass('stars')).toBe(' wallpaper is-stars')
})
