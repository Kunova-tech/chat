import { expect, test, type Page } from '@playwright/test'
import { newEmployee, signInThroughUi } from './helpers'

// 手机上聊天、团队、动态往下拉刷新：圆圈跟着手指下来，拉够了松手转圈、重新拉这一页的数据；拉不够弹回去

/** 想要截图时设 E2E_SHOTS=文件夹（只在本机看效果用，平时不写文件） */
const shot = async (page: Page, name: string) => {
  const dir = process.env.E2E_SHOTS
  if (dir) await page.screenshot({ path: `${dir}/${name}.png` })
}

test('on a phone, pulling down the chat list refreshes it; a short pull springs back', async ({ browser, request }) => {
  const me = await newEmployee(request, `下拉 ${Date.now()}`)
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })
  const page = await context.newPage()
  await signInThroughUi(page, me.email, me.password)
  await page.goto('/chat')
  await expect(page.locator('.convo-list')).toBeVisible()

  const cdp = await context.newCDPSession(page)
  const send = (type: 'touchStart' | 'touchMove' | 'touchEnd', points: { x: number; y: number }[]) =>
    cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points })
  const at = { x: 195, y: 300 }
  /** 往下拉 dy（分步），hold：松手前做点什么 */
  const pull = async (dy: number, hold?: () => Promise<void>) => {
    await send('touchStart', [at])
    for (let i = 1; i <= 12; i++) await send('touchMove', [{ x: at.x, y: at.y + (dy * i) / 12 }])
    await hold?.()
    await send('touchEnd', [])
  }
  const badge = page.locator('.m-ptr')

  // 拉一小段：圆圈出来一点，松手弹回去，不刷新
  let refetched = 0
  page.on('request', (r) => {
    if (new URL(r.url()).pathname === '/api/chats' && r.method() === 'GET') refetched++
  })
  // 松手刷新时放的「啵」：记下真的放出来没有（第一次碰页面时还会放 silence.wav 解锁播放器，不算）
  await page.evaluate(() => {
    const w = window as unknown as { played: string[] }
    w.played = []
    const play = HTMLMediaElement.prototype.play
    HTMLMediaElement.prototype.play = function (this: HTMLMediaElement) {
      w.played.push(new URL(this.src).pathname)
      return play.call(this)
    }
  })
  const played = () => page.evaluate(() => (window as unknown as { played: string[] }).played.filter((url) => url.includes('ui-')))
  await pull(50)
  await expect(badge).toHaveClass(/is-idle/)
  expect(refetched).toBe(0)
  expect(await played()).toEqual([])

  // 拉够了：拿着的时候是「松手就刷新」，松手转圈、重新拉聊天列表，转完收回去
  await pull(220, async () => {
    await expect(badge).toHaveClass(/is-ready/)
    await shot(page, 'pull-ready')
  })
  await expect(badge).toHaveClass(/is-refreshing/)
  await shot(page, 'pull-refreshing')
  await expect.poll(() => refetched).toBeGreaterThan(0)
  expect(await played()).toEqual(['/sounds/ui-refresh.wav'])
  await expect(badge).toHaveClass(/is-idle/)

  // 「日历」没有下拉刷新
  await page.goto('/calendar')
  refetched = 0
  await pull(220)
  await expect(badge).toHaveClass(/is-idle/)
  await context.close()
})
