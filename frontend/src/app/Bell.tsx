// Cloche de notifications, en haut de chaque page (espace utilisateur et espace administrateur).
// Utilisateur : les alertes calculées (budgets, échéances, objectifs, rappels), lues côté serveur.
// Administrateur : ce qui demande l'attention de l'équipe (KYC à examiner, maintenance…), lu sur cet appareil.
import { useCallback, useEffect, useRef, useState } from 'react'
import { useStore } from './store'
import { notices } from './engine'
import { cmd } from './commands'
import { api } from './api'
import { dateShort } from './money'

export interface BellItem {
  id: string
  title: string
  text: string
  link: string
  date: string
  urgent?: boolean
}

const ADMIN_READ = 'pm-admin-read'
const readLocal = (): string[] => {
  try {
    return JSON.parse(localStorage.getItem(ADMIN_READ) ?? '[]') as string[]
  } catch {
    return []
  }
}

export function useAdminAlerts() {
  const [items, setItems] = useState<BellItem[]>([])
  const [read, setRead] = useState<string[]>(readLocal)
  const load = useCallback(() => {
    api.get<{ items: BellItem[] }>('/admin/notifications/').then((d) => setItems(d.items)).catch(() => undefined)
  }, [])
  useEffect(() => {
    load()
    const t = setInterval(load, 60_000)
    return () => clearInterval(t)
  }, [load])
  const mark = (ids: string[]) => {
    const next = [...new Set([...read, ...ids])].slice(-200)
    setRead(next)
    try {
      localStorage.setItem(ADMIN_READ, JSON.stringify(next))
    } catch {
      /* stockage indisponible : lu pour cette visite seulement */
    }
  }
  return { items, read, mark }
}

export function Bell({ space }: { space: 'user' | 'admin' }) {
  return space === 'admin' ? <AdminBell /> : <UserBell />
}

function UserBell() {
  const { user, act } = useStore()
  const items: BellItem[] = notices(user, user.config.thresholds).map((n) => ({ id: n.id, title: n.title, text: n.text, link: n.link, date: n.date, urgent: n.kind === 'overdue' || n.kind === 'budget' }))
  return <BellMenu items={items} read={user.readNotifications} mark={(ids) => void act(() => cmd.markRead(ids))} all="#/notifications" />
}

function AdminBell() {
  const { items, read, mark } = useAdminAlerts()
  return <BellMenu items={items} read={read} mark={mark} all="#/admin/notifications" />
}

function BellMenu({ items, read, mark, all }: { items: BellItem[]; read: string[]; mark: (ids: string[]) => void; all: string }) {
  const [open, setOpen] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  const unread = items.filter((i) => !read.includes(i.id))
  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent) => {
      if (!box.current?.contains(e.target as Node)) setOpen(false)
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false)
    }
    addEventListener('mousedown', onDown)
    addEventListener('keydown', onKey)
    return () => {
      removeEventListener('mousedown', onDown)
      removeEventListener('keydown', onKey)
    }
  }, [open])
  useEffect(() => {
    const close = () => setOpen(false)
    addEventListener('hashchange', close)
    return () => removeEventListener('hashchange', close)
  }, [])

  return (
    <div className="bell" ref={box}>
      <button type="button" className="bell__btn" aria-expanded={open} aria-haspopup="true" aria-label={unread.length ? `Notifications, ${unread.length} non lue${unread.length > 1 ? 's' : ''}` : 'Notifications'} onClick={() => setOpen((o) => !o)}>
        <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9" /><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" /></svg>
        {unread.length > 0 && <span className="bell__count" aria-hidden="true">{unread.length > 9 ? '9+' : unread.length}</span>}
      </button>
      {open && (
        <div className="bell__menu" role="region" aria-label="Dernières notifications">
          <div className="bell__head">
            <p className="bell__title">Notifications</p>
            {unread.length > 0 && <button type="button" className="btn btn--ghost btn--sm" onClick={() => mark(items.map((i) => i.id))}>Tout marquer comme lu</button>}
          </div>
          {items.length === 0 ? (
            <p className="bell__empty">Rien à signaler pour le moment.</p>
          ) : (
            <ul className="bell__list">
              {items.slice(0, 6).map((i) => (
                <li key={i.id} className={read.includes(i.id) ? '' : 'is-unread'}>
                  <a href={i.link} onClick={() => mark([i.id])}>
                    <span className="bell__item-title">{i.urgent && !read.includes(i.id) && <span className="bell__dot" aria-label="Important" />}{i.title}</span>
                    <span className="bell__item-text">{i.text}</span>
                    <span className="bell__item-date">{dateShort(i.date)}</span>
                  </a>
                </li>
              ))}
            </ul>
          )}
          <a className="bell__all" href={all}>Voir toutes les notifications</a>
        </div>
      )}
    </div>
  )
}
