// État de l'application, chargé depuis l'API. Le serveur fait foi :
// après chaque modification, on relit l'état complet (GET /state/), sans rien supposer côté navigateur.

import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import type { UserState } from './types'
import { api, ApiError, goToLogin, refreshSession } from './api'
import { setLanguage } from './i18n'

type Raw = Omit<UserState, 'version' | 'profile'> & {
  profile: { name: string; email: string; currency: UserState['profile']['currency']; theme: UserState['profile']['theme']; remind_entry: boolean; avatar: string | null; is_staff: boolean; language?: 'fr' | 'en' }
}

function adapt(r: Raw): UserState {
  const p = r.profile
  return {
    ...r,
    version: 1,
    profile: { name: p.name, email: p.email, currency: p.currency, theme: p.theme, remindEntry: p.remind_entry, avatar: p.avatar, isStaff: p.is_staff, language: p.language === 'en' ? 'en' : 'fr' },
    transactions: r.transactions.map((t) => ({ ...t, note: t.note || undefined })),
    goals: r.goals.map((g) => ({ ...g, deadline: g.deadline || undefined })),
    debts: r.debts.map((d) => ({ ...d, dueDate: d.dueDate || undefined, note: d.note || undefined })),
  }
}

interface Ctx {
  user: UserState
  /** Lance un appel d'API, puis recharge l'état. Renvoie le message d'erreur, ou null si tout s'est bien passé. */
  act: (call: () => Promise<unknown>, done?: string) => Promise<string | null>
  busy: boolean
  toast: string | null
  say: (msg: string) => void
  reload: () => Promise<void>
}

const StoreCtx = createContext<Ctx | null>(null)

type Boot = { phase: 'loading' } | { phase: 'error'; message: string; maintenance?: boolean; offline?: boolean } | { phase: 'ready'; user: UserState }

export function StoreProvider({ children }: { children: ReactNode }) {
  const [boot, setBoot] = useState<Boot>({ phase: 'loading' })
  const [busy, setBusy] = useState(false)
  const [toast, setToast] = useState<string | null>(null)

  const reload = useCallback(async () => {
    const raw = await api.get<Raw>('/state/')
    const user = adapt(raw)
    setLanguage(user.profile.language) // avant l'affichage : l'écran arrive directement dans la bonne langue
    setBoot({ phase: 'ready', user })
  }, [])

  // Ouverture : on récupère une session à partir du cookie, sinon retour à la connexion.
  useEffect(() => {
    let offline = false
    const open = async () => {
      offline = false
      setBoot({ phase: 'loading' })
      try {
        if (!(await refreshSession())) return goToLogin()
        await reload()
      } catch (e) {
        const err = e as ApiError
        offline = err.status === 0
        setBoot({ phase: 'error', message: err.message, maintenance: err.status === 503, offline })
      }
    }
    open()
    // Application installée ouverte sans réseau : on réessaie seul dès que la connexion revient.
    const back = () => {
      if (offline) open()
    }
    addEventListener('online', back)
    return () => removeEventListener('online', back)
  }, [reload])

  const theme = boot.phase === 'ready' ? boot.user.profile.theme : 'system'
  useEffect(() => {
    if (theme === 'system') delete document.documentElement.dataset.mode
    else document.documentElement.dataset.mode = theme
    try {
      localStorage.setItem('pm_theme', theme) // seul réglage gardé localement : éviter un flash de couleur au chargement
    } catch {
      /* stockage indisponible */
    }
  }, [theme])

  useEffect(() => {
    if (!toast) return
    const t = setTimeout(() => setToast(null), 4000)
    return () => clearTimeout(t)
  }, [toast])

  const act = useCallback(
    async (call: () => Promise<unknown>, done?: string) => {
      setBusy(true)
      try {
        await call()
        await reload()
        if (done) setToast(done)
        return null
      } catch (e) {
        return e instanceof ApiError ? e.message : 'Une erreur inattendue est survenue.'
      } finally {
        setBusy(false)
      }
    },
    [reload],
  )

  const value = useMemo<Ctx | null>(
    () => (boot.phase === 'ready' ? { user: boot.user, act, busy, toast, say: setToast, reload } : null),
    [boot, act, busy, toast, reload],
  )

  if (boot.phase === 'loading')
    return (
      <div className="boot" role="status" aria-live="polite">
        <img src="/logo.png" width="36" height="36" alt="" />
        <p>Chargement de votre espace…</p>
      </div>
    )
  if (boot.phase === 'error')
    return (
      <div className="boot" role="alert">
        <img src="/logo.png" width="36" height="36" alt="" />
        <p className="boot__title">{boot.maintenance ? 'Maintenance en cours' : boot.offline ? 'Vous êtes hors connexion' : 'Votre espace n’a pas pu se charger'}</p>
        <p>{boot.offline ? 'Vos comptes s’afficheront dès le retour du réseau. Rien n’est perdu : vos données sont gardées en sécurité sur le serveur.' : boot.message}</p>
        <button type="button" className="btn btn--primary" onClick={() => location.reload()}>
          Réessayer
        </button>
      </div>
    )
  return <StoreCtx.Provider value={value}>{children}</StoreCtx.Provider>
}

export function useStore() {
  const c = useContext(StoreCtx)
  if (!c) throw new Error('useStore hors du StoreProvider')
  return c
}
