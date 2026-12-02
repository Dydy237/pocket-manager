// Espace administrateur : données de plateforme lues sur l'API /admin/ (réservée aux comptes de l'équipe, contrôlé par le serveur).
// Aucune donnée financière d'un utilisateur n'y apparaît.
import { useCallback, useEffect, useState } from 'react'
import { useStore } from '../store'
import { api, ApiError, id } from '../api'
import type { AdminConfig, AdminUser, AuditEntry } from '../types'
import { dateShort, fmt, time } from '../money'
import { setQuery, type Route } from '../router'
import { Empty, Field, FormError, PageHead } from '../ui'

const STATUS = { active: 'Actif', suspended: 'Suspendu', unverified: 'E-mail non vérifié' } as const
const daysAgo = (iso: string | null) => (iso ? Math.round((Date.now() - Date.parse(iso)) / 864e5) : null)

function useApi<T>(path: string) {
  const [data, setData] = useState<T | null>(null)
  const [error, setError] = useState<string | null>(null)
  const load = useCallback(async () => {
    try {
      setData(await api.get<T>(path))
      setError(null)
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Chargement impossible.')
    }
  }, [path])
  useEffect(() => {
    void load()
  }, [load])
  return { data, error, reload: load }
}

function Loading({ error, retry }: { error: string | null; retry: () => void }) {
  return error ? (
    <Empty title="Chargement impossible" text={error} action={<button type="button" className="btn btn--quiet" onClick={retry}>Réessayer</button>} />
  ) : (
    <div className="skeleton" role="status" aria-label="Chargement"><span /><span /><span /></div>
  )
}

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

function AuditTable({ rows }: { rows: AuditEntry[] }) {
  return (
    <table className="table table--stack">
      <thead><tr><th scope="col">Date</th><th scope="col">Qui</th><th scope="col">Action</th><th scope="col">Détail</th></tr></thead>
      <tbody>{rows.map((a) => <tr key={a.id}><td className="nowrap">{dateShort(a.at)}, {time(a.at)}</td><td>{a.actor}</td><th scope="row">{a.action}</th><td>{a.target}</td></tr>)}</tbody>
    </table>
  )
}

type Overview = { users: number; active7: number; unverified: number; suspended: number; failedLogins24h: number; signupsDaily: { day: string; count: number }[]; audit: AuditEntry[] }

export function AdminOverview() {
  const { data, error, reload } = useApi<Overview>('/admin/overview/')
  return (
    <>
      <PageHead title="Vue d’ensemble" lead="Statistiques globales d’utilisation. Aucune donnée financière personnelle n’est visible ici." />
      {!data ? <Loading error={error} retry={reload} /> : (
        <>
          <dl className="stats stats--4">
            <div><dt>Comptes</dt><dd className="num">{fmt(data.users)}</dd></div>
            <div><dt>Actifs sur 7 jours</dt><dd className="num">{fmt(data.active7)}</dd></div>
            <div><dt>E-mails non vérifiés</dt><dd className="num">{fmt(data.unverified)}</dd></div>
            <div><dt>Connexions échouées, 24 h</dt><dd className="num">{fmt(data.failedLogins24h)}</dd></div>
          </dl>
          <section className="panel"><DayBars label="Inscriptions par jour, 14 jours" rows={data.signupsDaily.map((d) => ({ day: d.day, value: d.count }))} /></section>
          <section className="panel">
            <div className="panel__row"><h2 className="panel__title">Derniers événements</h2><a href="#/admin/journal">Journal complet</a></div>
            {data.audit.length ? <AuditTable rows={data.audit} /> : <p className="muted">Aucun événement pour l’instant.</p>}
          </section>
        </>
      )}
    </>
  )
}

