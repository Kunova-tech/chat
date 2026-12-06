// 本机存的小设置（深浅色、语言、上次打开的会话）。浏览器不让用 localStorage 时（无痕模式、禁用网站数据），
// 连访问 localStorage 都可能抛异常：读就当没存过，写就算了，页面照常用

export function readStored(key: string): string | null {
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}

export function writeStored(key: string, value: string): void {
  try {
    localStorage.setItem(key, value)
  } catch {
    // 存不了就算了，下次用默认值
  }
}
