export type GoogleKind = 'sheet' | 'doc' | 'slide'

const PATH = /^(?:\/a\/[^/]+)?\/(spreadsheets|document|presentation)(?:\/u\/\d+)?\/d\/[^/]+/
const KINDS: Record<string, GoogleKind> = { spreadsheets: 'sheet', document: 'doc', presentation: 'slide' }

/** 网址是 Google 表格、文档还是幻灯片，都不是返回 null。规则和后端 GoogleFiles.java 一样，两边一起改 */
export function googleKind(url: string): GoogleKind | null {
  try {
    const u = new URL(url)
    if (u.hostname !== 'docs.google.com') return null
    const found = PATH.exec(u.pathname)
    return found ? KINDS[found[1]] : null
  } catch {
    return null
  }
}
