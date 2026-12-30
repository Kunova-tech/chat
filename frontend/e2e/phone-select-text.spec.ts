import { expect, test } from '@playwright/test'
import { newEmployee, signInThroughUi, startChatThroughUi } from './helpers'

// 手机上只复制一条消息里的几个字：长按消息 → 「选择文字」→ 选中一段 → 「复制」

test('on a phone, 选择文字 copies only the words picked from a message', async ({ browser, request }) => {
  const stamp = Date.now()
  const me = await newEmployee(request, `选字 ${stamp}`)
  const friendName = `选友 ${stamp}`
  const friend = await newEmployee(request, friendName)
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, permissions: ['clipboard-read', 'clipboard-write'],
  })
  const page = await context.newPage()
  await signInThroughUi(page, me.email, me.password)
  await page.goto('/chat')
  await startChatThroughUi(page, [friend.email])
  await expect(page.getByRole('heading', { name: friendName, level: 1 })).toBeVisible()

  const lines = ['下个星期二星期三要去拍摄 👍', '- curry udon 日式咖喱乌冬面', '- tori teriyaki don 照烧鸡腿肉丼', '- ebi tempura 鲜虾天妇罗']
  await page.getByPlaceholder(`发消息给 ${friendName}`).fill(lines.join('\n'))
  await page.getByRole('button', { name: '发送' }).click()
  const body = page.getByRole('log').locator('.msg:not(.is-pending)', { hasText: 'curry udon' })
    .locator('xpath=.//*[contains(concat(" ", @class, " "), " msg-body ")][not(ancestor::dialog)]')
  await expect(body).toBeVisible()
  await page.waitForTimeout(300)

  const cdp = await context.newCDPSession(page)
  const press = async (x: number, y: number) => {
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] })
    await page.waitForTimeout(800)
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
  }

  const bubble = (await body.boundingBox())!
  await press(bubble.x + 24, bubble.y + bubble.height / 2)
  await page.getByRole('dialog', { name: '消息操作' }).getByRole('menuitem', { name: '选择文字' }).tap()

  const dialog = page.getByRole('dialog', { name: '选择文字' })
  await expect(dialog).toBeVisible()
  await page.waitForTimeout(400)
  const copy = dialog.getByRole('button', { name: '复制' })
  await expect(copy).toHaveAttribute('aria-disabled', 'true')
  if (process.env.E2E_SHOT) await page.screenshot({ path: `${process.env.E2E_SHOT}-1.png` })

  // 模拟的长按选不出字（空白网页里也一样），这里直接设选区；真的长按、拖圆点在安卓上试过
  await dialog.locator('.select-text-body').evaluate((el) => {
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const at = node.textContent!.indexOf('teriyaki')
      if (at >= 0) return getSelection()!.setBaseAndExtent(node, at, node, at + 'teriyaki don 照烧'.length)
    }
    throw new Error('no such word')
  })
  await expect(copy).toHaveAttribute('aria-disabled', 'false')
  if (process.env.E2E_SHOT) await page.screenshot({ path: `${process.env.E2E_SHOT}-2.png` })

  await copy.tap()
  await expect(dialog).toHaveCount(0)
  await expect(page.getByText('已复制')).toBeVisible()
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe('teriyaki don 照烧')

  await context.close()
})
