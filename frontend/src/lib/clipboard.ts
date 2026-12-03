/**
 * 复制文字，返回是否真的复制了。navigator.clipboard 只在 https 或 localhost 下可用，
 * 在局域网 IP（http://192.168…）上测试时退回到旧的 execCommand 方式。
 *
 * 旧方式要把文字放进一个临时输入框、选中再复制。打开模态框（<dialog> showModal）时，
 * 模态框外面的东西都拿不到焦点，所以临时输入框要放进当前打开的模态框里，否则什么都没复制上。
 */
export async function copyText(text: string): Promise<boolean> {
  if (window.isSecureContext && navigator.clipboard) {
    try {
      await navigator.clipboard.writeText(text)
      return true
    } catch {
      // 没给权限之类，再试旧方式
    }
  }
  const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null
  const host = previous?.closest('dialog') ?? document.querySelector('dialog[open]') ?? document.body
  const area = document.createElement('textarea')
  area.value = text
  area.setAttribute('readonly', '')
  area.style.position = 'fixed'
  area.style.top = '0'
  area.style.left = '0'
  area.style.opacity = '0'
  host.appendChild(area)
  let ok = false
  try {
    area.focus()
    area.select()
    area.setSelectionRange(0, text.length)
    ok = document.activeElement === area && document.execCommand('copy')
  } catch {
    ok = false
  } finally {
    area.remove()
    previous?.focus()
  }
  return ok
}