export function AdminUsers({ route }: { route: Route }) {
  const { say } = useStore()
  const q = route.query.get('q') ?? ''
  const st = route.query.get('statut') ?? ''
  const { data, error, reload } = useApi<AdminUser[]>(`/admin/users/?q=${encodeURIComponent(q)}&statut=${encodeURIComponent(st)}`)
  const [err, setErr] = useState<string | null>(null)
  const setStatus = async (u: AdminUser, active: boolean) => {
    try {
      await api.post(`/admin/users/${id(u.id)}/status/`, { active })
      say(active ? 'Compte réactivé.' : 'Compte suspendu : ses sessions sont coupées.')
      setErr(null)
      void reload()
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : 'L’action n’a pas abouti.')
    }
  }
  const resend = async (u: AdminUser) => {
    try {
      await api.post(`/admin/users/${id(u.id)}/resend-verification/`)
      say(`E-mail de vérification renvoyé à ${u.email}.`)
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : 'L’envoi n’a pas abouti.')
    }
  }
  return (
    <>
      <PageHead title="Utilisateurs" lead={data ? `${data.length} compte${data.length > 1 ? 's' : ''}` : undefined} />
      <form className="filters" role="search" onSubmit={(e) => e.preventDefault()}>
        <label className="filters__search"><span className="visually-hidden">Rechercher un e-mail</span><input className="input" type="search" placeholder="Rechercher un e-mail" value={q} onChange={(e) => setQuery('/admin/utilisateurs', { q: e.target.value, statut: st })} /></label>
        <label><span className="visually-hidden">Statut</span>
          <select className="input" value={st} onChange={(e) => setQuery('/admin/utilisateurs', { q, statut: e.target.value })}>
            <option value="">Tous les statuts</option><option value="active">Actifs</option><option value="unverified">Non vérifiés</option><option value="suspended">Suspendus</option>
          </select>
        </label>
      </form>
      <FormError msg={err} />
      {!data ? <Loading error={error} retry={reload} /> : data.length === 0 ? <Empty title="Aucun compte ne correspond" text="Changez la recherche ou le statut." /> : (
        <div className="table-wrap">
          <table className="table table--stack">
            <thead><tr><th scope="col">E-mail</th><th scope="col">Inscrit le</th><th scope="col">Dernière visite</th><th scope="col">Statut</th><th scope="col"><span className="visually-hidden">Actions</span></th></tr></thead>
            <tbody>
              {data.map((u) => {
                const d = daysAgo(u.lastSeen)
                return (
                  <tr key={u.id}>
                    <th scope="row">{u.email}{u.isStaff && <span className="tag tag--green">Équipe</span>}</th>
                    <td>{dateShort(u.createdAt)}</td>
                    <td>{d === null ? 'Jamais connecté' : d === 0 ? 'Aujourd’hui' : `Il y a ${d} j`}</td>
                    <td><span className={`tag${u.status === 'active' ? ' tag--green' : ' tag--grey'}`}>{STATUS[u.status]}</span></td>
                    <td className="actions">
                      {!u.isStaff && (u.status === 'suspended'
                        ? <button type="button" className="btn btn--ghost btn--sm" onClick={() => void setStatus(u, true)}>Réactiver</button>
                        : <button type="button" className="btn btn--ghost btn--sm" onClick={() => void setStatus(u, false)}>Suspendre</button>)}
                      {u.status === 'unverified' && <button type="button" className="btn btn--ghost btn--sm" onClick={() => void resend(u)}>Renvoyer la vérification</button>}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
    </>
  )
}

export function AdminActivity() {
  const ov = useApi<Overview>('/admin/overview/')
  const act = useApi<{ lastSeen: { label: string; count: number }[] }>('/admin/activity/')
  return (
    <>
      <PageHead title="Activité" lead="Fréquentation de la plateforme, sans contenu financier." />
      <div className="grid2">
        <section className="panel">{ov.data ? <DayBars label="Inscriptions par jour, 14 jours" rows={ov.data.signupsDaily.map((d) => ({ day: d.day, value: d.count }))} /> : <Loading error={ov.error} retry={ov.reload} />}</section>
        <section className="panel">
          <h2 className="panel__title">Dernière visite</h2>
          {act.data ? (
            <table className="table">
              <thead><tr><th scope="col">Période</th><th scope="col" className="r">Comptes</th></tr></thead>
              <tbody>{act.data.lastSeen.map((r) => <tr key={r.label}><th scope="row">{r.label}</th><td className="r num">{r.count}</td></tr>)}</tbody>
            </table>
          ) : <Loading error={act.error} retry={act.reload} />}
        </section>
      </div>
    </>
  )
}

type AIStats = { configured: boolean; model: string; daily: { day: string; count: number }[]; today: number; publicToday: number; top: { email: string; count: number }[] }

export function AdminAI() {
  const cfg = useApi<AdminConfig>('/admin/config/')
  const st = useApi<AIStats>('/admin/ai/')
  return (
    <>
      <PageHead title="Pocket AI" lead={cfg.data ? `Limite : ${cfg.data.aiDailyQuota} questions par utilisateur et par jour.` : undefined} actions={<a className="btn btn--quiet" href="#/admin/configuration">Modifier la limite</a>} />
      {!st.data ? <Loading error={st.error} retry={st.reload} /> : (
        <>
          <dl className="stats stats--4">
            <div><dt>Service</dt><dd>{st.data.configured ? 'Branché' : 'Clé manquante'}</dd></div>
            <div><dt>Modèle</dt><dd>{st.data.model}</dd></div>
            <div><dt>Questions des comptes aujourd’hui</dt><dd className="num">{fmt(st.data.today)}</dd></div>
            <div><dt>Questions du site public aujourd’hui</dt><dd className="num">{fmt(st.data.publicToday)}{cfg.data ? ` / ${fmt(cfg.data.publicAiDailyLimit)}` : ''}</dd></div>
          </dl>
          <section className="panel"><DayBars label="Questions par jour, 14 jours" rows={st.data.daily.map((d) => ({ day: d.day, value: d.count }))} /></section>
          <section className="panel">
            <h2 className="panel__title">Plus gros usage aujourd’hui</h2>
            <p className="muted">Le nombre de questions seulement, jamais leur contenu.</p>
            {st.data.top.length ? <ul className="mini">{st.data.top.map((u) => <li key={u.email}><span>{u.email}</span><span className="num">{u.count}{cfg.data ? ` / ${cfg.data.aiDailyQuota}` : ''}</span></li>)}</ul> : <p className="muted">Aucune question aujourd’hui.</p>}
          </section>
        </>
      )}
    </>
  )
}

type Check = { name: string; url: string; state: 'idle' | 'checking' | 'ok' | 'down'; detail?: string }

export function AdminSystem() {
  const [checks, setChecks] = useState<Check[]>([{ name: 'API Django et base de données', url: '/api/v1/health/', state: 'idle' }])
  const run = async () => {
    setChecks((c) => c.map((x) => ({ ...x, state: 'checking' })))
    const results = await Promise.all(
      checks.map(async (c) => {
        const t0 = performance.now()
        try {
          const r = await fetch(c.url, { cache: 'no-store' })
          const ms = Math.round(performance.now() - t0)
          const json = r.ok && (r.headers.get('content-type') ?? '').includes('json')
          return { ...c, state: json ? 'ok' : 'down', detail: json ? `Répond en ${ms} ms` : `Réponse inattendue (${r.status})` } as Check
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
        <h2 className="panel__title">Sauvegardes, Redis et IA</h2>
        <p className="muted">Leurs vérifications s’ajouteront ici quand ces services seront déployés.</p>
      </section>
    </>
  )
}

export function AdminAudit({ route }: { route: Route }) {
  const q = route.query.get('q') ?? ''
  const { data, error, reload } = useApi<AuditEntry[]>(`/admin/audit/?q=${encodeURIComponent(q)}`)
  return (
    <>
      <PageHead title="Journal d’audit" lead="Les opérations sensibles, dans l’ordre. Le journal ne peut pas être modifié." />
      <form className="filters" role="search" onSubmit={(e) => e.preventDefault()}>
        <label className="filters__search"><span className="visually-hidden">Filtrer le journal</span><input className="input" type="search" placeholder="Filtrer par e-mail ou détail" value={q} onChange={(e) => setQuery('/admin/journal', { q: e.target.value })} /></label>
      </form>
      {!data ? <Loading error={error} retry={reload} /> : data.length ? <section className="panel"><AuditTable rows={data} /></section> : <Empty title="Aucun événement ne correspond" text="Changez le filtre." />}
    </>
  )
}

export function AdminCategories() {
  const { say } = useStore()
  const { data, error, reload } = useApi<{ id: string; name: string; kind: 'income' | 'expense'; locked: boolean }[]>('/admin/categories/')
  const [name, setName] = useState('')
  const [kind, setKind] = useState<'income' | 'expense'>('expense')
  const [err, setErr] = useState<string | null>(null)
  const exec = async (call: () => Promise<unknown>, done: string) => {
    try {
      await call()
      setErr(null)
      say(done)
      void reload()
      return true
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : 'L’action n’a pas abouti.')
      return false
    }
  }
  return (
    <>
      <PageHead title="Catégories par défaut" lead="Proposées à chaque utilisateur. Une catégorie utilisée par des opérations ne peut pas être supprimée." />
      <section className="panel">
        <form className="inline-form" noValidate onSubmit={async (e) => { e.preventDefault(); if (await exec(() => api.post('/admin/categories/', { name, kind }), 'Catégorie ajoutée.')) setName('') }}>
          <label className="visually-hidden" htmlFor="sc-name">Nom</label>
          <input id="sc-name" className="input" value={name} maxLength={60} placeholder="Nouvelle catégorie" onChange={(e) => setName(e.target.value)} />
          <label className="visually-hidden" htmlFor="sc-kind">Type</label>
          <select id="sc-kind" className="input" value={kind} onChange={(e) => setKind(e.target.value as 'income' | 'expense')}><option value="expense">Dépense</option><option value="income">Revenu</option></select>
          <button className="btn btn--primary" type="submit">Ajouter</button>
        </form>
        <FormError msg={err} />
      </section>
      {!data ? <Loading error={error} retry={reload} /> : (
        <div className="grid2">
          {(['expense', 'income'] as const).map((k) => (
            <section key={k} className="panel">
              <h2 className="panel__title">{k === 'expense' ? 'Dépenses' : 'Revenus'}</h2>
              <ul className="mini">
                {data.filter((c) => c.kind === k).map((c) => (
                  <li key={c.id}>
                    <span>{c.name}</span>
                    {c.locked ? <span className="muted">Réservée aux dettes</span> : <button type="button" className="btn btn--ghost btn--sm" onClick={() => void exec(() => api.del(`/admin/categories/${id(c.id)}/`), 'Catégorie supprimée.')}>Supprimer</button>}
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      )}
    </>
  )
}

export function AdminConfigPage() {
  const { data, error, reload } = useApi<AdminConfig>('/admin/config/')
  return (
    <>
      <PageHead title="Configuration" />
      {!data ? <Loading error={error} retry={reload} /> : <ConfigForm initial={data} />}
    </>
  )
}

function ConfigForm({ initial }: { initial: AdminConfig }) {
  const { say } = useStore()
  const [c, setC] = useState<AdminConfig>(initial)
  const [err, setErr] = useState<string | null>(null)
  const num = (v: string) => Math.round(Number(v) || 0)
  const save = async (e: React.FormEvent) => {
    e.preventDefault()
    try {
      setC(await api.put<AdminConfig>('/admin/config/', c))
      setErr(null)
      say('Configuration enregistrée.')
    } catch (er) {
      setErr(er instanceof ApiError ? er.message : 'L’enregistrement n’a pas abouti.')
    }
  }
  return (
    <form className="settings" noValidate onSubmit={save}>
      <section className="panel">
        <h2 className="panel__title">Alertes de budget</h2>
        <div className="form__row form__row--3">
          {[0, 1, 2].map((i) => (
            <Field key={i} label={`Seuil ${i + 1} (%)`}>{(fid) => <input className="input input--num" id={fid} inputMode="numeric" value={c.thresholds[i]} onChange={(e) => { const t = [...c.thresholds] as [number, number, number]; t[i] = num(e.target.value); setC({ ...c, thresholds: t }) }} />}</Field>
          ))}
        </div>
      </section>
      <section className="panel">
        <h2 className="panel__title">Pocket AI</h2>
        <div className="form__row">
          <Field label="Questions par utilisateur et par jour" help="Garde le coût de l’IA sous contrôle, sans rendre l’application payante.">{(fid, d) => <input className="input input--num" id={fid} aria-describedby={d} inputMode="numeric" value={c.aiDailyQuota} onChange={(e) => setC({ ...c, aiDailyQuota: num(e.target.value) })} />}</Field>
          <Field label="Site public : questions par jour, tous visiteurs" help="Pocket AI sans compte, sur le site. 5 questions par heure et par visiteur en plus.">{(fid, d) => <input className="input input--num" id={fid} aria-describedby={d} inputMode="numeric" value={c.publicAiDailyLimit} onChange={(e) => setC({ ...c, publicAiDailyLimit: num(e.target.value) })} />}</Field>
          <Field label="Fournisseur" help="Nom affiché ; le modèle se règle dans le fichier .env du serveur.">{(fid, d) => <input className="input" id={fid} aria-describedby={d} maxLength={80} value={c.aiProvider} onChange={(e) => setC({ ...c, aiProvider: e.target.value })} />}</Field>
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
  )
}
