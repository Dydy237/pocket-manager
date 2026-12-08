// Service worker de PocketManager : l'application s'ouvre même sans réseau.
// Règle de sécurité : on ne met en cache QUE des fichiers publics (pages, scripts, styles, images du site).
// Jamais l'API (/api/), donc jamais une donnée financière, un jeton ou une photo de profil.

const CACHE = 'pm-v2'
const SHELL = ['/', '/app.html', '/connexion.html', '/logo.png', '/favicon.png', '/manifest.webmanifest']

// Récupère une page et les fichiers /assets/ qu'elle charge, pour pouvoir la rouvrir hors ligne.
async function withAssets(cache, url) {
  const res = await fetch(url, { cache: 'no-cache' })
  if (!res.ok) return
  const html = await res.clone().text()
  await cache.put(url, res)
  const assets = [...html.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g)].map((m) => m[1])
  await cache.addAll([...new Set(assets)])
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE)
      await Promise.all(SHELL.map((u) => (u.endsWith('.html') || u === '/' ? withAssets(cache, u) : cache.add(u)).catch(() => undefined)))
      await self.skipWaiting()
    })(),
  )
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      for (const key of await caches.keys()) if (key !== CACHE) await caches.delete(key)
      await self.clients.claim()
    })(),
  )
})

self.addEventListener('fetch', (event) => {
  const req = event.request
  const url = new URL(req.url)
  if (req.method !== 'GET' || url.origin !== location.origin || url.pathname.startsWith('/api/')) return

  // Pages : le réseau d'abord (toujours la dernière version), la copie gardée si on est hors ligne.
  if (req.mode === 'navigate') {
    event.respondWith(
      (async () => {
        const cache = await caches.open(CACHE)
        try {
          const res = await fetch(req)
          if (res.ok) cache.put(url.pathname, res.clone())
          return res
        } catch {
          return (await cache.match(url.pathname)) || (await cache.match(url.pathname.startsWith('/app') ? '/app.html' : '/')) || Response.error()
        }
      })(),
    )
    return
  }

  // Scripts et styles construits : leur nom change à chaque version, la copie gardée suffit.
  if (url.pathname.startsWith('/assets/')) {
    event.respondWith(
      (async () => {
        const cache = await caches.open(CACHE)
        const hit = await cache.match(req)
        if (hit) return hit
        const res = await fetch(req)
        if (res.ok) cache.put(req, res.clone())
        return res
      })(),
    )
    return
  }

  // Images et icônes du site : la copie gardée tout de suite, mise à jour en arrière-plan.
  if (/\.(png|webp|jpg|svg|webmanifest)$/.test(url.pathname)) {
    event.respondWith(
      (async () => {
        const cache = await caches.open(CACHE)
        const hit = await cache.match(req)
        const update = fetch(req)
          .then((res) => {
            if (res.ok) cache.put(req, res.clone())
            return res
          })
          .catch(() => hit || Response.error())
        return hit || update
      })(),
    )
  }
})

// ---------- Notifications push ----------
// Le serveur envoie { title, body, url, tag }, chiffré pour cet appareil seul.
self.addEventListener('push', (event) => {
  let data = {}
  try {
    data = event.data ? event.data.json() : {}
  } catch {
    data = { body: event.data ? event.data.text() : '' }
  }
  const url = typeof data.url === 'string' && data.url.startsWith('/') ? data.url : '/app.html'
  event.waitUntil(
    self.registration.showNotification(data.title || 'PocketManager', {
      body: data.body || '',
      icon: '/icon-192.png',
      badge: '/favicon.png',
      tag: data.tag || 'pm',
      renotify: false,
      data: { url },
    }),
  )
})

// Toucher la notification : on rouvre l'application déjà ouverte, sinon une nouvelle fenêtre.
self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  const url = new URL(event.notification.data?.url || '/app.html', self.location.origin).href
  event.waitUntil(
    (async () => {
      const wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
      for (const w of wins) {
        if (new URL(w.url).pathname === new URL(url).pathname && 'focus' in w) {
          await w.navigate(url).catch(() => undefined)
          return w.focus()
        }
      }
      return self.clients.openWindow(url)
    })(),
  )
})
