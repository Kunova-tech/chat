// 长截图时选区旁边的面板：说明、拼好的预览、高度、提示（滚太快、到最长了），完成 / 发到聊天 / 保存 / 取消。
// 这个窗口平时鼠标点不到（穿透给下面的程序，好让用户滚动）；鼠标移到面板上时告诉外壳，面板才能点。
const $ = (id) => document.getElementById(id)
const frame = $('frame')
const panel = $('panel')

const LABELS = {
  'zh-CN': {
    title: '长截图',
    hint: '框里的内容会自动往下滚，也可以自己用鼠标滚轮滚，截到的会接在一起。Esc 取消',
    hintManual: '在框里滚动鼠标滚轮往下翻，截到的内容会接在一起。Esc 取消',
    pause: '暂停自动滚动', resume: '继续自动滚动',
    end: '已经到底了，点「完成」',
    unsupported: '这个窗口不能自动滚，请用鼠标滚轮往下滚',
    height: (n) => `已截 ${n} 像素高`,
    lost: '滚得太快了，往回滚一点',
    full: '已经到最长了，点「完成」',
    done: '完成', doneChat: '完成（放进输入框）', chat: '发到聊天', save: '保存', cancel: '取消',
  },
  en: {
    title: 'Scrolling screenshot',
    hint: 'The frame scrolls down by itself, or scroll with the mouse wheel; what goes past is joined up. Esc to cancel',
    hintManual: 'Scroll down inside the frame; what you scroll past is joined up. Esc to cancel',
    pause: 'Pause auto-scroll', resume: 'Resume auto-scroll',
    end: 'Reached the bottom, click Done',
    unsupported: 'This window cannot scroll by itself, use the mouse wheel',
    height: (n) => `${n} px tall`,
    lost: 'Scrolled too fast, scroll back a little',
    full: 'Reached the maximum length, click Done',
    done: 'Done', doneChat: 'Done (to message box)', chat: 'Send to chat', save: 'Save', cancel: 'Cancel',
  },
}
let L = LABELS['zh-CN']
let over = false
let auto = false
let canAuto = false

function placePanel(r) {
  panel.style.display = 'block'
  const pw = panel.offsetWidth
  const ph = panel.offsetHeight
  const W = window.innerWidth
  const H = window.innerHeight
  // 选区右边放得下放右边，不然左边，都不行就放在选区里面右上角（这个窗口不会被截进去）
  let left = r.x + r.width + 12
  if (left + pw > W - 8) left = r.x - pw - 12
  if (left < 8) left = Math.max(8, r.x + r.width - pw - 8)
  const top = Math.min(Math.max(8, r.y), H - ph - 8)
  Object.assign(panel.style, { left: `${left}px`, top: `${top}px` })
}

window.scrollShot.onInit((data) => {
  const r = data && data.rect
  if (!r) return window.scrollShot.cancel()
  L = LABELS[data.lang] ?? LABELS['zh-CN']
  document.documentElement.lang = data.lang === 'en' ? 'en' : 'zh-CN'
  $('title').textContent = L.title
  $('hint').textContent = L.hintManual
  $('done').textContent = data.fromChat ? L.doneChat : L.done
  $('chat').textContent = L.chat
  $('save').textContent = L.save
  $('cancel').textContent = L.cancel
  Object.assign(frame.style, { display: 'block', left: `${r.x}px`, top: `${r.y}px`, width: `${r.width}px`, height: `${r.height}px` })
  placePanel(r)
})

window.scrollShot.onUpdate((data) => {
  if (!data) return
  if (typeof data.preview === 'string') $('preview').src = data.preview
  const ready = data.height > 0
  for (const id of ['done', 'chat', 'save']) $(id).disabled = !ready
  $('height').textContent = ready ? L.height(data.height) : ''
  auto = data.auto === true
  if (data.canAuto === true && !canAuto) {
    canAuto = true
    $('hint').textContent = L.hint
    $('auto').hidden = false
  }
  $('auto').textContent = auto ? L.pause : L.resume
  // 提示：滚过头、到最长了比「到底了」「不能自动滚」要紧
  const warn = { lost: L.lost, full: L.full }[data.status] ?? (data.note === 'end' ? L.end : data.note === 'unsupported' ? L.unsupported : '')
  $('warn').textContent = warn
})

// 外壳转发过来的鼠标移动：在面板上就让面板能点
window.addEventListener('mousemove', (e) => {
  const r = panel.getBoundingClientRect()
  const now = e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom
  if (now !== over) {
    over = now
    window.scrollShot.panel(now)
  }
})

$('done').addEventListener('click', () => window.scrollShot.finish('copy'))
$('chat').addEventListener('click', () => window.scrollShot.finish('chat'))
$('save').addEventListener('click', () => window.scrollShot.finish('save'))
$('cancel').addEventListener('click', () => window.scrollShot.cancel())
$('auto').addEventListener('click', () => window.scrollShot.auto(!auto))
