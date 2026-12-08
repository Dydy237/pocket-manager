// Notifications push : abonnement de cet appareil (navigateur ou application installée).
// Sur iPhone, Apple ne les autorise que si PocketManager est ajouté à l'écran d'accueil (iOS 16.4 ou plus).
import { api } from './api'

export type PushState = 'unsupported' | 'ios-install' | 'off-server' | 'denied' | 'off' | 'on'

const ios = () => /iphone|ipad|ipod/i.test(navigator.userAgent)
const standalone = () => matchMedia('(display-mode: standalone)').matches || (navigator as Navigator & { standalone?: boolean }).standalone === true

function keyBytes(b64: string): Uint8Array<ArrayBuffer> {
  const pad = '='.repeat((4 - (b64.length % 4)) % 4)
  const raw = atob((b64 + pad).replace(/-/g, '+').replace(/_/g, '/'))
  const out = new Uint8Array(new ArrayBuffer(raw.length))
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i)
  return out
}

async function registration() {
  if (!('serviceWorker' in navigator)) return null
  return (await navigator.serviceWorker.getRegistration()) ?? (await navigator.serviceWorker.register('/sw.js'))
}

export async function pushState(): Promise<PushState> {
  if (!('Notification' in window) || !('PushManager' in window) || !('serviceWorker' in navigator)) return ios() && !standalone() ? 'ios-install' : 'unsupported'
  const info = await api.get<{ enabled: boolean }>('/push/').catch(() => ({ enabled: false }))
  if (!info.enabled) return 'off-server'
  if (Notification.permission === 'denied') return 'denied'
  const reg = await registration()
  const sub = await reg?.pushManager.getSubscription()
  return sub && Notification.permission === 'granted' ? 'on' : 'off'
}

export async function enablePush(): Promise<void> {
  const { publicKey } = await api.get<{ publicKey: string | null }>('/push/')
  if (!publicKey) throw new Error('Les notifications ne sont pas encore activées sur le serveur.')
  const perm = await Notification.requestPermission()
  if (perm !== 'granted') throw new Error('Autorisation refusée. Vous pouvez la redonner dans les réglages du navigateur.')
  const reg = await registration()
  if (!reg) throw new Error('Ce navigateur ne prend pas en charge les notifications.')
  await navigator.serviceWorker.ready
  let sub = await reg.pushManager.getSubscription()
  if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(publicKey) })
  const json = sub.toJSON()
  await api.post('/push/', { endpoint: json.endpoint, keys: json.keys })
}

export async function disablePush(): Promise<void> {
  const reg = await registration()
  const sub = await reg?.pushManager.getSubscription()
  if (sub) {
    await api.del('/push/', { endpoint: sub.endpoint }).catch(() => undefined)
    await sub.unsubscribe()
  }
}
