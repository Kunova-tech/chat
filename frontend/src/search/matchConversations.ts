/**
 * 按名字找会话（顶部搜索框的下拉用）：名字里包含搜索词就算，不分大小写；名字以它开头的排前面，其余保持原来的顺序。
 */
export function matchConversations<T>(items: T[], q: string, titleOf: (item: T) => string, max = 4): T[] {
  const words = q.trim().toLocaleLowerCase()
  if (!words) return []
  const starts: T[] = []
  const contains: T[] = []
  for (const item of items) {
    const title = titleOf(item).toLocaleLowerCase()
    if (title.startsWith(words)) starts.push(item)
    else if (title.includes(words)) contains.push(item)
  }
  return [...starts, ...contains].slice(0, max)
}
