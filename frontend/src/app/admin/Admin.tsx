// Espace administrateur technique. Règle : aucune donnée financière personnelle n'y apparaît
// (ni transactions, ni soldes, ni budgets d'un utilisateur). Le support fonctionne sans elles.
import { useState } from 'react'
import { useStore } from '../store'
import { addCategory, deleteCategory, isLocked } from '../engine'
import type { AdminConfig, AdminState, AdminUser } from '../types'
import { dateShort, fmt, time, uid } from '../money'
import { setQuery, type Route } from '../router'
import { Demo, Empty, Field, FormError, PageHead } from '../ui'

const ME = 'admin@exemple.com'
const log = (s: AdminState, action: string, target: string): AdminState => ({ ...s, audit: [{ id: uid(), at: new Date().toISOString(), actor: ME, action, target }, ...s.audit] })
const STATUS = { active: 'Actif', suspended: 'Suspendu', unverified: 'E-mail non vérifié' } as const
const daysAgo = (iso: string) => Math.round((Date.now() - Date.parse(iso)) / 864e5)

function DayBars({ rows, label }: { rows: { day: string; value: number }[]; label: string }) {
  const max = Math.max(1, ...rows.map((r) => r.value))
  return (
    <figure className="chart">
      <figcaption>{label}</figcaption>
      <ol className="daybars" aria-label={label}>
        {rows.map((r) => (
          <li key={r.day} title={`${dateShort(r.day)} : ${r.value}`}>
            <span className="daybars__bar" style={{ transform: `scaleY(${r.value / max})` }} />
            <span className="daybars__val num">{r.value}</span>
            <span className="daybars__day">{new Date(r.day).getDate()}</span>
          </li>
        ))}
      </ol>
    </figure>
  )
}

export function AdminOverview() {
  const { admin } = useStore()
  const u = admin.users
  const active7 = u.filter((x) => x.status === 'active' && daysAgo(x.lastSeen) <= 7).length
  const signups = admin.signupsDaily.reduce((a, d) => a + d.count, 0)
  const ai = admin.aiDaily[admin.aiDaily.length - 1]
  const aiErr = admin.aiDaily.reduce((a, d) => a + d.errors, 0) / Math.max(1, admin.aiDaily.reduce((a, d) => a + d.requests, 0))
  return (
    <>
      <PageHead title="Vue d’ensemble" lead="Statistiques globales d’utilisation. Aucune donnée financière personnelle n’est visible ici." />
      <Demo />
      <dl className="stats stats--4">
        <div><dt>Comptes</dt><dd className="num">{fmt(u.length)}</dd></div>
        <div><dt>Actifs sur 7 jours</dt><dd className="num">{fmt(active7)}</dd></div>
        <div><dt>Inscriptions, 14 jours</dt><dd className="num">{fmt(signups)}</dd></div>
        <div><dt>Questions Pocket AI aujourd’hui</dt><dd className="num">{fmt(ai?.requests ?? 0)}</dd><dd className="muted">{(aiErr * 100).toFixed(1)} % d’erreurs sur 14 jours</dd></div>
      </dl>
      <div className="grid2">
        <section className="panel"><DayBars label="Inscriptions par jour" rows={admin.signupsDaily.map((d) => ({ day: d.day, value: d.count }))} /></section>
        <section className="panel"><DayBars label="Questions Pocket AI par jour" rows={admin.aiDaily.map((d) => ({ day: d.day, value: d.requests }))} /></section>
      </div>
      <section className="panel">
        <div className="panel__row"><h2 className="panel__title">Derniers événements</h2><a href="#/admin/journal">Journal complet</a></div>
        <AuditTable rows={admin.audit.slice(0, 5)} />
      </section>
    </>
  )
}

