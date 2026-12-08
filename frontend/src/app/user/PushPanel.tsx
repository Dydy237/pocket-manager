// Activer les notifications sur cet appareil. Toujours visible dans Paramètres (jamais masqué pendant la vérification),
// et en invitation sur la page Notifications tant qu'elles ne sont pas activées.
import { useEffect, useState } from 'react'
import { useStore } from '../store'
import { api, ApiError } from '../api'
import { disablePush, enablePush, pushState, standalone, type PushState } from '../push'

const text = (s: PushState | 'checking'): string =>
  ({
    checking: 'Vérification de ce téléphone…',
    unsupported: 'Ce navigateur ne reçoit pas les notifications. Ouvrez PocketManager dans Chrome, ou installez l’application.',
    'ios-install': 'Sur iPhone : touchez Partager, puis « Sur l’écran d’accueil ». Ouvrez PocketManager depuis cette icône pour activer les notifications.',
    'off-server': 'Les notifications arrivent très bientôt.',
    denied: standalone()
      ? 'Les notifications de l’application sont coupées sur ce téléphone. Ouvrez Réglages > Applications > PocketManager > Notifications, activez-les, puis revenez ici.'
      : 'Les notifications sont bloquées pour ce site. Touchez le cadenas à gauche de l’adresse > Autorisations > Notifications, puis revenez ici.',
    off: 'Recevez vos rappels et alertes même quand l’application est fermée : budget dépassé, échéance, bonus de parrainage.',
    on: 'Ce téléphone reçoit vos rappels et alertes.',
    error: 'L’état des notifications n’a pas pu être lu sur ce téléphone. Vous pouvez quand même essayer de les activer.',
  })[s]

export function PushPanel({ invite }: { invite?: boolean }) {
  const { say } = useStore()
  const [state, setState] = useState<PushState | 'checking'>('checking')
  const [detail, setDetail] = useState<string | undefined>()
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const refresh = async () => {
    const r = await pushState()
    setState(r.state)
    setDetail(r.detail)
  }
  useEffect(() => {
    let alive = true
    void pushState().then((r) => {
      if (!alive) return
      setState(r.state)
      setDetail(r.detail)
    })
    // Retour depuis les réglages du téléphone : on relit l'autorisation.
    const back = () => document.visibilityState === 'visible' && void pushState().then((r) => alive && setState(r.state))
    document.addEventListener('visibilitychange', back)
    return () => {
      alive = false
      document.removeEventListener('visibilitychange', back)
    }
  }, [])

  if (invite && state !== 'off' && state !== 'ios-install' && state !== 'denied' && state !== 'error') return null

  const run = async (f: () => Promise<void>, done: string) => {
    setBusy(true)
    setErr(null)
    try {
      await f()
      say(done)
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Cela n’a pas abouti.')
    } finally {
      setBusy(false)
      await refresh()
    }
  }
  const test = async () => {
    setErr(null)
    try {
      say((await api.post<{ detail: string }>('/push/test/')).detail)
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : 'Envoi impossible.')
    }
  }
  const canEnable = state === 'off' || state === 'error' || state === 'denied'

  return (
    <section className={`panel push${invite ? ' push--invite' : ''}`} aria-labelledby={invite ? 'push-title-invite' : 'push-title'} aria-busy={state === 'checking'}>
      <div className="push__text">
        <h2 className="panel__title" id={invite ? 'push-title-invite' : 'push-title'}>{invite ? 'Ne ratez plus rien' : 'Notifications sur cet appareil'}</h2>
        <p className="muted">{text(state)}</p>
        {detail && <p className="help">Détail : {detail}</p>}
        {err && <p className="form-error" role="alert">{err}</p>}
      </div>
      <div className="push__actions">
        {canEnable && (
          <button type="button" className="btn btn--primary" disabled={busy} aria-busy={busy} onClick={() => void run(enablePush, 'Notifications activées sur ce téléphone.')}>
            {busy ? 'Activation…' : state === 'denied' ? 'Réessayer' : 'Activer les notifications'}
          </button>
        )}
        {state === 'on' && (
          <>
            <button type="button" className="btn btn--quiet" onClick={() => void test()}>Envoyer un test</button>
            <button type="button" className="btn btn--ghost" disabled={busy} onClick={() => void run(disablePush, 'Notifications désactivées sur ce téléphone.')}>Désactiver</button>
          </>
        )}
      </div>
    </section>
  )
}
