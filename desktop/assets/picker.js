// 选择要共享的屏幕或窗口。内容全用 textContent 和 img.src 填，不拼 HTML
const $ = (id) => document.getElementById(id)
let chosen = null

window.picker.onSources((data) => {
  if (!data || !Array.isArray(data.sources)) return
  document.documentElement.lang = data.labels.lang
  document.title = data.labels.title
  $('title').textContent = data.labels.title
  $('cancel').textContent = data.labels.cancel
  $('share').textContent = data.labels.share
  const buttons = []
  for (const source of data.sources) {
    const button = document.createElement('button')
    button.type = 'button'
    button.className = 'item'
    button.setAttribute('aria-pressed', 'false')
    const img = document.createElement('img')
    img.alt = ''
    img.src = source.thumbnail
    const label = document.createElement('span')
    label.textContent = source.isScreen && data.sources.filter((s) => s.isScreen).length === 1 ? data.labels.entireScreen : source.name
    button.append(img, label)
    button.addEventListener('click', () => {
      chosen = source.id
      for (const b of buttons) b.setAttribute('aria-pressed', String(b === button))
      $('share').disabled = false
    })
    button.addEventListener('dblclick', () => window.picker.pick(source.id))
    buttons.push(button)
    $('list').append(button)
  }
})

$('share').addEventListener('click', () => chosen && window.picker.pick(chosen))
$('cancel').addEventListener('click', () => window.picker.cancel())
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') window.picker.cancel()
})
