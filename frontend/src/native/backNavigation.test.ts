import { describe, expect, it } from 'vitest'
import { decideBack, type BackPlace } from './backNavigation'

const phone = (pathname: string, patch: Partial<BackPlace> = {}): BackPlace => ({
  pathname,
  key: 'k1',
  mobile: true,
  hasPageBack: false,
  ...patch,
})
const up = (to: string, replace = true) => ({ kind: 'navigate', to, replace })

describe('安卓返回键：页面往上走一级', () => {
  it.each([
    ['/chat/c/1', '/chat'],
    ['/chat/c/1/info', '/chat/c/1'],
    ['/t/T/c/C', '/teams?open=T'],
    ['/t/T/c/C/info', '/t/T/c/C'],
    ['/activity/c/1', '/activity'],
    ['/activity/t/T/c/1', '/activity'],
    ['/t/T/members', '/teams'],
    ['/t/T/manage', '/teams'],
    ['/search', '/chat'],
    ['/admin', '/more'],
  ])('手机上没有返回按钮可点：%s → %s', (pathname, to) => {
    expect(decideBack(phone(pathname))).toEqual(up(to))
  })

  it('直接打开的设置页（没有上一页）回「更多」', () => {
    expect(decideBack(phone('/settings/profile', { key: 'default' }))).toEqual(up('/more'))
  })

  it('页面上有返回按钮（话题回频道、从动态点开的回动态）：点它', () => {
    expect(decideBack(phone('/t/T/c/TOPIC', { hasPageBack: true }))).toEqual({ kind: 'click' })
    expect(decideBack(phone('/settings/profile', { hasPageBack: true }))).toEqual({ kind: 'click' })
  })

  it('底部别的标签回「聊天」，替换掉这一页', () => {
    for (const tab of ['/activity', '/teams', '/calendar', '/more']) {
      expect(decideBack(phone(tab))).toEqual(up('/chat'))
      expect(decideBack(phone(tab, { mobile: false, hasPageBack: true }))).toEqual(up('/chat'))
    }
  })

  it('「聊天」首页、登录页：放到后台', () => {
    expect(decideBack(phone('/chat'))).toEqual({ kind: 'minimize' })
    expect(decideBack(phone('/chat/'))).toEqual({ kind: 'minimize' })
    expect(decideBack(phone('/'))).toEqual({ kind: 'minimize' })
    expect(decideBack(phone('/login', { hasPageBack: true }))).toEqual({ kind: 'minimize' })
    expect(decideBack(phone('/change-password'))).toEqual({ kind: 'minimize' })
  })

  it('从登录页点进来的忘记密码、隐私：有上一页就回去', () => {
    expect(decideBack(phone('/forgot-password'))).toEqual({ kind: 'history' })
    expect(decideBack(phone('/privacy', { key: 'default' }))).toEqual({ kind: 'minimize' })
  })

  it('宽屏：有上一页就后退，没有就放到后台', () => {
    expect(decideBack(phone('/chat/c/1', { mobile: false }))).toEqual({ kind: 'history' })
    expect(decideBack(phone('/chat/c/1', { mobile: false, key: 'default' }))).toEqual({ kind: 'minimize' })
    expect(decideBack(phone('/chat/c/1/info', { mobile: false, hasPageBack: true }))).toEqual({ kind: 'click' })
  })

  it('认不出的地址：有上一页就后退，没有回「聊天」', () => {
    expect(decideBack(phone('/share/x'))).toEqual(up('/chat'))
    expect(decideBack(phone('/what', { key: 'default' }))).toEqual(up('/chat'))
    expect(decideBack(phone('/what'))).toEqual({ kind: 'history' })
  })
})
