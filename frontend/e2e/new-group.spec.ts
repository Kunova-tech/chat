import { expect, test, type Page } from '@playwright/test'
import { newDevice, newEmployee, signInThroughUi } from './helpers'

// 新聊天：一个按钮，选 1 人是私聊，选 2 人起变成新建群组。选上的人是搜索框里的小标签，群名可以不填（用自己和前几个人的名字）

/** 想要截图时设 E2E_SHOTS=文件夹（只在本机看效果用，平时不写文件） */
const shot = async (page: Page, name: string) => {
  const dir = process.env.E2E_SHOTS
  if (dir) {
    await page.waitForTimeout(400)
    await page.screenshot({ path: `${dir}/${name}.png` })
  }
}

test('new group: pick people into the search box, leave the name empty, the group is named after us', async ({ browser, request }) => {
  const stamp = Date.now()
  const nameA = `新群甲 ${stamp}`
  const nameB = `新群乙 ${stamp}`
  const nameC = `新群丙 ${stamp}`
  const userA = await newEmployee(request, nameA)
  await newEmployee(request, nameB)
  await newEmployee(request, nameC)

  const a = await newDevice(browser)
  await a.page.setViewportSize({ width: 1280, height: 800 })
  await signInThroughUi(a.page, userA.email, userA.password)
  // 没有「新建群组」了，「聊天」标题旁边的「新聊天」一个按钮管私聊和建群
  await expect(a.page.getByRole('button', { name: '新建群组' })).toHaveCount(0)
  await a.page.getByRole('complementary', { name: '聊天' }).getByRole('button', { name: '新聊天', exact: true }).click()

  const dialog = a.page.getByRole('dialog', { name: /^(新聊天|新建群组)$/ })
  await expect(dialog).toHaveAccessibleName('新聊天')
  await expect(dialog.getByRole('button', { name: '开始私聊' })).toBeDisabled()
  await shot(a.page, 'new-group-empty')

  // 搜一个、点一下：搜索词清掉，人变成框里的小标签，接着搜下一个。选 1 个还是私聊，没有群名
  const search = dialog.getByLabel('搜索同事')
  await search.fill(String(stamp))
  await dialog.getByRole('button', { name: new RegExp(nameB) }).click()
  await expect(search).toHaveValue('')
  await expect(dialog.getByLabel('群名')).toHaveCount(0)
  await expect(dialog.getByRole('button', { name: '开始私聊' })).toBeEnabled()
  // 选第 2 个人（加上自己 3 人）：变成新建群组
  await search.fill(String(stamp))
  await dialog.getByRole('button', { name: new RegExp(nameC) }).click()
  const chips = dialog.getByRole('list', { name: '已选 2 人' })
  await expect(chips).toContainText(nameB)
  await expect(chips).toContainText(nameC)
  await expect(dialog).toHaveAccessibleName('新建群组')
  const submit = dialog.getByRole('button', { name: '建群', exact: true })
  // 小标签排在一行，不是一人占一整行
  const [chipB, chipC] = await chips.locator('li').evaluateAll((els) => els.map((el) => el.getBoundingClientRect().top))
  expect(chipB).toBe(chipC)
  await expect(dialog.getByText('已选 2 人，加上你共 3 人')).toBeVisible()
  await expect(dialog.getByLabel('群名')).toHaveAttribute('placeholder', `群名（不填就用「${nameA}、${nameB}、${nameC}」）`)
  await search.fill(String(stamp))
  await shot(a.page, 'new-group-picked')

  await submit.click()
  await expect(a.page).toHaveURL(/\/chat\/c\//)
  await expect(a.page.locator('.convo-title-button')).toContainText(`${nameA}、${nameB}、${nameC}`)
  await shot(a.page, 'new-group-created')

  // 手机宽度：弹窗不横向溢出
  const phone = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })
  const p = await phone.newPage()
  await signInThroughUi(p, userA.email, userA.password)
  await p.getByRole('button', { name: '新聊天' }).first().click()
  const mobile = p.getByRole('dialog', { name: /^(新聊天|新建群组)$/ })
  await mobile.getByLabel('搜索同事').fill(String(stamp))
  await mobile.getByRole('button', { name: new RegExp(nameB) }).click()
  await mobile.getByLabel('搜索同事').fill(String(stamp))
  await mobile.getByRole('button', { name: new RegExp(nameC) }).click()
  const overflows = await mobile.evaluate((el) => el.scrollWidth > el.clientWidth + 1)
  expect(overflows).toBe(false)
  await shot(p, 'new-group-phone')
  await phone.close()
  await a.context.close()
})
