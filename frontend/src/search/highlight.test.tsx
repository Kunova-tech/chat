import { render } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { highlight, snippet } from './highlight'

describe('search highlight', () => {
  it('marks every match without caring about case', () => {
    const { container } = render(<p>{highlight('Deploy, then deploy again', 'DEPLOY')}</p>)
    const marks = [...container.querySelectorAll('mark')].map((m) => m.textContent)
    expect(marks).toEqual(['Deploy', 'deploy'])
    expect(container.textContent).toBe('Deploy, then deploy again')
  })

  it('treats special characters literally', () => {
    const { container } = render(<p>{highlight('完成 100% 了', '100%')}</p>)
    expect(container.querySelector('mark')?.textContent).toBe('100%')
  })

  it('cuts long messages around the first match', () => {
    const body = `${'前'.repeat(300)}季度报告${'后'.repeat(300)}`
    const short = snippet(body, '季度报告')
    expect(short.startsWith('…')).toBe(true)
    expect(short.endsWith('…')).toBe(true)
    expect(short).toContain('季度报告')
    expect(short.length).toBeLessThanOrEqual(182)
    expect(snippet('短消息', 'x')).toBe('短消息')
  })
})
