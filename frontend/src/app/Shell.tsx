import { useEffect, useState, type ReactNode } from 'react'
import { useStore } from './store'
import { notices } from './engine'
import { cmd } from './commands'
import { api } from './api'
import { Bell } from './Bell'

/** Mode réellement affiché : le choix de l'utilisateur, ou celui du téléphone. */
export function useMode(): 'light' | 'dark' {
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
  const { act } = useStore()
  const mode = useMode()
  const next = mode === 'dark' ? 'light' : 'dark'
  return (
    <button
      type="button"
      className={`btn btn--ghost btn--sm theme-toggle${compact ? ' theme-toggle--compact' : ''}`}
      aria-label={next === 'dark' ? 'Passer en mode nuit' : 'Passer en mode clair'}
      onClick={() => void act(() => cmd.updateProfile({ theme: next }))}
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
  return <img src="/logo.png" width={size} height={size} alt="" />
}

/** Le logo de Pocket AI, dans la couleur du mode affiché. */
export function AiMark({ size = 24, className = '' }: { size?: number; className?: string }) {
  const mode = useMode()
  return <img className={`ai-mark ${className}`} src={mode === 'dark' ? '/pocket-ai-light.png' : '/pocket-ai.png'} width={size} height={size} alt="" />
}

/** Photo de profil, ou les initiales sur une pastille. */
export function Avatar({ size = 40 }: { size?: number }) {
  const { user } = useStore()
  const [broken, setBroken] = useState(false)
  const initials = user.profile.name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]?.toUpperCase()).join('') || '?'
  useEffect(() => setBroken(false), [user.profile.avatar])
  return user.profile.avatar && !broken ? (
    <img className="avatar" src={user.profile.avatar} width={size} height={size} alt="" onError={() => setBroken(true)} />
  ) : (
    <span className="avatar avatar--initials" style={{ width: size, height: size }} aria-hidden="true">{initials}</span>
  )
}

function LogoutButton({ compact }: { compact?: boolean }) {
  const [busy, setBusy] = useState(false)
  return (
    <button
      type="button"
      className={`btn btn--ghost btn--sm logout${compact ? ' theme-toggle--compact' : ''}`}
      aria-label={compact ? 'Se déconnecter' : undefined}
      disabled={busy}
      aria-busy={busy}
      onClick={() => {
        setBusy(true)
        void api.logout()
      }}
    >
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" /><path d="m16 17 5-5-5-5" /><path d="M21 12H9" /></svg>
      {!compact && <span>Se déconnecter</span>}
    </button>
  )
}

export interface NavItem {
  path: string
  label: string
  badge?: number
  ai?: boolean
  soon?: boolean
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
                  <span className="side__label">{n.ai && <AiMark size={20} />}{n.label}</span>
                  {!!n.badge && <span className="badge" aria-label={`${n.badge} non lues`}>{n.badge}</span>}
                  {n.soon && <span className="soon-pill">Bientôt</span>}
                </a>
              </li>
            ))}
          </ul>
        </nav>
        <div className="side__foot">
          <a className="who" href="#/parametres">
            <Avatar size={40} />
            <span className="who__text">
              <span className="who__name">{user.profile.name}</span>
              <span className="who__mail">{user.profile.email}</span>
            </span>
          </a>
          {user.profile.isStaff && (space === 'user' ? <a href="#/admin">Espace administrateur</a> : <a href="#/">Revenir à mon espace</a>)}
          <ThemeToggle />
          <LogoutButton />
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
            <a className="btn btn--primary btn--sm" href="#/transactions?ajouter=1" aria-label="Nouvelle opération">
              Ajouter
            </a>
          )}
          <Bell space={space} />
          <a className="topbar__me" href="#/parametres" aria-label="Mon profil">
            <Avatar size={32} />
          </a>
        </div>
        <div className="deskbar"><Bell space={space} /></div>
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
  const { user } = useStore()
  return notices(user, user.config.thresholds).filter((n) => !user.readNotifications.includes(n.id)).length
}
