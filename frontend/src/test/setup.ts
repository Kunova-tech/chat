import '@testing-library/jest-dom/vitest'
import { cleanup } from '@testing-library/react'
import { afterEach } from 'vitest'
import '../i18n'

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
