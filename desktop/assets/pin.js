// 钉在桌面的截图：拖动移动，滚轮缩放（按原始大小），双击或 Esc 关掉，右键菜单（复制、保存、关闭）由外壳弹。
const img = document.getElementById('img')
let start = null // 正在拖：按下时鼠标的屏幕坐标
let scale = 1

window.pin.onImage((png) => {
  img.src = URL.createObjectURL(new Blob([png], { type: 'image/png' }))
})

window.addEventListener('pointerdown', (e) => {
  if (e.button !== 0) return
  start = { x: e.screenX, y: e.screenY }
  window.pin.dragStart()
  try {
    document.body.setPointerCapture(e.pointerId)
  } catch {
    // 拿不到就算了
  }
})
window.addEventListener('pointermove', (e) => {
  if (start) window.pin.drag(e.screenX - start.x, e.screenY - start.y)
})
window.addEventListener('pointerup', () => (start = null))

window.addEventListener('wheel', (e) => {
  e.preventDefault()
  scale = Math.min(4, Math.max(0.2, scale * (e.deltaY < 0 ? 1.1 : 1 / 1.1)))
  window.pin.zoom(scale)
}, { passive: false })

window.addEventListener('dblclick', () => window.pin.close())
window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') window.pin.close()
})
window.addEventListener('contextmenu', (e) => {
  e.preventDefault()
  window.pin.menu()
})
