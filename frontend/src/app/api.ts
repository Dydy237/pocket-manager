// Client de l'API PocketManager.
// - Le jeton d'accès (10 min) vit seulement en mémoire : jamais dans localStorage, hors de portée d'un script injecté qui fouillerait le stockage.
// - Le jeton de rafraîchissement est dans un cookie HttpOnly que JavaScript ne voit pas.
// - Sur 401, on rafraîchit une fois puis on rejoue la requête ; sinon retour à la connexion.

let access: string | null = null
let refreshing: Promise<boolean> | null = null

export class ApiError extends Error {
  status: number
  code?: string
  constructor(status: number, message: string, code?: string) {
    super(message)
    this.status = status
    this.code = code
  }
}

const APP_HEADER = { 'X-Requested-With': 'PocketManager' }

export const OFFLINE = 'Le serveur ne répond pas. Vérifiez votre connexion, puis réessayez.'

/** Renouvelle la session. Sans réseau, lève ApiError(0) : hors connexion, on ne renvoie pas vers la page de connexion. */
export function refreshSession(): Promise<boolean> {
  refreshing ??= fetch('/api/v1/auth/refresh/', { method: 'POST', credentials: 'same-origin', headers: APP_HEADER })
    .catch(() => {
      throw new ApiError(0, OFFLINE)
    })
    .then(async (r) => {
      if (!r.ok) return false
      access = ((await r.json()) as { access: string }).access
      return true
    })
    .finally(() => {
      refreshing = null
    })
  return refreshing
}

export function goToLogin() {
  access = null
  location.assign('/connexion.html')
}

async function request<T>(method: string, path: string, body?: unknown, retry = true): Promise<T> {
  const isForm = body instanceof FormData
  const r = await fetch(`/api/v1${path}`, {
    method,
    credentials: 'same-origin',
    headers: { ...APP_HEADER, ...(access ? { Authorization: `Bearer ${access}` } : {}), ...(body && !isForm ? { 'Content-Type': 'application/json' } : {}) },
    body: body === undefined ? undefined : isForm ? body : JSON.stringify(body),
  }).catch(() => {
    throw new ApiError(0, OFFLINE)
  })
  if (r.status === 401 && retry) {
    if (await refreshSession()) return request<T>(method, path, body, false)
    goToLogin()
    throw new ApiError(401, 'Session expirée.')
  }
  if (r.status === 204) return undefined as T
  const data = (await r.json().catch(() => ({}))) as { detail?: string; code?: string; fields?: Record<string, string[]> }
  if (!r.ok) {
    const fieldMsg = data.fields ? Object.values(data.fields).flat().join(' ') : ''
    throw new ApiError(r.status, fieldMsg || data.detail || 'Cela n’a pas abouti. Réessayez dans une minute.', data.code)
  }
  return data as T
}

export const api = {
  get: <T>(p: string) => request<T>('GET', p),
  post: <T>(p: string, b?: unknown) => request<T>('POST', p, b ?? {}),
  patch: <T>(p: string, b: unknown) => request<T>('PATCH', p, b),
  put: <T>(p: string, b: unknown) => request<T>('PUT', p, b),
  del: <T>(p: string, b?: unknown) => request<T>('DELETE', p, b),
  upload: <T>(p: string, form: FormData) => request<T>('POST', p, form),
  /** Image protégée (pièce KYC) : lue avec le jeton, affichée par une adresse blob: locale, jamais mise en cache. */
  async blob(p: string, retry = true): Promise<Blob> {
    const r = await fetch(`/api/v1${p}`, { credentials: 'same-origin', cache: 'no-store', headers: { ...APP_HEADER, ...(access ? { Authorization: `Bearer ${access}` } : {}) } }).catch(() => {
      throw new ApiError(0, OFFLINE)
    })
    if (r.status === 401 && retry && (await refreshSession())) return api.blob(p, false)
    if (!r.ok) throw new ApiError(r.status, 'Document indisponible.')
    return r.blob()
  },
  async logout() {
    await fetch('/api/v1/auth/logout/', { method: 'POST', credentials: 'same-origin', headers: APP_HEADER }).catch(() => undefined)
    access = null
    location.assign('/connexion.html')
  },
}

/** Identifiants de route sûrs : seuls des UUID partent dans une URL. */
export const id = (v: string) => (/^[0-9a-f-]{36}$/i.test(v) ? v : 'invalide')
