// 由 service worker 引入（vite.config.ts 里的 workbox.importScripts）。
// 服务器发来的推送已经解密成 JSON：{ title, body, url, tag }，来电多 type=call、callId，见 docs/events.md「浏览器推送」。

// 苹果的推送（iPhone、iPad 上所有浏览器都是 WebKit；Mac 上的 Safari）：每条推送都必须弹通知
const ua = (self.navigator && self.navigator.userAgent) || ''
const applePush = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && /Safari/.test(ua) && !/Chrome|Chromium|Edg|Firefox/.test(ua))

self.addEventListener('push', (event) => {
  let data = {}
  try {
    data = event.data ? event.data.json() : {}
  } catch {
    data = { title: 'Chat', body: event.data ? event.data.text() : '' }
  }
  event.waitUntil(
    (async () => {
      // 主屏幕图标上的未读数（iPhone 16.4 起从主屏幕打开的网页、装成应用的 Chrome / Edge）：消息推送带着服务器算好的总数
      if (typeof data.badge === 'number' && self.navigator.setAppBadge) {
        const badge = data.badge > 0 ? self.navigator.setAppBadge(data.badge) : self.navigator.clearAppBadge()
        await badge.catch(() => undefined)
      }
      // 页面开着并且正在看的时候不弹：未读数和提醒在页面里已经有了（测试通知照样弹）
      const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
      const watching = windows.some((w) => w.focused && w.visibilityState === 'visible')
      if (watching && data.tag !== 'test') {
        // iPhone、iPad（还有 Mac 的 Safari）规定每条推送都要弹通知，不弹的话几次以后悄悄取消订阅，以后什么都收不到。
        // 那里弹一条不出声的再马上收起来
        if (applePush) {
          await self.registration.showNotification(data.title || 'Chat', { body: data.body || '', tag: 'seen', silent: true })
          const shown = await self.registration.getNotifications({ tag: 'seen' })
          shown.forEach((n) => n.close())
        }
        return
      }
      // 来电（type=call）：页面里已经在弹来电界面时也不用再弹。通知一直留着、直到点掉，点开后页面自己找到还在响的电话
      const call = data.type === 'call'
      // 提示音选了「关」、免打扰里：不出声，也不能带振动（浏览器规定两个一起给就报错，通知整条弹不出来）
      const silent = data.sound === 'off'
      // iPhone 不认 renotify：同一个 tag 的旧通知先收掉再弹，当成新的一条，才会再响一声（来电响铃期间服务器隔几秒发一次）
      if (applePush && data.tag) {
        const old = await self.registration.getNotifications({ tag: data.tag })
        old.forEach((n) => n.close())
      }
      await self.registration.showNotification(data.title || 'Chat', {
        body: data.body || '',
        // 同一个会话只留最新一条，不会堆满通知中心（没接的话，随后的「未接来电」会换掉这条「来电」）
        tag: data.tag || undefined,
        renotify: Boolean(data.tag),
        icon: '/favicon.svg',
        requireInteraction: call || undefined,
        vibrate: call && !silent ? [400, 200, 400, 200, 400] : undefined,
        // 别的时候是系统的声音（浏览器不让网页指定通知声音）
        silent,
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
        // 已经开着就切过去，让页面自己跳到会话（不整页刷新）。先叫页面跳、再切过去：
        // 有的浏览器（iPhone）不让 focus()，报错的话以前连跳转也没发，页面停在原处像是一直没加载出来
        open.postMessage({ type: 'chat:navigate', url: path })
        await open.focus().catch(() => undefined)
        return
      }
      await self.clients.openWindow(new URL(path, self.location.origin).href)
    })(),
  )
})
