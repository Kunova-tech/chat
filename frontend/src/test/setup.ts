import '@testing-library/jest-dom/vitest'
import { cleanup, configure } from '@testing-library/react'
import { afterEach, beforeAll } from 'vitest'
import '../i18n'

// findBy / waitFor 默认只等 1 秒：电脑忙（同时跑别的、CI 机器慢）时页面来不及画完就算失败。
// 放宽到 5 秒；条件一满足马上往下走，平时不会变慢，只有真失败的测试要多等一会儿
configure({ asyncUtilTimeout: 5000 })

// jsdom 没有 matchMedia：默认当成电脑宽度（所有查询都不成立）。要模拟手机用 test/media.ts 的 stubViewport
if (typeof window.matchMedia !== 'function') {
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    writable: true,
    value: (query: string) => ({ matches: false, media: query, addEventListener() {}, removeEventListener() {} }),
  })
}

// vitest 没开 globals，Testing Library 不会自动清理，这里手动清
afterEach(() => cleanup())

// 竖栏收起没有是整个模块共用的值：每个测试后回到展开，不影响下一个测试
afterEach(async () => {
  localStorage.removeItem('chat.railCollapsed')
  const { resetRailForTests } = await import('../app/railCollapse')
  resetRailForTests()
})

// 拉下来的消息是整个模块共用的：每个测试后清掉（页面里只有退出登录、换人才清，卸载组件不清，见 chat/useRealtime.ts）
afterEach(async () => {
  const { useMessageStore } = await import('../chat/messageStore')
  useMessageStore.getState().resetMessages()
})

// 问「你是谁」连不上时会隔几秒再试几次（上线时后端重启那几秒）：测试里不等，马上再试
beforeAll(async () => {
  const { meRetry } = await import('../api/account')
  meRetry.delays = [0, 0, 0, 0]
})
