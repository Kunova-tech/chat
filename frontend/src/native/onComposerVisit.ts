/**
 * 安卓 App 里该看一眼剪贴板、相册的时候：一开始、回到 App、点输入框（已经在打字时再点一下也算）。
 * 安卓 10 起 App 拿到焦点之后才让看剪贴板，刚截的图也要一会儿才进相册，回到 App 时稍等一下再看。返回取消
 */
export function onComposerVisit(check: () => void): () => void {
  let timer = window.setTimeout(check, 0)
  const later = () => {
    window.clearTimeout(timer)
    timer = window.setTimeout(check, 300)
  }
  const onVisible = () => {
    if (document.visibilityState === 'visible') later()
  }
  const inside = (e: Event, where: string) => e.target instanceof Element && e.target.closest(where) !== null
  const onFocusIn = (e: FocusEvent) => {
    if (inside(e, '.composer')) check()
  }
  const onClick = (e: MouseEvent) => {
    if (inside(e, '.composer-editor')) check()
  }
  document.addEventListener('visibilitychange', onVisible)
  document.addEventListener('focusin', onFocusIn)
  document.addEventListener('click', onClick)
  window.addEventListener('focus', later)
  return () => {
    window.clearTimeout(timer)
    document.removeEventListener('visibilitychange', onVisible)
    document.removeEventListener('focusin', onFocusIn)
    document.removeEventListener('click', onClick)
    window.removeEventListener('focus', later)
  }
}
