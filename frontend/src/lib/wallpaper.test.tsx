import { act, renderHook } from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'
import { applyAccountPreferences } from './accountPreferences'
import { applyWallpaper, useWallpaper, useWallpaperPhoto, wallpaperClass, wallpaperStyle } from './wallpaper'

afterEach(() => applyWallpaper(null, null))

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

it('自己的图片：有图才能用，换成别的图案时图还留着；只认自己服务器的地址', () => {
  const { result } = renderHook(() => ({ chosen: useWallpaper(), photo: useWallpaperPhoto() }))
  act(() => applyWallpaper('photo', null))
  expect(result.current.chosen).toBe('doodle')

  act(() => applyWallpaper('photo', '/api/me/wallpaper/0a1b2c3d4e'))
  expect(result.current).toEqual({ chosen: 'photo', photo: { url: '/api/me/wallpaper/0a1b2c3d4e', ratio: null } })
  expect(wallpaperStyle('photo', result.current.photo)).toEqual({ '--wall-photo': 'url("/api/me/wallpaper/0a1b2c3d4e")' })
  expect(wallpaperStyle('photo', { url: '/x', ratio: 0.75 })).toMatchObject({ '--wall-size': 'max(100%, calc(100lvh * 0.7500)) auto' })
  expect(wallpaperStyle('stars', result.current.photo)).toBeUndefined()

  act(() => applyWallpaper('stars'))
  expect(result.current).toMatchObject({ chosen: 'stars', photo: { url: '/api/me/wallpaper/0a1b2c3d4e' } })

  act(() => applyWallpaper('photo', 'https://evil.test/a.jpg'))
  expect(result.current).toEqual({ chosen: 'doodle', photo: null })
})
