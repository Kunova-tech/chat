/**
 * 鼠标、手指拖完（或长按后松手）浏览器还会在这一项上补一个 click。dnd-kit 把它拦在 React 外面，
 * 链接就没人管、浏览器自己整页跳转过去。这里在最外层把这个 click 的默认动作取消，只管下一个，300ms 内没来就撤掉。
 * 键盘拿起放下不会补 click，不用管
 */
export function swallowNextClick(event: Event | null | undefined) {
  if (event instanceof KeyboardEvent) return
  const stop = (e: Event) => e.preventDefault()
  window.addEventListener('click', stop, { capture: true, once: true })
  window.setTimeout(() => window.removeEventListener('click', stop, true), 300)
}
