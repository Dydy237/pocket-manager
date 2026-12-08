import { Component, lazy, Suspense, useEffect, type ReactNode } from 'react'
import { StoreProvider, useStore } from './store'
import { useRoute, type Route } from './router'
import { Shell, useUnread, type NavItem } from './Shell'
import { Dashboard } from './user/Dashboard'
import { Transactions } from './user/Transactions'
import { Wallets } from './user/Wallets'
import { Notifications } from './user/Notifications'
import type * as AdminModule from './admin/Admin'

/** Une page chargée à la demande peut échouer hors connexion : on le dit, au lieu d'un écran blanc. */
class PageGuard extends Component<{ children: ReactNode; path: string }, { failed: boolean }> {
  state = { failed: false }
  static getDerivedStateFromError() {
    return { failed: true }
  }
  componentDidUpdate(prev: { path: string }) {
    if (prev.path !== this.props.path && this.state.failed) this.setState({ failed: false })
  }
  render() {
    if (!this.state.failed) return this.props.children
    return <Empty title="Cette page n’a pas pu s’ouvrir" text="Vérifiez votre connexion : cette partie de l’application se télécharge à la première visite." action={<button type="button" className="btn btn--primary" onClick={() => location.reload()}>Réessayer</button>} />
  }
}

// Pages moins fréquentes, chargées à la première visite (le tableau de bord et les opérations restent immédiats).
const page = <T,>(load: () => Promise<T>, pick: (m: T) => unknown) =>
  lazy(async () => ({ default: pick(await load()) as React.ComponentType<{ route?: Route }> }))
const Budgets = page(() => import('./user/Budgets'), (m) => m.Budgets)
const Savings = page(() => import('./user/Savings'), (m) => m.Savings)
const Debts = page(() => import('./user/Debts'), (m) => m.Debts)
const Reports = page(() => import('./user/Reports'), (m) => m.Reports)
const Assistant = page(() => import('./user/Assistant'), (m) => m.Assistant)
const Settings = page(() => import('./user/Settings'), (m) => m.Settings)
const Tontine = page(() => import('./user/Tontine'), (m) => m.Tontine)
const Referral = page(() => import('./user/Referral'), (m) => m.Referral)
const Help = page(() => import('./user/Help'), (m) => m.Help)

// Espace administrateur chargé à la demande : les utilisateurs ne téléchargent jamais son code.
const admin = <K extends keyof typeof AdminModule>(name: K) =>
  lazy(async () => ({ default: (await import('./admin/Admin'))[name] as unknown as React.ComponentType<{ route?: Route }> }))
const AdminActivity = admin('AdminActivity')
const AdminAI = admin('AdminAI')
const AdminAudit = admin('AdminAudit')
const AdminCategories = admin('AdminCategories')
const AdminConfigPage = admin('AdminConfigPage')
const AdminKycPage = admin('AdminKycPage')
const AdminGrowthPage = admin('AdminGrowthPage')
const AdminNotificationsPage = admin('AdminNotificationsPage')
const AdminOverview = admin('AdminOverview')
const AdminSupportPage = admin('AdminSupportPage')
const AdminReferrals = admin('AdminReferrals')
const AdminSystem = admin('AdminSystem')
const AdminUsers = admin('AdminUsers')
import { Empty } from './ui'

type Page = { label: string; render: (r: Route) => React.ReactNode }

