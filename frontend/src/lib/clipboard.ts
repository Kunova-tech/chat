/**
 * 复制文字。navigator.clipboard 只在 https 或 localhost 下可用，
 * 在局域网 IP（http://192.168…）上测试时退回到旧的 execCommand 方式。
 */
export async function copyText(text: string) {
  if (window.isSecureContext && navigator.clipboard) {
    await navigator.clipboard.writeText(text)
    return
  }
  const area = document.createElement('textarea')
  area.value = text
  area.setAttribute('readonly', '')
  area.style.position = 'fixed'
  area.style.opacity = '0'
  document.body.appendChild(area)
  area.select()
  document.execCommand('copy')
  area.remove()
}
