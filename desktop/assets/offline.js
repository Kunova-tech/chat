// 离线页：按系统语言显示文字；「现在重试」回到网页版（地址由外壳通过 ?url= 传进来，只接受 http(s)）
const params = new URLSearchParams(location.search)
if (params.get('lang') === 'en') {
  document.documentElement.lang = 'en'
  document.getElementById('title').textContent = 'Can’t reach the server'
  document.getElementById('body').textContent = 'Check your network. Chat tries again in 30 seconds.'
  document.getElementById('retry').textContent = 'Try again now'
}
document.getElementById('retry').addEventListener('click', () => {
  const url = params.get('url') || ''
  if (/^https?:\/\//.test(url)) location.href = url
})