const USER: Record<string, Page> = {
  '/': { label: 'Tableau de bord', render: (r) => <Dashboard route={r} /> },
  '/transactions': { label: 'Transactions', render: (r) => <Transactions route={r} /> },
  '/portefeuilles': { label: 'Portefeuilles', render: () => <Wallets /> },
  '/budgets': { label: 'Budgets', render: (r) => <Budgets route={r} /> },
  '/epargne': { label: 'Épargne', render: () => <Savings /> },
  '/tontine': { label: 'Tontine', render: () => <Tontine /> },
  '/dettes': { label: 'Dettes et créances', render: (r) => <Debts route={r} /> },
  '/rapports': { label: 'Rapports', render: (r) => <Reports route={r} /> },
  '/assistant': { label: 'Pocket AI', render: () => <Assistant /> },
  '/parrainage': { label: 'Parrainage', render: () => <Referral /> },
  '/notifications': { label: 'Notifications', render: () => <Notifications /> },
  '/parametres': { label: 'Paramètres', render: () => <Settings /> },
  '/aide': { label: 'Aide et contact', render: () => <Help /> },
}

const ADMIN: Record<string, Page> = {
  '/admin': { label: 'Vue d’ensemble', render: () => <AdminOverview /> },
  '/admin/croissance': { label: 'Croissance', render: (r) => <AdminGrowthPage route={r} /> },
  '/admin/utilisateurs': { label: 'Utilisateurs', render: (r) => <AdminUsers route={r} /> },
  '/admin/support': { label: 'Support', render: (r) => <AdminSupportPage route={r} /> },
  '/admin/notifications': { label: 'Notifications', render: () => <AdminNotificationsPage /> },
  '/admin/kyc': { label: 'Vérifications KYC', render: (r) => <AdminKycPage route={r} /> },
  '/admin/parrainage': { label: 'Parrainage', render: () => <AdminReferrals /> },
  '/admin/activite': { label: 'Activité', render: () => <AdminActivity /> },
  '/admin/ia': { label: 'Pocket AI', render: () => <AdminAI /> },
  '/admin/systeme': { label: 'État du système', render: () => <AdminSystem /> },
  '/admin/journal': { label: 'Journal d’audit', render: (r) => <AdminAudit route={r} /> },
  '/admin/categories': { label: 'Catégories', render: () => <AdminCategories /> },
  '/admin/configuration': { label: 'Configuration', render: () => <AdminConfigPage /> },
}

function Router() {
  const route = useRoute()
  const unread = useUnread()
  const { user } = useStore()
  const wantsAdmin = route.path === '/admin' || route.path.startsWith('/admin/')
  // Un utilisateur ordinaire n'entre jamais dans l'espace administrateur (le serveur refuse aussi : 403).
  const isAdmin = wantsAdmin && user.profile.isStaff
  const pages = isAdmin ? ADMIN : USER
  const page = wantsAdmin && !isAdmin ? undefined : pages[route.path]
  const nav: NavItem[] = Object.entries(pages).map(([path, p]) => ({ path, label: p.label, badge: path === '/notifications' ? unread : undefined, ai: path === '/assistant' || path === '/admin/ia', soon: path === '/tontine' }))

  useEffect(() => {
    document.title = `${page?.label ?? 'Page introuvable'}, PocketManager${isAdmin ? ' administration' : ''}`
    document.getElementById('contenu')?.focus({ preventScroll: true })
    scrollTo(0, 0)
    document.querySelector('.main')?.scrollTo(0, 0)
  }, [route.path, page, isAdmin])

  return (
    <Shell space={isAdmin ? 'admin' : 'user'} nav={nav} current={route.path}>
      {isAdmin && !user.mfa ? (
        <Empty title="Activez la double authentification" text="L’espace Admin donne accès aux pièces d’identité et aux comptes : il est réservé aux membres de l’équipe protégés par un code à chaque connexion." action={<a className="btn btn--primary" href="#/parametres">Activer dans Paramètres</a>} />
      ) : page ? <PageGuard path={route.path}><Suspense fallback={<p className="muted" role="status">Chargement…</p>}>{page.render(route)}</Suspense></PageGuard> : <Empty title="Page introuvable" text="Cette adresse ne mène à aucun écran." action={<a className="btn btn--primary" href="#/">Revenir au tableau de bord</a>} />}
    </Shell>
  )
}

export default function App() {
  return (
    <StoreProvider>
      <Router />
    </StoreProvider>
  )
}
