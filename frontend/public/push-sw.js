// 由 service worker 引入（vite.config.ts 里的 workbox.importScripts）。
// 服务器发来的推送已经解密成 JSON：{ title, body, url, tag }，来电多 type=call、callId，见 docs/events.md「浏览器推送」。

self.addEventListener('push', (event) => {
  let data = {}
  try {
    data = event.data ? event.data.json() : {}
  } catch {
    data = { title: 'Chat', body: event.data ? event.data.text() : '' }
  }
  event.waitUntil(
    (async () => {
      // 页面开着并且正在看的时候不弹：未读数和提醒在页面里已经有了（测试通知照样弹）
      const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
      const watching = windows.some((w) => w.focused && w.visibilityState === 'visible')
      if (watching && data.tag !== 'test') return
      // 来电（type=call）：页面里已经在弹来电界面时也不用再弹。通知一直留着、直到点掉，点开后页面自己找到还在响的电话
      const call = data.type === 'call'
      await self.registration.showNotification(data.title || 'Chat', {
        body: data.body || '',
        // 同一个会话只留最新一条，不会堆满通知中心（没接的话，随后的「未接来电」会换掉这条「来电」）
        tag: data.tag || undefined,
        renotify: Boolean(data.tag),
        icon: '/favicon.svg',
        requireInteraction: call || undefined,
        vibrate: call ? [400, 200, 400, 200, 400] : undefined,
        // 提示音选了「关」：不出声。别的时候是系统的声音（浏览器不让网页指定通知声音）
        silent: data.sound === 'off',
        // callId：页面打开后收起这些「来电」通知（还在响的话页面里有来电界面）
        data: { url: data.url || '/', callId: call ? data.callId : undefined },
      })
    })(),
  )
})

self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  const path = (event.notification.data && event.notification.data.url) || '/'
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
      const open = windows.find((w) => new URL(w.url).origin === self.location.origin)
      if (open) {
        // 已经开着就切过去，让页面自己跳到会话（不整页刷新）
        await open.focus()
        open.postMessage({ type: 'chat:navigate', url: path })
        return
      }
      await self.clients.openWindow(new URL(path, self.location.origin).href)
    })(),
  )
})
