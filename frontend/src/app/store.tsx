// État de l'application, gardé sur cet appareil (localStorage) tant que l'API n'est pas branchée.
// Pour brancher le backend : remplacer load/save par des appels à /api/v1/…,
// les règles de engine.ts restent la référence des contrôles côté serveur.

import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import type { AdminState, UserState } from './types'
import { RuleError } from './engine'
import { seedAdmin, seedUser } from './seed'

const KEY_USER = 'pocketmanager.demo.user.v1'
const KEY_ADMIN = 'pocketmanager.demo.admin.v1'

function load<T>(key: string, make: () => T): T {
  try {
    const raw = localStorage.getItem(key)
    if (raw) return JSON.parse(raw) as T
  } catch {
    /* données illisibles : on repart de la démo */
  }
  return make()
}

interface Ctx {
  user: UserState
  admin: AdminState
  /** Applique une commande du moteur. Renvoie le message d'erreur, ou null si tout s'est bien passé. */
  run: (fn: (s: UserState) => UserState, done?: string) => string | null
  runAdmin: (fn: (s: AdminState) => AdminState, done?: string) => void
  toast: string | null
  say: (msg: string) => void
  resetDemo: () => void
  wipe: () => void
}

const StoreCtx = createContext<Ctx | null>(null)

export function StoreProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<UserState>(() => load(KEY_USER, () => seedUser()))
  const [admin, setAdmin] = useState<AdminState>(() => load(KEY_ADMIN, () => seedAdmin()))
  const [toast, setToast] = useState<string | null>(null)

  useEffect(() => {
    localStorage.setItem(KEY_USER, JSON.stringify(user))
  }, [user])
  useEffect(() => {
    localStorage.setItem(KEY_ADMIN, JSON.stringify(admin))
  }, [admin])

  // Thème : clair, sombre ou celui du système.
  useEffect(() => {
    const t = user.profile.theme
    if (t === 'system') delete document.documentElement.dataset.mode
    else document.documentElement.dataset.mode = t
  }, [user.profile.theme])

  useEffect(() => {
    if (!toast) return
    const id = setTimeout(() => setToast(null), 4000)
    return () => clearTimeout(id)
  }, [toast])

  const run = useCallback(
    (fn: (s: UserState) => UserState, done?: string) => {
      try {
        // Le moteur valide d'abord : si la règle échoue, rien n'est modifié (tout ou rien).
        const next = fn(user)
        setUser(next)
        if (done) setToast(done)
        return null
      } catch (e) {
        if (e instanceof RuleError) return e.message
        throw e
      }
    },
    [user],
  )

  const runAdmin = useCallback((fn: (s: AdminState) => AdminState, done?: string) => {
    setAdmin((s) => fn(s))
    if (done) setToast(done)
  }, [])

  const value = useMemo<Ctx>(
    () => ({
      user,
      admin,
      run,
      runAdmin,
      toast,
      say: setToast,
      resetDemo: () => {
        setUser(seedUser())
        setAdmin(seedAdmin())
        setToast('Les données de démonstration ont été remises à zéro.')
      },
      wipe: () => {
        localStorage.removeItem(KEY_USER)
        localStorage.removeItem(KEY_ADMIN)
        location.assign('/')
      },
    }),
    [user, admin, run, runAdmin, toast],
  )

  return <StoreCtx.Provider value={value}>{children}</StoreCtx.Provider>
}

export function useStore() {
  const c = useContext(StoreCtx)
  if (!c) throw new Error('useStore hors du StoreProvider')
  return c
}
