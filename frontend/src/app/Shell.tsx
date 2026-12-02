import { useEffect, useState, type ReactNode } from 'react'
import { useStore } from './store'
import { notices } from './engine'

/** Mode réellement affiché : le choix de l'utilisateur, ou celui du téléphone. */
function useMode(): 'light' | 'dark' {
  const { user } = useStore()
  const [mq] = useState(() => (typeof matchMedia === 'function' ? matchMedia('(prefers-color-scheme: dark)') : null))
  const [sys, setSys] = useState(mq?.matches ? 'dark' : 'light')
  useEffect(() => {
    if (!mq) return
    const on = () => setSys(mq.matches ? 'dark' : 'light')
    mq.addEventListener('change', on)
    return () => mq.removeEventListener('change', on)
  }, [mq])
  return user.profile.theme === 'system' ? (sys as 'light' | 'dark') : user.profile.theme
}

function ThemeToggle({ compact }: { compact?: boolean }) {
  const { run } = useStore()
  const mode = useMode()
  const next = mode === 'dark' ? 'light' : 'dark'
  return (
    <button
      type="button"
      className={`btn btn--ghost btn--sm theme-toggle${compact ? ' theme-toggle--compact' : ''}`}
      aria-label={next === 'dark' ? 'Passer en mode nuit' : 'Passer en mode clair'}
      onClick={() => run((s) => ({ ...s, profile: { ...s.profile, theme: next } }))}
    >
      {next === 'dark' ? (
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z" /></svg>
      ) : (
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="4" /><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41" /></svg>
      )}
      {!compact && <span>{next === 'dark' ? 'Mode nuit' : 'Mode clair'}</span>}
    </button>
  )
}

function Logo({ size }: { size: number }) {
  const mode = useMode()
  return <img src={mode === 'dark' ? '/logo.svg' : '/logo-light.svg'} width={size} height={size} alt="" />
}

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
          <Logo size={32} />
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
          <ThemeToggle />
        </div>
      </aside>

      <div className="main">
        <div className="topbar">
          <button type="button" className="btn btn--ghost btn--sm topbar__menu" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
            Menu
          </button>
          <a className="topbar__brand" href={space === 'admin' ? '#/admin' : '#/'}>
            <Logo size={28} />
            <span>PocketManager</span>
          </a>
          <ThemeToggle compact />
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
