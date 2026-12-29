import { createElement, useMemo, type ReactNode } from 'react'

// 更新内容的正文：编辑器（RichEditor）写出来的 HTML，存之前、显示之前都按下面这张单子过一遍，
// 单子外面的标签、所有属性（除了链接的地址）都不要。显示时拼成 React 元素，不把 HTML 直接塞进页面

type RichNode = string | { tag: string; href?: string; children: RichNode[] }

/** 认得的标签 → 统一成哪一个 */
const TAGS: Record<string, string> = {
  p: 'p', div: 'p', h1: 'h3', h2: 'h3', h3: 'h3', h4: 'h3', h5: 'h3', h6: 'h3',
  b: 'b', strong: 'b', i: 'i', em: 'i', u: 'u', s: 's', strike: 's', del: 's',
  ul: 'ul', ol: 'ol', li: 'li', blockquote: 'blockquote', br: 'br', a: 'a',
}
/** 连里面的字也不要的 */
const DROP = new Set(['script', 'style', 'template', 'noscript', 'iframe', 'object', 'svg', 'math', 'title', 'textarea'])
const BLOCKS = new Set(['p', 'h3', 'ul', 'ol', 'blockquote'])

/** 链接只认网页和邮件地址 */
export const safeLink = (href: string) => /^(https?:\/\/\S|mailto:\S)/i.test(href)

const blank = (nodes: RichNode[]): boolean => nodes.every((n) => (typeof n === 'string' ? !n.replace(/\u200b/g, '').trim() : blank(n.children)))

function walk(parent: Node): RichNode[] {
  const out: RichNode[] = []
  for (const node of parent.childNodes) {
    if (node.nodeType === Node.TEXT_NODE) {
      if (node.textContent) out.push(node.textContent)
      continue
    }
    if (!(node instanceof Element)) continue
    const name = node.tagName.toLowerCase()
    if (DROP.has(name)) continue
    const tag = TAGS[name]
    if (tag === 'br') {
      out.push({ tag, children: [] })
      continue
    }
    const children = walk(node)
    // 没写字的列表项不要（回车多出来的那个圆点）
    if (children.length === 0 || (tag === 'li' && blank(children))) continue
    const href = tag === 'a' ? (node.getAttribute('href') ?? '').trim() : undefined
    // 不认得的标签、地址不对的链接、里面又有段落列表的段落：只留里面的
    const loose = !tag || (href !== undefined && !safeLink(href)) || (tag === 'p' && children.some((c) => typeof c !== 'string' && BLOCKS.has(c.tag)))
    if (loose) out.push(...children)
    else out.push({ tag, href, children })
  }
  return out
}

/** 开头结尾的空行不要 */
function trim(nodes: RichNode[]) {
  const from = nodes.findIndex((n) => !blank([n]))
  return from < 0 ? [] : nodes.slice(from, nodes.findLastIndex((n) => !blank([n])) + 1)
}

const parse = (html: string) => trim(walk(new DOMParser().parseFromString(html, 'text/html').body))

const escapeText = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

const write = (nodes: RichNode[]): string =>
  nodes
    .map((n) => {
      if (typeof n === 'string') return escapeText(n)
      if (n.tag === 'br') return '<br>'
      return `<${n.tag}${n.href ? ` href="${escapeText(n.href)}"` : ''}>${write(n.children)}</${n.tag}>`
    })
    .join('')

/** 只留认得的格式 */
export const cleanHtml = (html: string) => write(parse(html))
/** 编辑器里现在的内容 */
export const htmlOf = (editor: Node) => write(trim(walk(editor)))

/** 只要字（搜索、判断写没写） */
export const plainText = (html: string | null) =>
  html ? (new DOMParser().parseFromString(html.replace(/<(br|\/p|\/li|\/h3)>/g, ' $&'), 'text/html').body.textContent ?? '').trim() : ''

const draw = (nodes: RichNode[]): ReactNode[] =>
  nodes.map((n, i) => {
    if (typeof n === 'string') return n
    const props = n.href ? { key: i, href: n.href, target: '_blank', rel: 'noreferrer' } : { key: i }
    return n.tag === 'br' ? createElement('br', props) : createElement(n.tag, props, ...draw(n.children))
  })

export function RichText({ html }: { html: string }) {
  const nodes = useMemo(() => parse(html), [html])
  return <div className="rich-text">{draw(nodes)}</div>
}
