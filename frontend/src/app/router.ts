// Routage par le hash (#/transactions?type=expense) : l'état des filtres vit dans l'URL.
import { useEffect, useState } from 'react'

export interface Route {
  path: string
  query: URLSearchParams
}

const parse = (): Route => {
  const raw = location.hash.replace(/^#/, '') || '/'
  const [path, q = ''] = raw.split('?')
  return { path: path.replace(/\/+$/, '') || '/', query: new URLSearchParams(q) }
}

export function useRoute(): Route {
  const [r, setR] = useState(parse)
  useEffect(() => {
    const on = () => setR(parse())
    addEventListener('hashchange', on)
    return () => removeEventListener('hashchange', on)
  }, [])
  return r
}

/** Met à jour la requête sans ajouter d'entrée d'historique. */
export function setQuery(path: string, q: Record<string, string | undefined>) {
  const p = new URLSearchParams()
  for (const [k, v] of Object.entries(q)) if (v) p.set(k, v)
  const s = p.toString()
  history.replaceState(null, '', `#${path}${s ? `?${s}` : ''}`)
  dispatchEvent(new HashChangeEvent('hashchange'))
}
