// 「提取文字」的窗口：左边截图，右边认出来的字（可以改、选）。「复制」：选了一段就复制那一段，没选就复制全部。
const $ = (id) => document.getElementById(id)
const text = $('text')
const status = $('status')

const LABELS = {
  'zh-CN': {
    busy: '正在识别文字…',
    done: '可以直接改，选中一段只复制那一段',
    empty: '没有认出文字',
    nolang: '这台电脑没有装文字识别：Windows 设置 → 时间和语言 → 语言和区域 → 中文 → 语言选项 → 安装「光学字符识别」',
    failed: '识别失败，请再截一次试试',
    copy: '复制', copySel: '复制选中的', copied: '已复制', close: '关闭',
  },
  en: {
    busy: 'Recognizing text…',
    done: 'You can edit it; select part to copy only that',
    empty: 'No text found',
    nolang: 'No text recognition installed: Windows Settings → Time & language → Language & region → language options → Optical character recognition',
    failed: 'Recognition failed, try another screenshot',
    copy: 'Copy', copySel: 'Copy selection', copied: 'Copied', close: 'Close',
  },
}
let L = LABELS['zh-CN']

function selection() {
  return text.selectionEnd > text.selectionStart ? text.value.slice(text.selectionStart, text.selectionEnd) : ''
}

function updateCopy() {
  $('copy').textContent = selection() ? L.copySel : L.copy
}

window.ocr.onState((data) => {
  if (!data || typeof data !== 'object') return
  L = LABELS[data.lang] ?? LABELS['zh-CN']
  document.documentElement.lang = data.lang === 'en' ? 'en' : 'zh-CN'
  document.title = data.lang === 'en' ? 'Extract text' : '提取文字'
  $('close').textContent = L.close
  updateCopy()
  if (data.image instanceof Uint8Array) $('img').src = URL.createObjectURL(new Blob([data.image], { type: 'image/png' }))
  const state = typeof data.state === 'string' ? data.state : 'failed'
  status.textContent = L[state] ?? L.failed
  status.classList.toggle('problem', state === 'nolang' || state === 'failed')
  if (state === 'done') {
    text.value = typeof data.text === 'string' ? data.text : ''
    text.readOnly = false
    $('copy').disabled = false
    text.focus()
  }
})

text.addEventListener('select', updateCopy)
text.addEventListener('keyup', updateCopy)
text.addEventListener('mouseup', updateCopy)

$('copy').addEventListener('click', () => {
  window.ocr.copy(selection() || text.value)
  status.classList.remove('problem')
  status.textContent = L.copied
})
$('close').addEventListener('click', () => window.ocr.close())
window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') window.ocr.close()
})
