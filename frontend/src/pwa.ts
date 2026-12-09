// Installation de PocketManager comme une application (PWA).
// Le service worker n'est enregistré qu'en production : en développement, il gênerait le rechargement à chaud.

interface InstallPrompt extends Event {
  prompt: () => Promise<void>
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>
}

let deferred: InstallPrompt | null = null
const listeners = new Set<() => void>()

if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  addEventListener('load', () => navigator.serviceWorker.register('/sw.js').catch(() => undefined))
}

addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault() // on propose l'installation au bon moment, depuis un bouton
  deferred = e as InstallPrompt
  listeners.forEach((f) => f())
})
addEventListener('appinstalled', () => {
  deferred = null
  listeners.forEach((f) => f())
})

export const canInstall = () => deferred !== null

export function onInstallChange(f: () => void) {
  listeners.add(f)
  return () => {
    listeners.delete(f)
  }
}

export async function install() {
  if (!deferred) return false
  await deferred.prompt()
  const { outcome } = await deferred.userChoice
  deferred = null
  listeners.forEach((f) => f())
  return outcome === 'accepted'
}

// App verrouillée : pas de zoom au pincement ni au double-tap (iOS ignore user-scalable=no)
if (typeof document !== 'undefined') {
  for (const ev of ['gesturestart', 'gesturechange', 'gestureend']) {
    document.addEventListener(ev, (e) => e.preventDefault())
  }
}
