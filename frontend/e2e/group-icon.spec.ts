import { expect, test, type Page } from '@playwright/test'
import { newDevice, newEmployee, signInThroughUi, startChatThroughUi } from './helpers'

// 小群头像：没设图标时用成员头像拼；顶部「人」按钮里添加人员、看成员；群信息里上传、移除图标，别人马上看到

/** 想要截图时设 E2E_SHOTS=文件夹（只在本机看效果用，平时不写文件） */
const shot = async (page: Page, name: string) => {
  const dir = process.env.E2E_SHOTS
  if (dir) {
    await page.waitForTimeout(400)
    await page.screenshot({ path: `${dir}/${name}.png` })
  }
}

/** 在页面里用 canvas 画一张 PNG（上绿下黄），当作要上传的图片 */
async function makePhoto(page: Page, top: string, bottom: string) {
  const dataUrl = await page.evaluate(
    ([a, b]) => {
      const canvas = document.createElement('canvas')
      canvas.width = 600
      canvas.height = 600
      const g = canvas.getContext('2d')!
      g.fillStyle = a
      g.fillRect(0, 0, 600, 300)
      g.fillStyle = b
      g.fillRect(0, 300, 600, 300)
      return canvas.toDataURL('image/png')
    },
    [top, bottom],
  )
  return Buffer.from(dataUrl.split(',')[1], 'base64')
}

test('group avatar from members, people button and group icon', async ({ browser, request }) => {
  // 名字不带时间戳（缩写才像真人）；邮箱每次不一样，不会混
  const names = ['林雨', '李明', '张伟', '赵敏', '孙丽']
  const users = []
  for (const n of names) users.push(await newEmployee(request, n))
  const [userA, userB] = users

  const a = await newDevice(browser)
  await signInThroughUi(a.page, userA.email, userA.password)
  const b = await newDevice(browser)
  await signInThroughUi(b.page, userB.email, userB.password)

  // 乙先传一张自己的头像照片：拼图里一格是照片、其他是缩写
  await b.page.goto('/profile')
  const chooser = b.page.waitForEvent('filechooser')
  await b.page.getByRole('button', { name: '上传照片' }).click()
  await (await chooser).setFiles({ name: 'me.png', mimeType: 'image/png', buffer: await makePhoto(b.page, '#2a9d8f', '#e9c46a') })
  const crop = b.page.getByRole('dialog', { name: '调整头像照片' })
  await crop.getByRole('button', { name: '保存' }).click()
  await expect(crop).toBeHidden({ timeout: 15_000 })
  await b.page.goto('/chat')

  // 甲建两个小群：甲+乙+丙（拼两个头像）、五个人（拼 2×2）
  await startChatThroughUi(a.page, [users[1].email, users[2].email])
  await expect(a.page).toHaveURL(/\/chat\/c\//)
  const small = a.page.url()
  await a.page.getByRole('combobox', { name: /^发消息给/ }).fill('小群')
  await a.page.getByRole('combobox', { name: /^发消息给/ }).press('Enter')
  await startChatThroughUi(a.page, users.slice(1).map((u) => u.email))
  await a.page.getByRole('combobox', { name: /^发消息给/ }).fill('大群')
  await a.page.getByRole('combobox', { name: /^发消息给/ }).press('Enter')
  // 列表里头像小，都只叠两个人；聊天开头的大头像排 2×2
  await expect(a.page.locator('.convo-item .group-avatar.is-pair')).toHaveCount(2)
  await expect(a.page.locator('.group-avatar.is-grid')).toBeVisible()
  await shot(a.page, 'group-list-light')

  // 顶部的「人」按钮：人数，点开是「添加人员」和成员。
  // 右边的详情面板开着时（窗口宽默认开着）成员就在面板里、这个按钮不显示：先收起面板
  await a.page.getByRole('button', { name: '详情面板', pressed: true }).click()
  const people = a.page.getByRole('button', { name: '成员（5）' })
  await expect(people).toContainText('5')
  await people.click()
  await expect(a.page.getByRole('menuitem', { name: '添加人员' })).toBeVisible()
  await shot(a.page, 'group-people-menu')
  await a.page.keyboard.press('Escape')

  // 小群的群信息：上传图标
  await a.page.goto(small)
  await a.page.locator('.convo-title-button').click()
  const info = a.page.locator('.group-info-page')
  await expect(info.getByRole('button', { name: '添加人员' })).toBeVisible()
  await shot(a.page, 'group-info-no-icon')
  const iconChooser = a.page.waitForEvent('filechooser')
  await info.getByRole('button', { name: '上传图标' }).click()
  await (await iconChooser).setFiles({ name: 'g.png', mimeType: 'image/png', buffer: await makePhoto(a.page, '#e76f51', '#264653') })
  const iconCrop = a.page.getByRole('dialog', { name: '调整群图标' })
  await shot(a.page, 'group-icon-crop')
  await iconCrop.getByRole('button', { name: '保存' }).click()
  await expect(iconCrop).toBeHidden({ timeout: 15_000 })
  await expect(info.getByRole('button', { name: '更换图标' })).toBeVisible()
  await shot(a.page, 'group-info-icon')
  await info.getByRole('link', { name: '返回' }).click()

  // 乙那边不刷新也看到图标
  await expect(b.page.locator('.convo-item .group-avatar.is-single img.avatar-photo').first()).toBeVisible({ timeout: 10_000 })
  await shot(a.page, 'group-list-icon')

  // 深色
  await a.page.emulateMedia({ colorScheme: 'dark' })
  await shot(a.page, 'group-list-dark')
  await a.page.emulateMedia({ colorScheme: 'light' })

  // 手机宽度
  await b.page.setViewportSize({ width: 390, height: 800 })
  await b.page.goto('/chat')
  await shot(b.page, 'group-phone-list')
  // 五个人的大群：没起名，默认群名取前三个人加「…」（林雨、李明、张伟…）
  await b.page.locator('.convo-item', { hasText: /张伟…/ }).first().click()
  await shot(b.page, 'group-phone-header')
  // 手机上头部没有「人」按钮：⋯ 打开整页的「群资料」，里面有「成员 5」和「添加成员」
  await b.page.locator('.convo-head').getByRole('button', { name: '更多操作' }).click()
  await expect(b.page.getByRole('heading', { name: '群资料', level: 1 })).toBeVisible()
  await expect(b.page.getByRole('button', { name: '成员 5' })).toBeVisible()
  await expect(b.page.getByRole('group', { name: '更多操作' }).getByRole('button', { name: '添加成员' })).toBeVisible()
  await shot(b.page, 'group-phone-sheet')

  for (const device of [a, b]) await device.context.close()
})
