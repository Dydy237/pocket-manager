// Activer les notifications sur cet appareil. Affiché dans Paramètres, et en invitation sur la page Notifications.
import { useEffect, useState } from 'react'
import { useStore } from '../store'
import { api, ApiError } from '../api'
import { disablePush, enablePush, pushState, type PushState } from '../push'

const TEXT: Record<PushState, string> = {
  unsupported: 'Ce navigateur ne reçoit pas les notifications. Essayez Chrome sur Android, ou installez l’application.',
  'ios-install': 'Sur iPhone : touchez Partager, puis « Sur l’écran d’accueil ». Ouvrez PocketManager depuis cette icône pour activer les notifications.',
  'off-server': 'Les notifications arrivent très bientôt.',
  denied: 'Les notifications sont bloquées pour ce site. Autorisez-les dans les réglages du navigateur (icône à gauche de l’adresse), puis revenez ici.',
  off: 'Recevez vos rappels et alertes même quand l’application est fermée : budget dépassé, échéance, bonus de parrainage.',
  on: 'Ce téléphone reçoit vos rappels et alertes.',
}

export function PushPanel({ invite }: { invite?: boolean }) {
  const { say } = useStore()
  const [state, setState] = useState<PushState | null>(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    let alive = true
    void pushState().then((s) => alive && setState(s))
    return () => {
      alive = false
    }
  }, [])

  if (!state || (invite && state !== 'off' && state !== 'ios-install')) return null

  const run = async (f: () => Promise<void>, done: string) => {
    setBusy(true)
    try {
      await f()
      say(done)
    } catch (e) {
      say(e instanceof Error ? e.message : 'Cela n’a pas abouti.')
    } finally {
      setBusy(false)
      setState(await pushState())
    }
  }
  const test = async () => {
    try {
      say((await api.post<{ detail: string }>('/push/test/')).detail)
    } catch (e) {
      say(e instanceof ApiError ? e.message : 'Envoi impossible.')
    }
  }

  return (
    <section className={`panel push${invite ? ' push--invite' : ''}`} aria-labelledby="push-title">
      <div className="push__text">
        <h2 className="panel__title" id="push-title">{invite ? 'Ne ratez plus rien' : 'Notifications sur cet appareil'}</h2>
        <p className="muted">{TEXT[state]}</p>
      </div>
      <div className="push__actions">
        {state === 'off' && <button type="button" className="btn btn--primary" disabled={busy} aria-busy={busy} onClick={() => void run(enablePush, 'Notifications activées sur cet appareil.')}>Activer les notifications</button>}
        {state === 'on' && (
          <>
            <button type="button" className="btn btn--quiet" onClick={() => void test()}>Envoyer un test</button>
            <button type="button" className="btn btn--ghost" disabled={busy} onClick={() => void run(disablePush, 'Notifications désactivées sur cet appareil.')}>Désactiver</button>
          </>
        )}
      </div>
    </section>
  )
}
