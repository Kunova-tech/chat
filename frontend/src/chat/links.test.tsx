import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { splitLinks } from './links'
import { MessageText } from './MessageItem'

describe('splitLinks', () => {
  it('找出 http 和 https 网址，前后文字照留', () => {
    expect(splitLinks('看这个 https://example.com/a?b=1 好')).toEqual(['看这个 ', { url: 'https://example.com/a?b=1' }, ' 好'])
    expect(splitLinks('http://x.cn')).toEqual([{ url: 'http://x.cn' }])
  })

  it('末尾的英文标点和中文标点不算网址', () => {
    expect(splitLinks('去 https://example.com.')).toEqual(['去 ', { url: 'https://example.com' }, '.'])
    expect(splitLinks('网址https://example.com/x，谢谢')).toEqual(['网址', { url: 'https://example.com/x' }, '，谢谢'])
    expect(splitLinks('(见 https://example.com)')).toEqual(['(见 ', { url: 'https://example.com' }, ')'])
  })

  it('成对的右括号算网址的一部分', () => {
    const url = 'https://en.wikipedia.org/wiki/Mercury_(planet)'
    expect(splitLinks(url)).toEqual([{ url }])
  })

  it('没有主机名、不是 http 的不算', () => {
    expect(splitLinks('https:// 空的')).toEqual(['https:// 空的'])
    expect(splitLinks('www.example.com ftp://x')).toEqual(['www.example.com ftp://x'])
  })
})

describe('MessageText', () => {
  it('网址显示成在新窗口打开的链接', () => {
    render(<MessageText body="文档 https://docs.example.com/spec 在这" tokens={[]} />)
    const link = screen.getByRole('link', { name: 'https://docs.example.com/spec' })
    expect(link).toHaveAttribute('href', 'https://docs.example.com/spec')
    expect(link).toHaveAttribute('target', '_blank')
    expect(link).toHaveAttribute('rel', 'noopener noreferrer')
  })

  it('@ 和网址同时有', () => {
    render(<MessageText body="@小明 看 https://a.example.com" tokens={[{ text: '@小明', me: true }]} />)
    expect(screen.getByText('@小明')).toHaveClass('mention')
    expect(screen.getByRole('link')).toHaveAttribute('href', 'https://a.example.com')
  })
})