export function AdminUsers({ route }: { route: Route }) {
  const { admin, runAdmin, say } = useStore()
  const q = route.query.get('q') ?? ''
  const st = route.query.get('statut') ?? ''
  const rows = admin.users.filter((u) => (!q || u.email.includes(q.toLowerCase())) && (!st || u.status === st))
  const setStatus = (u: AdminUser, status: AdminUser['status']) =>
    runAdmin((s) => log({ ...s, users: s.users.map((x) => (x.id === u.id ? { ...x, status } : x)) }, status === 'suspended' ? 'Compte suspendu' : 'Compte réactivé', u.email), status === 'suspended' ? 'Compte suspendu.' : 'Compte réactivé.')
  return (
    <>
      <PageHead title="Utilisateurs" lead={`${rows.length} comptes`} />
      <Demo />
      <form className="filters" role="search" onSubmit={(e) => e.preventDefault()}>
        <label className="filters__search"><span className="visually-hidden">Rechercher un e-mail</span><input className="input" type="search" placeholder="Rechercher un e-mail" value={q} onChange={(e) => setQuery('/admin/utilisateurs', { q: e.target.value, statut: st })} /></label>
        <label><span className="visually-hidden">Statut</span>
          <select className="input" value={st} onChange={(e) => setQuery('/admin/utilisateurs', { q, statut: e.target.value })}>
            <option value="">Tous les statuts</option><option value="active">Actifs</option><option value="unverified">Non vérifiés</option><option value="suspended">Suspendus</option>
          </select>
        </label>
      </form>
      {rows.length === 0 ? <Empty title="Aucun compte ne correspond" text="Changez la recherche ou le statut." /> : (
        <div className="table-wrap">
          <table className="table table--stack">
            <thead><tr><th scope="col">E-mail</th><th scope="col">Inscrit le</th><th scope="col">Dernière visite</th><th scope="col">Statut</th><th scope="col" className="r">Pocket AI aujourd’hui</th><th scope="col"><span className="visually-hidden">Actions</span></th></tr></thead>
            <tbody>
              {rows.map((u) => (
                <tr key={u.id}>
                  <th scope="row">{u.email}</th>
                  <td>{dateShort(u.createdAt)}</td>
                  <td>{daysAgo(u.lastSeen) === 0 ? 'Aujourd’hui' : `Il y a ${daysAgo(u.lastSeen)} j`}</td>
                  <td><span className={`tag${u.status === 'active' ? ' tag--green' : ' tag--grey'}`}>{STATUS[u.status]}</span></td>
                  <td className="r num">{u.aiToday} / {admin.config.aiDailyQuota}</td>
                  <td className="actions">
                    {u.status === 'suspended' ? <button type="button" className="btn btn--ghost btn--sm" onClick={() => setStatus(u, 'active')}>Réactiver</button> : <button type="button" className="btn btn--ghost btn--sm" onClick={() => setStatus(u, 'suspended')}>Suspendre</button>}
                    {u.status === 'unverified' && <button type="button" className="btn btn--ghost btn--sm" onClick={() => say('Rien n’a été envoyé : l’envoi d’e-mails n’est pas encore relié au serveur.')}>Renvoyer la vérification</button>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  )
}

export function AdminActivity() {
  const { admin } = useStore()
  const buckets = [['Aujourd’hui', 0, 0], ['1 à 7 jours', 1, 7], ['8 à 30 jours', 8, 30], ['Plus de 30 jours', 31, 9999]] as const
  return (
    <>
      <PageHead title="Activité" lead="Fréquentation de la plateforme, sans contenu financier." />
      <Demo />
      <div className="grid2">
        <section className="panel"><DayBars label="Inscriptions par jour, 14 jours" rows={admin.signupsDaily.map((d) => ({ day: d.day, value: d.count }))} /></section>
        <section className="panel">
          <h2 className="panel__title">Dernière visite</h2>
          <table className="table">
            <thead><tr><th scope="col">Période</th><th scope="col" className="r">Comptes</th></tr></thead>
            <tbody>{buckets.map(([l, a, b]) => <tr key={l}><th scope="row">{l}</th><td className="r num">{admin.users.filter((u) => daysAgo(u.lastSeen) >= a && daysAgo(u.lastSeen) <= b).length}</td></tr>)}</tbody>
          </table>
        </section>
      </div>
    </>
  )
}

export function AdminAI() {
  const { admin } = useStore()
  const top = [...admin.users].sort((a, b) => b.aiToday - a.aiToday).slice(0, 5)
  return (
    <>
      <PageHead title="Pocket AI" lead={`Fournisseur : ${admin.config.aiProvider}. Limite : ${admin.config.aiDailyQuota} questions par utilisateur et par jour.`} actions={<a className="btn btn--quiet" href="#/admin/configuration">Modifier la limite</a>} />
      <Demo />
      <section className="panel"><DayBars label="Questions par jour" rows={admin.aiDaily.map((d) => ({ day: d.day, value: d.requests }))} /></section>
      <div className="grid2">
        <section className="panel">
          <h2 className="panel__title">Requêtes et erreurs</h2>
          <table className="table">
            <thead><tr><th scope="col">Jour</th><th scope="col" className="r">Questions</th><th scope="col" className="r">Erreurs</th></tr></thead>
            <tbody>{[...admin.aiDaily].reverse().slice(0, 7).map((d) => <tr key={d.day}><th scope="row">{dateShort(d.day)}</th><td className="r num">{d.requests}</td><td className="r num">{d.errors}</td></tr>)}</tbody>
          </table>
        </section>
        <section className="panel">
          <h2 className="panel__title">Plus gros usage aujourd’hui</h2>
          <p className="muted">Le nombre de questions seulement, jamais leur contenu.</p>
          <ul className="mini">{top.map((u) => <li key={u.id}><span>{u.email}</span><span className="num">{u.aiToday} / {admin.config.aiDailyQuota}</span></li>)}</ul>
        </section>
      </div>
    </>
  )
}

type Check = { name: string; url: string; state: 'idle' | 'checking' | 'ok' | 'down'; detail?: string }

export function AdminSystem() {
  const [checks, setChecks] = useState<Check[]>([
    { name: 'API Django', url: '/api/v1/health/', state: 'idle' },
    { name: 'Base PostgreSQL', url: '/api/v1/health/db/', state: 'idle' },
    { name: 'Redis', url: '/api/v1/health/cache/', state: 'idle' },
    { name: 'Fournisseur IA', url: '/api/v1/health/ai/', state: 'idle' },
  ])
  const run = async () => {
    setChecks((c) => c.map((x) => ({ ...x, state: 'checking' })))
    const results = await Promise.all(
      checks.map(async (c) => {
        const t0 = performance.now()
        try {
          const r = await fetch(c.url, { cache: 'no-store' })
          const ms = Math.round(performance.now() - t0)
          const json = r.ok && (r.headers.get('content-type') ?? '').includes('json')
          return { ...c, state: json ? 'ok' : 'down', detail: json ? `Répond en ${ms} ms` : 'Pas de réponse du service (backend non relié)' } as Check
        } catch {
          return { ...c, state: 'down', detail: 'Injoignable' } as Check
        }
      }),
    )
    setChecks(results)
  }
  return (
    <>
      <PageHead title="État du système" lead="Chaque vérification interroge réellement le service." actions={<button type="button" className="btn btn--primary" onClick={() => void run()}>Lancer les vérifications</button>} />
      <ul className="checks">
        {checks.map((c) => (
          <li key={c.name} className={`check-row is-${c.state}`}>
            <span className="check-row__name">{c.name}</span>
            <code>{c.url}</code>
            <span className="check-row__state">{c.state === 'idle' ? 'Pas encore vérifié' : c.state === 'checking' ? 'Vérification…' : c.state === 'ok' ? 'En service' : 'Hors service'}</span>
            <span className="muted">{c.detail ?? ''}</span>
          </li>
        ))}
      </ul>
      <section className="panel">
        <h2 className="panel__title">Sauvegardes et erreurs</h2>
        <p className="muted">Les sauvegardes chiffrées et le suivi des erreurs (Sentry) apparaîtront ici une fois le serveur déployé.</p>
      </section>
    </>
  )
}

function AuditTable({ rows }: { rows: AdminState['audit'] }) {
  return (
    <table className="table">
      <thead><tr><th scope="col">Date</th><th scope="col">Qui</th><th scope="col">Action</th><th scope="col">Cible</th></tr></thead>
      <tbody>{rows.map((a) => <tr key={a.id}><td className="nowrap">{dateShort(a.at)}, {time(a.at)}</td><td>{a.actor}</td><th scope="row">{a.action}</th><td>{a.target}</td></tr>)}</tbody>
    </table>
  )
}

export function AdminAudit({ route }: { route: Route }) {
  const { admin } = useStore()
  const q = (route.query.get('q') ?? '').toLowerCase()
  const rows = admin.audit.filter((a) => !q || `${a.actor} ${a.action} ${a.target}`.toLowerCase().includes(q))
  return (
    <>
      <PageHead title="Journal d’audit" lead="Les opérations sensibles, dans l’ordre. Le journal ne peut pas être modifié depuis l’interface." />
      <form className="filters" role="search" onSubmit={(e) => e.preventDefault()}>
        <label className="filters__search"><span className="visually-hidden">Filtrer le journal</span><input className="input" type="search" placeholder="Filtrer par action, personne ou cible" value={route.query.get('q') ?? ''} onChange={(e) => setQuery('/admin/journal', { q: e.target.value })} /></label>
      </form>
      {rows.length ? <section className="panel"><AuditTable rows={rows} /></section> : <Empty title="Aucun événement ne correspond" text="Changez le filtre." />}
    </>
  )
}

export function AdminCategories() {
  const { user, run, runAdmin } = useStore()
  const [name, setName] = useState('')
  const [kind, setKind] = useState<'income' | 'expense'>('expense')
  const [err, setErr] = useState<string | null>(null)
  const sys = user.categories.filter((c) => c.system)
  const remove = (id: string, n: string) => {
    const m = run((s) => deleteCategory(s, id), 'Catégorie supprimée.')
    setErr(m)
    if (!m) runAdmin((s) => log(s, 'Catégorie système supprimée', n))
  }
  return (
    <>
      <PageHead title="Catégories par défaut" lead="Proposées à chaque nouvel utilisateur. Une catégorie utilisée par des opérations ne peut pas être supprimée." />
      <section className="panel">
        <form className="inline-form" noValidate onSubmit={(e) => { e.preventDefault(); const m = run((s) => addCategory(s, { name, kind }, true), 'Catégorie ajoutée.'); setErr(m); if (!m) { runAdmin((s) => log(s, 'Catégorie système ajoutée', name.trim())); setName('') } }}>
          <label className="visually-hidden" htmlFor="sc-name">Nom</label>
          <input id="sc-name" className="input" value={name} maxLength={40} placeholder="Nouvelle catégorie" onChange={(e) => setName(e.target.value)} />
          <label className="visually-hidden" htmlFor="sc-kind">Type</label>
          <select id="sc-kind" className="input" value={kind} onChange={(e) => setKind(e.target.value as 'income' | 'expense')}><option value="expense">Dépense</option><option value="income">Revenu</option></select>
          <button className="btn btn--primary" type="submit">Ajouter</button>
        </form>
        <FormError msg={err} />
      </section>
      <div className="grid2">
        {(['expense', 'income'] as const).map((k) => (
          <section key={k} className="panel">
            <h2 className="panel__title">{k === 'expense' ? 'Dépenses' : 'Revenus'}</h2>
            <ul className="mini">
              {sys.filter((c) => c.kind === k).map((c) => (
                <li key={c.id}>
                  <span>{c.name}</span>
                  {isLocked(c.id) ? <span className="muted">Réservée aux dettes</span> : <button type="button" className="btn btn--ghost btn--sm" onClick={() => remove(c.id, c.name)}>Supprimer</button>}
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </>
  )
}

export function AdminConfigPage() {
  const { admin, runAdmin } = useStore()
  const [c, setC] = useState<AdminConfig>(admin.config)
  const [err, setErr] = useState<string | null>(null)
  const save = (e: React.FormEvent) => {
    e.preventDefault()
    const [a, b, d] = c.thresholds
    if (!(a > 0 && a < b && b < d && d <= 100)) return setErr('Les seuils doivent être croissants, entre 1 et 100 (par exemple 75, 90, 100).')
    if (!Number.isInteger(c.aiDailyQuota) || c.aiDailyQuota < 0 || c.aiDailyQuota > 500) return setErr('La limite Pocket AI doit être un nombre entier entre 0 et 500.')
    setErr(null)
    runAdmin((s) => log({ ...s, config: c }, 'Configuration modifiée', `Seuils ${a}/${b}/${d}, Pocket AI ${c.aiDailyQuota} par jour`), 'Configuration enregistrée.')
  }
  const num = (v: string) => Math.round(Number(v) || 0)
  return (
    <>
      <PageHead title="Configuration" />
      <form className="settings" noValidate onSubmit={save}>
        <section className="panel">
          <h2 className="panel__title">Alertes de budget</h2>
          <div className="form__row form__row--3">
            {[0, 1, 2].map((i) => (
              <Field key={i} label={`Seuil ${i + 1} (%)`}>{(id) => <input className="input input--num" id={id} inputMode="numeric" value={c.thresholds[i]} onChange={(e) => { const t = [...c.thresholds] as [number, number, number]; t[i] = num(e.target.value); setC({ ...c, thresholds: t }) }} />}</Field>
            ))}
          </div>
        </section>
        <section className="panel">
          <h2 className="panel__title">Pocket AI</h2>
          <div className="form__row">
            <Field label="Questions par utilisateur et par jour" help="Garde le coût de l’IA sous contrôle, sans rendre l’application payante.">{(id, d) => <input className="input input--num" id={id} aria-describedby={d} inputMode="numeric" value={c.aiDailyQuota} onChange={(e) => setC({ ...c, aiDailyQuota: num(e.target.value) })} />}</Field>
            <Field label="Fournisseur" help="Le modèle open source sera branché côté serveur.">{(id, d) => <input className="input" id={id} aria-describedby={d} value={c.aiProvider} onChange={(e) => setC({ ...c, aiProvider: e.target.value })} />}</Field>
          </div>
        </section>
        <section className="panel">
          <h2 className="panel__title">Plateforme</h2>
          <label className="check"><input type="checkbox" checked={c.registrationOpen} onChange={(e) => setC({ ...c, registrationOpen: e.target.checked })} /> Inscriptions ouvertes</label>
          <label className="check"><input type="checkbox" checked={c.maintenance} onChange={(e) => setC({ ...c, maintenance: e.target.checked })} /> Mode maintenance (les utilisateurs voient un message d’attente)</label>
        </section>
        <FormError msg={err} />
        <div className="form__actions"><button className="btn btn--primary" type="submit">Enregistrer la configuration</button></div>
      </form>
    </>
  )
}
