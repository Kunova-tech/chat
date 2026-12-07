// 共享屏幕时自己的选择窗口用到的纯函数，方便单元测试。

/** 整个屏幕排在前面，窗口在后面；各自保持原来的顺序 */
export function orderSources<T extends { id: string }>(sources: T[]): T[] {
  const isScreen = (s: T) => s.id.startsWith('screen:')
  return [...sources.filter(isScreen), ...sources.filter((s) => !isScreen(s))]
}

/** 选择窗口传回来的 id 必须是刚才给出的列表里的，别的一律当作没选 */
export function pickedSource<T extends { id: string }>(id: unknown, sources: T[]): T | null {
  return typeof id === 'string' ? (sources.find((s) => s.id === id) ?? null) : null
}
