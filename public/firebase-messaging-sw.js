/**
 * INFraVolt Service Worker for Browser Push Notifications.
 * Handles background push events when the application is not actively focused.
 */

self.addEventListener('install', () => {
  self.skipWaiting()
})

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim())
})

self.addEventListener('push', (event) => {
  let payload
  try {
    payload = event.data ? event.data.json() : {}
  } catch {
    payload = {
      notification: {
        title: 'INFraVolt Operational Alert',
        body: event.data ? event.data.text() : 'New electricity infrastructure activity detected.',
      },
    }
  }

  const notification = payload.notification || {}
  const data = payload.data || {}

  const title = notification.title || data.title || 'INFraVolt Operational Alert'
  const options = {
    body: notification.body || data.message || 'New infrastructure activity requires review.',
    icon: '/infravolt-logo.png',
    badge: '/favicon.svg',
    data: {
      actionUrl: data.actionUrl || '/',
      notificationId: data.notificationId || null,
      type: data.type || 'alert',
    },
    tag: data.tag || `infravolt-${Date.now()}`,
    renotify: true,
  }

  event.waitUntil(self.registration.showNotification(title, options))
})

self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  const targetUrl = event.notification?.data?.actionUrl || '/'

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((windowClients) => {
      for (const client of windowClients) {
        if (client.url.includes(self.location.origin) && 'focus' in client) {
          if ('navigate' in client && targetUrl !== '/') {
            client.navigate(targetUrl)
          }
          return client.focus()
        }
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow(targetUrl)
      }
    }),
  )
})
