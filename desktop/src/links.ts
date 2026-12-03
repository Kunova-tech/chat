// 纯函数放在这里，方便单元测试：哪些地址允许在窗口里打开，邀请链接怎么解析。

/** 只有和网页版同源的地址才能在窗口里打开，其他一律交给系统浏览器。 */
export function isAppUrl(url: string, appUrl: string): boolean {
  try {
    return new URL(url).origin === new URL(appUrl).origin
  } catch {
    return false
  }
}

/** 只允许用系统浏览器打开 http / https 链接，防止 file:、javascript: 之类被滥用。 */
export function isSafeExternalUrl(url: string): boolean {
  try {
    const { protocol } = new URL(url)
    return protocol === 'http:' || protocol === 'https:'
  } catch {
    return false
  }
}

/**
 * chatapp://invite/<token> → 网页版的邀请页地址。
 * 令牌只允许字母、数字、- 和 _，其他格式一律忽略。
 */
export function inviteUrlFromDeepLink(deepLink: string, appUrl: string): string | null {
  const match = /^chatapp:\/\/invite\/([A-Za-z0-9_-]{16,128})\/?$/.exec(deepLink)
  if (!match) return null
  return new URL(`/invite/${match[1]}`, appUrl).toString()
}

/** 未读数要是 0 到 9999 的整数，否则当作 0。 */
export function sanitizeCount(value: unknown): number {
  return Number.isInteger(value) && (value as number) >= 0 ? Math.min(value as number, 9999) : 0
}
