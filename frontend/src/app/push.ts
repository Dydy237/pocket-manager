// Notifications push : abonnement de cet appareil (navigateur ou application installée).
// Sur iPhone, Apple ne les autorise que si PocketManager est ajouté à l'écran d'accueil (iOS 16.4 ou plus).
// Règle : chaque étape a un délai maximal et ses erreurs sont rattrapées. Le panneau ne doit jamais rester invisible.
import { api } from './api'

export type PushState = 'unsupported' | 'ios-install' | 'off-server' | 'denied' | 'off' | 'on' | 'error'

const ios = () => /iphone|ipad|ipod/i.test(navigator.userAgent)
export const standalone = () => matchMedia('(display-mode: standalone)').matches || (navigator as Navigator & { standalone?: boolean }).standalone === true

/** Rejette si la promesse ne répond pas à temps (service push indisponible sur certains téléphones). */
function within<T>(p: Promise<T>, ms = 6000, what = 'Le téléphone ne répond pas'): Promise<T> {
  return Promise.race([p, new Promise<T>((_, no) => setTimeout(() => no(new Error(what)), ms))])
}

function keyBytes(b64: string): Uint8Array<ArrayBuffer> {
  const pad = '='.repeat((4 - (b64.length % 4)) % 4)
  const raw = atob((b64 + pad).replace(/-/g, '+').replace(/_/g, '/'))
  const out = new Uint8Array(new ArrayBuffer(raw.length))
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i)
  return out
}

async function registration(): Promise<ServiceWorkerRegistration> {
  const reg = (await within(navigator.serviceWorker.getRegistration())) ?? (await within(navigator.serviceWorker.register('/sw.js')))
  return reg
}

export async function pushState(): Promise<{ state: PushState; detail?: string }> {
  try {
    if (!('Notification' in window) || !('PushManager' in window) || !('serviceWorker' in navigator)) return { state: ios() && !standalone() ? 'ios-install' : 'unsupported' }
    const info = await within(api.get<{ enabled: boolean }>('/push/')).catch(() => ({ enabled: false }))
    if (!info.enabled) return { state: 'off-server' }
    if (Notification.permission === 'denied') return { state: 'denied' }
    const reg = await registration()
    const sub = await within(reg.pushManager.getSubscription())
    return { state: sub && Notification.permission === 'granted' ? 'on' : 'off' }
  } catch (e) {
    return { state: 'error', detail: e instanceof Error ? e.message : String(e) }
  }
}

export async function enablePush(): Promise<void> {
  const { publicKey } = await api.get<{ publicKey: string | null }>('/push/')
  if (!publicKey) throw new Error('Les notifications ne sont pas encore activées sur le serveur.')
  const perm = await Notification.requestPermission()
  if (perm !== 'granted')
    throw new Error(standalone() ? 'Autorisation refusée. Ouvrez les réglages du téléphone > Applications > PocketManager > Notifications, puis activez-les.' : 'Autorisation refusée. Autorisez les notifications pour ce site dans les réglages du navigateur.')
  const reg = await registration()
  await within(navigator.serviceWorker.ready, 10000)
  let sub = await within(reg.pushManager.getSubscription())
  if (!sub) {
    try {
      sub = await within(reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(publicKey) }), 15000)
    } catch (e) {
      throw new Error(`Le service de notifications du téléphone a refusé l’abonnement (${e instanceof Error ? e.message : e}). Vérifiez que les services Google Play sont à jour, puis réessayez.`)
    }
  }
  const json = sub.toJSON()
  await api.post('/push/', { endpoint: json.endpoint, keys: json.keys })
}

export async function disablePush(): Promise<void> {
  const reg = await registration()
  const sub = await within(reg.pushManager.getSubscription())
  if (sub) {
    await api.del('/push/', { endpoint: sub.endpoint }).catch(() => undefined)
    await sub.unsubscribe()
  }
}
