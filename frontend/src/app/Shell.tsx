import { useEffect, useState, type ReactNode } from 'react'
import { useStore } from './store'
import { notices } from './engine'

export interface NavItem {
  path: string
  label: string
  badge?: number
}

export function Shell({ space, nav, current, children }: { space: 'user' | 'admin'; nav: NavItem[]; current: string; children: ReactNode }) {
  const { toast, user } = useStore()
  const [open, setOpen] = useState(false)
  useEffect(() => {
    setOpen(false)
  }, [current])

  return (
    <div className={`shell shell--${space}`}>
      <a className="skip" href="#contenu" onClick={(e) => { e.preventDefault(); document.getElementById('contenu')?.focus() }}>
        Aller au contenu
      </a>
      <aside className={`side${open ? ' is-open' : ''}`} aria-label="Navigation principale">
        <a className="side__brand" href={space === 'admin' ? '#/admin' : '#/'}>
          <img src="/logo-light.svg" width="32" height="32" alt="" />
          <span>PocketManager</span>
        </a>
        {space === 'admin' && <p className="side__space">Administration</p>}
        <nav>
          <ul className="side__nav">
            {nav.map((n) => (
              <li key={n.path}>
                <a href={`#${n.path}`} aria-current={current === n.path ? 'page' : undefined}>
                  <span>{n.label}</span>
                  {!!n.badge && <span className="badge" aria-label={`${n.badge} non lues`}>{n.badge}</span>}
                </a>
              </li>
            ))}
          </ul>
        </nav>
        <div className="side__foot">
          {space === 'user' ? (
            <>
              <p className="side__who">{user.profile.name}</p>
              <a href="#/admin">Espace administrateur</a>
            </>
          ) : (
            <a href="#/">Revenir à mon espace</a>
          )}
          <a href="/">Site PocketManager</a>
        </div>
      </aside>

      <div className="main">
        <div className="topbar">
          <button type="button" className="btn btn--ghost btn--sm topbar__menu" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
            Menu
          </button>
          <a className="topbar__brand" href={space === 'admin' ? '#/admin' : '#/'}>
            <img src="/logo-light.svg" width="28" height="28" alt="" />
            <span>PocketManager</span>
          </a>
          {space === 'user' && (
            <a className="btn btn--primary btn--sm" href="#/transactions?ajouter=1">
              Nouvelle opération
            </a>
          )}
        </div>
        <main id="contenu" tabIndex={-1} className="content">
          {children}
        </main>
      </div>
      {open && <button type="button" className="scrim" aria-label="Fermer le menu" onClick={() => setOpen(false)} />}
      <div className="toast" role="status" aria-live="polite">
        {toast && <p>{toast}</p>}
      </div>
    </div>
  )
}

export function useUnread() {
  const { user, admin } = useStore()
  return notices(user, admin.config.thresholds).filter((n) => !user.readNotifications.includes(n.id)).length
}
