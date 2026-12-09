// Espace administrateur : données de plateforme lues sur l'API /admin/ (réservée aux comptes de l'équipe, contrôlé par le serveur).
// Aucune donnée financière d'un utilisateur n'y apparaît.
import { useCallback, useEffect, useState } from 'react'
import { useStore } from '../store'
import { api, ApiError, id } from '../api'
import type { AdminConfig, AdminKyc, AdminUser, AuditEntry, SupportTicket } from '../types'
import { dateShort, fmt, time, toLocalInput } from '../money'
import { setQuery, type Route } from '../router'
import { Dialog, Empty, Field, FormError, PageHead, PhoneIcon } from '../ui'
import { useAdminAlerts } from '../Bell'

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
  const [writing, setWriting] = useState<AdminUser | null>(null)
  const reset = async (u: AdminUser) => {
    if (!confirm(`Envoyer à ${u.email} un lien pour choisir un nouveau mot de passe ? Toutes ses sessions seront fermées.`)) return
    try {
      const r = await api.post<{ detail: string }>(`/admin/users/${id(u.id)}/password-reset/`)
      say(r.detail)
      setErr(null)
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : 'L’envoi n’a pas abouti.')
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
        <label className="filters__search"><span className="visually-hidden">Rechercher un e-mail</span><input className="input" type="search" placeholder="Rechercher un nom ou un e-mail" value={q} onChange={(e) => setQuery('/admin/utilisateurs', { q: e.target.value, statut: st })} /></label>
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
            <thead><tr><th scope="col">Compte</th><th scope="col">Inscrit le</th><th scope="col">Dernière visite</th><th scope="col">Statut</th><th scope="col">KYC</th><th scope="col"><span className="visually-hidden">Actions</span></th></tr></thead>
            <tbody>
              {data.map((u) => {
                const d = daysAgo(u.lastSeen)
                return (
                  <tr key={u.id}>
                    <th scope="row">{u.name}{u.isStaff && <span className="tag tag--green">Équipe</span>}<br /><span className="muted">{u.email}</span></th>
                    <td>{dateShort(u.createdAt)}</td>
                    <td>{d === null ? 'Jamais connecté' : d === 0 ? 'Aujourd’hui' : `Il y a ${d} j`}</td>
                    <td><span className={`tag${u.status === 'active' ? ' tag--green' : ' tag--grey'}`}>{STATUS[u.status]}</span></td>
                    <td>{u.kyc === 'none' ? <span className="muted">Aucun</span> : <a href={`#/admin/kyc?statut=${u.kyc}`}>{KYC_STATUS[u.kyc]}</a>}</td>
                    <td className="actions">
                      <button type="button" className="btn btn--ghost btn--sm" onClick={() => setWriting(u)}>Écrire</button>
                      {!u.isStaff && u.status !== 'suspended' && <button type="button" className="btn btn--ghost btn--sm" onClick={() => void reset(u)}>Réinitialiser le mot de passe</button>}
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
      <MessageDialog user={writing} onClose={() => setWriting(null)} />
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
        <h2 className="panel__title">Parrainage</h2>
        <div className="form__row">
          <Field label="Bonus par filleul confirmé (FCFA)" help="S’applique aux prochains filleuls ; les bonus déjà gagnés ne changent pas.">{(fid, d) => <input className="input input--num" id={fid} aria-describedby={d} inputMode="numeric" value={c.referralBonus} onChange={(e) => setC({ ...c, referralBonus: num(e.target.value) })} />}</Field>
        </div>
      </section>
      <section className="panel">
        <h2 className="panel__title">Plateforme</h2>
        <label className="check"><input type="checkbox" checked={c.registrationOpen} onChange={(e) => setC({ ...c, registrationOpen: e.target.checked })} /> Inscriptions ouvertes (fermées automatiquement à l’entrée en maintenance : à rouvrir ici, quand vous êtes prêt)</label>
        <label className="check"><input type="checkbox" checked={c.maintenance} onChange={(e) => setC({ ...c, maintenance: e.target.checked })} /> Mode maintenance (connexion, inscription et opérations bloquées, sauf pour l’équipe)</label>
        <Field label="Message affiché pendant la maintenance" help="Par exemple : De nouvelles fonctions arrivent. Tout sera prêt d’ici 18 h.">{(fid, d) => <input className="input" id={fid} aria-describedby={d} maxLength={200} value={c.maintenanceMessage ?? ''} onChange={(e) => setC({ ...c, maintenanceMessage: e.target.value })} />}</Field>
        {c.maintenance && (
          <div className="form__row">
            <Field label="Fin automatique de la maintenance" help="À cette heure, le site rouvre tout seul, même si personne n’est connecté. Laissez vide pour la lever à la main.">{(fid, d) => <input className="input" id={fid} aria-describedby={d} type="datetime-local" value={c.maintenanceUntil ? toLocalInput(c.maintenanceUntil) : ''} onChange={(e) => setC({ ...c, maintenanceUntil: e.target.value ? new Date(e.target.value).toISOString() : null })} />}</Field>
            <label className="check"><input type="checkbox" checked={c.reopenRegistration} onChange={(e) => setC({ ...c, reopenRegistration: e.target.checked })} /> Rouvrir aussi les inscriptions à cette heure</label>
          </div>
        )}
        {c.maintenance && c.maintenanceUntil && <p className="note muted">Réouverture prévue le {dateShort(c.maintenanceUntil)} à {time(c.maintenanceUntil)}{c.reopenRegistration ? ', inscriptions comprises' : ', inscriptions toujours fermées'}.</p>}
      </section>
      <FormError msg={err} />
      <div className="form__actions"><button className="btn btn--primary" type="submit">Enregistrer la configuration</button></div>
    </form>
  )
}

// ---------------------------------------------------------------- Écrire à un utilisateur

export function MessageDialog({ user, onClose }: { user: AdminUser | null; onClose: () => void }) {
  const { say } = useStore()
  const [subject, setSubject] = useState('')
  const [body, setBody] = useState('')
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    setSubject('')
    setBody('')
    setErr(null)
  }, [user])
  const send = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!user) return
    setBusy(true)
    try {
      const r = await api.post<{ detail: string }>(`/admin/users/${id(user.id)}/message/`, { subject, body })
      say(r.detail)
      onClose()
    } catch (er) {
      setErr(er instanceof ApiError ? er.message : 'L’envoi n’a pas abouti.')
    } finally {
      setBusy(false)
    }
  }
  return (
    <Dialog open={!!user} onClose={onClose} title={`Écrire à ${user?.name || user?.email || ''}`}>
      <form className="form" noValidate onSubmit={send}>
        <p className="muted">Envoyé par e-mail à {user?.email}. Sa réponse arrivera dans la boîte du support.</p>
        <Field label="Objet">{(fid) => <input className="input" id={fid} maxLength={120} value={subject} onChange={(e) => setSubject(e.target.value)} />}</Field>
        <Field label="Message">{(fid) => <textarea className="input" id={fid} rows={7} maxLength={3000} value={body} onChange={(e) => setBody(e.target.value)} />}</Field>
        <FormError msg={err} />
        <div className="form__actions"><button className="btn btn--primary" type="submit" disabled={busy} aria-busy={busy}>Envoyer</button></div>
      </form>
    </Dialog>
  )
}

// ---------------------------------------------------------------- KYC

const KYC_STATUS = { pending: 'À examiner', approved: 'Validé', rejected: 'Refusé' } as const
const KYC_DOCS = [['id_front', 'CNI recto'], ['id_back', 'CNI verso'], ['selfie', 'Photo du titulaire']] as const

export function AdminKycPage({ route }: { route: Route }) {
  const st = route.query.get('statut') ?? 'pending'
  const { data, error, reload } = useApi<{ items: AdminKyc[]; counts: Record<AdminKyc['status'], number> }>(`/admin/kyc/?statut=${encodeURIComponent(st)}`)
  const [open, setOpen] = useState<AdminKyc | null>(null)
  return (
    <>
      <PageHead title="Vérifications KYC" lead="Pièces d’identité exigées pour la tontine. Chaque consultation de document est inscrite au journal." />
      <form className="filters" onSubmit={(e) => e.preventDefault()}>
        <label><span className="visually-hidden">Statut</span>
          <select className="input" value={st} onChange={(e) => setQuery('/admin/kyc', { statut: e.target.value })}>
            {(['pending', 'approved', 'rejected'] as const).map((s) => <option key={s} value={s}>{KYC_STATUS[s]}{data ? ` (${data.counts[s]})` : ''}</option>)}
          </select>
        </label>
      </form>
      {!data ? <Loading error={error} retry={reload} /> : data.items.length === 0 ? <Empty title="Aucun dossier" text={st === 'pending' ? 'Tous les dossiers ont été traités.' : 'Rien dans cette liste.'} /> : (
        <div className="table-wrap">
          <table className="table table--stack">
            <thead><tr><th scope="col">Personne</th><th scope="col">Ville</th><th scope="col">Téléphone</th><th scope="col">Envoyé le</th><th scope="col">Statut</th><th scope="col"><span className="visually-hidden">Actions</span></th></tr></thead>
            <tbody>
              {data.items.map((k) => (
                <tr key={k.id}>
                  <th scope="row">{k.name}<br /><span className="muted">{k.email}</span></th>
                  <td>{k.city}</td>
                  <td>{k.phone}{k.phone2 && <><br /><span className="muted">{k.phone2}</span></>}</td>
                  <td>{dateShort(k.submittedAt)}</td>
                  <td><span className={`tag${k.status === 'approved' ? ' tag--green' : ' tag--grey'}`}>{KYC_STATUS[k.status]}</span>{k.reason && <><br /><span className="muted">{k.reason}</span></>}</td>
                  <td className="actions"><button type="button" className="btn btn--ghost btn--sm" onClick={() => setOpen(k)}>{k.status === 'pending' ? 'Examiner' : 'Voir'}</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <KycReview k={open} onClose={() => setOpen(null)} onDone={() => { setOpen(null); void reload() }} />
    </>
  )
}

function KycReview({ k, onClose, onDone }: { k: AdminKyc | null; onClose: () => void; onDone: () => void }) {
  const { say } = useStore()
  const [urls, setUrls] = useState<Record<string, string>>({})
  const [reason, setReason] = useState('')
  const [err, setErr] = useState<string | null>(null)
  useEffect(() => {
    if (!k) return
    let alive = true
    const made: string[] = []
    setUrls({})
    setReason('')
    setErr(null)
    for (const [kind] of KYC_DOCS) {
      api.blob(`/admin/kyc/${id(k.id)}/doc/${kind}/`).then((b) => {
        const u = URL.createObjectURL(b)
        made.push(u)
        if (alive) setUrls((x) => ({ ...x, [kind]: u }))
      }).catch(() => alive && setErr('Un document n’a pas pu être chargé.'))
    }
    return () => {
      alive = false
      made.forEach((u) => URL.revokeObjectURL(u))
    }
  }, [k])
  const decide = async (approve: boolean) => {
    if (!k) return
    try {
      await api.post(`/admin/kyc/${id(k.id)}/decision/`, { approve, reason })
      say(approve ? 'Identité validée : la personne est prévenue par e-mail.' : 'Dossier refusé : la personne reçoit la raison par e-mail.')
      onDone()
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : 'L’action n’a pas abouti.')
    }
  }
  return (
    <Dialog open={!!k} onClose={onClose} title={k ? `Dossier de ${k.name}` : ''} wide>
      {k && (
        <div className="kyc-review">
          <p className="muted">{k.email} · {k.city} · {k.phone}{k.phone2 ? ` · ${k.phone2}` : ''} · envoyé le {dateShort(k.submittedAt)}</p>
          <div className="kyc-review__docs">
            {KYC_DOCS.map(([kind, label]) => (
              <figure key={kind}>
                {urls[kind] ? <a href={urls[kind]} target="_blank" rel="noopener"><img src={urls[kind]} alt={label} /></a> : <div className="kyc-review__wait">Chargement…</div>}
                <figcaption>{label}</figcaption>
              </figure>
            ))}
          </div>
          <p className="note muted">Vérifiez : le visage de la photo correspond à la CNI, le nom correspond au compte, la carte est lisible et non expirée.</p>
          {k.status === 'pending' ? (
            <>
              <Field label="Raison du refus (obligatoire pour refuser)" help="La personne la lira pour corriger son dossier.">{(fid, d) => <input className="input" id={fid} aria-describedby={d} maxLength={200} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Photo de la CNI floue, reprenez-la à la lumière du jour." />}</Field>
              <FormError msg={err} />
              <div className="form__actions">
                <button type="button" className="btn btn--ghost" onClick={() => void decide(false)}>Refuser</button>
                <button type="button" className="btn btn--primary" onClick={() => void decide(true)}>Valider l’identité</button>
              </div>
            </>
          ) : (
            <><FormError msg={err} /><p>{KYC_STATUS[k.status]} le {k.reviewedAt ? dateShort(k.reviewedAt) : '?'}{k.reviewer ? ` par ${k.reviewer}` : ''}.</p></>
          )}
        </div>
      )}
    </Dialog>
  )
}

// ---------------------------------------------------------------- Parrainage

export function AdminReferrals() {
  const { say } = useStore()
  const { data, error, reload } = useApi<{ invited: number; confirmed: number; totalBonus: number; bonus: number; top: { email: string; count: number; total: number }[]; flagged: { id: number; referrer: string; referee: string; reason: string; bonus: number; date: string }[] }>('/admin/referrals/')
  const decide = async (rid: number, approve: boolean) => {
    try {
      await api.post(`/admin/referrals/${rid}/`, { approve })
      say(approve ? 'Bonus validé.' : 'Bonus annulé.')
      void reload()
    } catch (e) {
      say(e instanceof ApiError ? e.message : 'L’action n’a pas abouti.')
    }
  }
  return (
    <>
      <PageHead title="Parrainage" lead="Bonus dus aux parrains. Ils seront versés quand les paiements Mobile Money seront ouverts." />
      {!data ? <Loading error={error} retry={reload} /> : (
        <>
          <dl className="stats stats--4">
            <div><dt>Bonus par filleul</dt><dd className="num">{fmt(data.bonus)} FCFA</dd></div>
            <div><dt>Filleuls inscrits</dt><dd className="num">{data.invited}</dd></div>
            <div><dt>Filleuls confirmés</dt><dd className="num">{data.confirmed}</dd></div>
            <div><dt>Total des bonus dus</dt><dd className="num">{fmt(data.totalBonus)} FCFA</dd></div>
          </dl>
          {data.flagged.length > 0 && (
            <section className="panel">
              <h2 className="panel__title">À vérifier ({data.flagged.length})</h2>
              <p className="muted">Bonus retenus par sécurité. Un même réseau peut être une vraie famille ou un faux compte : regardez les deux adresses avant de décider.</p>
              <table className="table table--stack">
                <thead><tr><th scope="col">Parrain</th><th scope="col">Filleul</th><th scope="col">Raison</th><th scope="col"><span className="visually-hidden">Décision</span></th></tr></thead>
                <tbody>{data.flagged.map((f) => (
                  <tr key={f.id}>
                    <th scope="row">{f.referrer}</th><td>{f.referee}</td><td>{f.reason}</td>
                    <td className="actions"><button type="button" className="btn btn--ghost btn--sm" onClick={() => void decide(f.id, false)}>Annuler</button><button type="button" className="btn btn--quiet btn--sm" onClick={() => void decide(f.id, true)}>Valider {fmt(f.bonus)} FCFA</button></td>
                  </tr>
                ))}</tbody>
              </table>
            </section>
          )}
          <section className="panel">
            <h2 className="panel__title">Meilleurs parrains</h2>
            {data.top.length === 0 ? <Empty title="Aucun parrainage confirmé" text="Les parrains apparaîtront ici." /> : (
              <table className="table">
                <thead><tr><th scope="col">Parrain</th><th scope="col">Filleuls confirmés</th><th scope="col">Bonus dû</th></tr></thead>
                <tbody>{data.top.map((t) => <tr key={t.email}><th scope="row">{t.email}</th><td>{t.count}</td><td>{fmt(t.total)} FCFA</td></tr>)}</tbody>
              </table>
            )}
          </section>
          <p className="note muted">Le montant du bonus se règle dans Configuration.</p>
        </>
      )}
    </>
  )
}

// ---------------------------------------------------------------- Notifications de l'équipe et relances

const REMINDER_KIND = { inactive: 'Pas de visite', no_entry: 'Rien noté', savings: 'Épargne en pause' } as const

export function AdminNotificationsPage() {
  const { items, read, mark } = useAdminAlerts()
  const { data, error, reload } = useApi<{ reminders: { days: number; devices: number; usersWithPush: number; returned: number; sent: Record<string, Record<string, number>> } }>('/admin/notifications/')
  const r = data?.reminders
  return (
    <>
      <PageHead title="Notifications" lead="Ce qui demande l’attention de l’équipe, et l’effet des relances automatiques." actions={items.some((i) => !read.includes(i.id)) && <button type="button" className="btn btn--quiet" onClick={() => mark(items.map((i) => i.id))}>Tout marquer comme lu</button>} />
      {items.length === 0 ? <Empty title="Rien à signaler" text="Les dossiers KYC à examiner et les alertes de la plateforme apparaîtront ici." /> : (
        <ul className="notices">
          {items.map((n) => (
            <li key={n.id} className={`notice${read.includes(n.id) ? '' : ' is-unread'}`}>
              <div><p className="notice__kind">{n.urgent ? 'À traiter' : 'Information'}</p><h2 className="notice__title">{n.title}</h2><p>{n.text}</p></div>
              <div className="notice__actions"><a className="btn btn--quiet btn--sm" href={n.link} onClick={() => mark([n.id])}>Voir</a></div>
            </li>
          ))}
        </ul>
      )}
      <section className="panel">
        <h2 className="panel__title">Relances automatiques, 7 derniers jours</h2>
        {!r ? <Loading error={error} retry={reload} /> : (
          <>
            <dl className="stats stats--3">
              <div><dt>Appareils abonnés</dt><dd className="num">{r.devices}</dd></div>
              <div><dt>Personnes joignables en push</dt><dd className="num">{r.usersWithPush}</dd></div>
              <div><dt>Revenues après une relance</dt><dd className="num">{r.returned}</dd></div>
            </dl>
            <table className="table">
              <thead><tr><th scope="col">Relance</th><th scope="col">Push</th><th scope="col">E-mail</th></tr></thead>
              <tbody>{(Object.keys(REMINDER_KIND) as (keyof typeof REMINDER_KIND)[]).map((k) => <tr key={k}><th scope="row">{REMINDER_KIND[k]}</th><td>{r.sent[k]?.push ?? 0}</td><td>{r.sent[k]?.email ?? 0}</td></tr>)}</tbody>
            </table>
            <p className="note muted">Chaque jour à 18 h (heure de Douala) : relance après 2, 4, 7, 14 et 30 jours sans visite, puis silence. Au plus une relance tous les deux jours par personne. Rien pendant la maintenance.</p>
          </>
        )}
      </section>
    </>
  )
}

// ---------------------------------------------------------------- Support

const SUPPORT_STATUS = { open: 'En attente', answered: 'Répondu', closed: 'Clos' } as const

export function AdminSupportPage({ route }: { route: Route }) {
  const st = route.query.get('statut') ?? 'open'
  const { data, error, reload } = useApi<{ items: SupportTicket[]; counts: Record<SupportTicket['status'], number> }>(`/admin/support/?statut=${encodeURIComponent(st)}`)
  return (
    <>
      <PageHead title="Support" icon={<PhoneIcon />} lead="Messages des utilisateurs. Votre réponse leur arrive par e-mail et en notification." />
      <form className="filters" onSubmit={(e) => e.preventDefault()}>
        <label><span className="visually-hidden">Statut</span>
          <select className="input" value={st} onChange={(e) => setQuery('/admin/support', { statut: e.target.value })}>
            {(['open', 'answered', 'closed'] as const).map((s) => <option key={s} value={s}>{SUPPORT_STATUS[s]}{data ? ` (${data.counts[s]})` : ''}</option>)}
          </select>
        </label>
      </form>
      {!data ? <Loading error={error} retry={reload} /> : data.items.length === 0 ? <Empty title="Aucun message" text={st === 'open' ? 'Personne n’attend de réponse.' : 'Rien dans cette liste.'} /> : (
        <ul className="tickets">{data.items.map((t) => <AdminTicket key={t.id} t={t} onDone={reload} />)}</ul>
      )}
    </>
  )
}

function AdminTicket({ t, onDone }: { t: SupportTicket; onDone: () => void }) {
  const { say } = useStore()
  const [reply, setReply] = useState('')
  const [err, setErr] = useState<string | null>(null)
  const act = async (payload: object, done: string) => {
    try {
      await api.post(`/admin/support/${id(t.id)}/`, payload)
      setReply('')
      setErr(null)
      say(done)
      onDone()
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : 'L’action n’a pas abouti.')
    }
  }
  return (
    <li className="ticket">
      <details open={t.status === 'open'}>
        <summary>
          <span className="ticket__subject">{t.subject}</span>
          <span className="tag tag--grey">{t.topicLabel}</span>
          <span className="muted ticket__date">{t.name} · {dateShort(t.updatedAt)}</span>
        </summary>
        <p className="muted">{t.email}</p>
        <ol className="thread">
          {t.messages.map((m, i) => (
            <li key={i} className={`thread__msg${m.fromStaff ? ' is-staff' : ''}`}>
              <p className="thread__who">{m.fromStaff ? 'Équipe' : t.name} · {dateShort(m.at)} à {time(m.at)}</p>
              <p className="thread__body">{m.body}</p>
            </li>
          ))}
        </ol>
        {t.status !== 'closed' && (
          <form className="form" noValidate onSubmit={(e) => { e.preventDefault(); void act({ body: reply }, `Réponse envoyée à ${t.email}.`) }}>
            <Field label="Votre réponse">{(fid) => <textarea className="input" id={fid} rows={4} maxLength={3000} value={reply} onChange={(e) => setReply(e.target.value)} />}</Field>
            <FormError msg={err} />
            <div className="form__actions">
              <button type="button" className="btn btn--ghost" onClick={() => void act({ close: true }, 'Demande close.')}>Clore</button>
              <button type="submit" className="btn btn--primary" disabled={reply.trim().length < 2}>Répondre</button>
            </div>
          </form>
        )}
      </details>
    </li>
  )
}

// ---------------------------------------------------------------- Croissance (mesure interne, sans cookie)

interface GrowthData {
  days: number
  daily: { day: string; visitors: number; signups: number }[]
  kpi: { visitors: number; signups: number; conversion: number; activation: number; active7: number; users: number; referralSignups: number; kycSubmitted: number }
  funnel: { step: string; n: number }[]
  retention: { days: number; cohort: number; rate: number }[]
  sources: { source: string; visitors: number }[]
  pages: { path: string; visitors: number; views: number }[]
}

/** Télécharge l'export du classeur Excel de pilotage (90 jours). Le fichier passe par la session de l'admin. */
async function exportCsv(type: 'jours' | 'sources') {
  const blob = await api.blob(`/admin/growth/export/?type=${type}&jours=90`)
  const url = URL.createObjectURL(blob)
  const a = Object.assign(document.createElement('a'), { href: url, download: `pocketmanager-${type}-${new Date().toISOString().slice(0, 10)}.csv` })
  document.body.append(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

export function AdminGrowthPage({ route }: { route: Route }) {
  const j = route.query.get('jours') === '7' ? '7' : '30'
  const { data, error, reload } = useApi<GrowthData>(`/admin/growth/?jours=${j}`)
  return (
    <>
      <PageHead title="Croissance" lead="Audience du site, inscriptions, activation et rétention. Mesure interne, sans cookie ni donnée personnelle." actions={
        <>
          <select className="input" aria-label="Période" value={j} onChange={(e) => setQuery('/admin/croissance', { jours: e.target.value })}><option value="30">30 derniers jours</option><option value="7">7 derniers jours</option></select>
          <button type="button" className="btn btn--quiet" onClick={() => void exportCsv('jours')}>Exporter pour Excel</button>
          <button type="button" className="btn btn--ghost" onClick={() => void exportCsv('sources')}>Provenances (CSV)</button>
        </>
      } />
      {!data ? <Loading error={error} retry={reload} /> : (
        <>
          <dl className="stats stats--4">
            <div><dt>Visiteurs</dt><dd className="num">{fmt(data.kpi.visitors)}</dd></div>
            <div><dt>Inscriptions</dt><dd className="num">{fmt(data.kpi.signups)}</dd><dd className="muted">{data.kpi.conversion} % des visiteurs</dd></div>
            <div><dt>Activation</dt><dd className="num">{data.kpi.activation} %</dd><dd className="muted">ont noté une opération</dd></div>
            <div><dt>Actifs sur 7 jours</dt><dd className="num">{fmt(data.kpi.active7)}</dd><dd className="muted">sur {fmt(data.kpi.users)} comptes</dd></div>
          </dl>
          <div className="grid2">
            <section className="panel"><DayBars label="Visiteurs par jour" rows={data.daily.map((d) => ({ day: d.day, value: d.visitors }))} /></section>
            <section className="panel"><DayBars label="Inscriptions par jour" rows={data.daily.map((d) => ({ day: d.day, value: d.signups }))} /></section>
          </div>
          <div className="grid2">
            <section className="panel">
              <h2 className="panel__title">Entonnoir</h2>
              <ol className="funnel">
                {data.funnel.map((f, i) => {
                  const top = data.funnel[0].n || 1
                  const prev = i ? data.funnel[i - 1].n : 0
                  return (
                    <li key={f.step}>
                      <span className="funnel__label">{f.step}</span>
                      <span className="funnel__bar"><span style={{ transform: `scaleX(${f.n / top})` }} /></span>
                      <span className="num">{fmt(f.n)}</span>
                      <span className="muted funnel__rate">{i ? `${prev ? Math.round((100 * f.n) / prev) : 0} %` : ''}</span>
                    </li>
                  )
                })}
              </ol>
            </section>
            <section className="panel">
              <h2 className="panel__title">Rétention</h2>
              <table className="table">
                <thead><tr><th scope="col">Revenus après</th><th scope="col">Taux</th><th scope="col">Inscrits observés</th></tr></thead>
                <tbody>{data.retention.map((r) => <tr key={r.days}><th scope="row">{r.days === 1 ? '1 jour' : `${r.days} jours`}</th><td className="num">{r.cohort ? `${r.rate} %` : '–'}</td><td className="num">{r.cohort}</td></tr>)}</tbody>
              </table>
              <p className="note muted">Parrainages : {data.kpi.referralSignups} inscrits. Dossiers KYC envoyés : {data.kpi.kycSubmitted} (intérêt pour la tontine).</p>
            </section>
          </div>
          <div className="grid2">
            <section className="panel">
              <h2 className="panel__title">D’où viennent les visiteurs</h2>
              {data.sources.length === 0 ? <p className="muted">Pas encore de visite mesurée.</p> : (
                <table className="table"><tbody>{data.sources.map((s) => <tr key={s.source}><th scope="row">{s.source}</th><td className="num">{fmt(s.visitors)}</td></tr>)}</tbody></table>
              )}
            </section>
            <section className="panel">
              <h2 className="panel__title">Pages les plus vues</h2>
              {data.pages.length === 0 ? <p className="muted">Pas encore de visite mesurée.</p> : (
                <table className="table"><thead><tr><th scope="col">Page</th><th scope="col">Visiteurs</th><th scope="col">Vues</th></tr></thead><tbody>{data.pages.map((p) => <tr key={p.path}><th scope="row">{p.path === '/' ? 'Accueil' : p.path.replace('.html', '').replace('/', '')}</th><td className="num">{fmt(p.visitors)}</td><td className="num">{fmt(p.views)}</td></tr>)}</tbody></table>
              )}
            </section>
          </div>
          <p className="note muted">Les visiteurs qui activent « Ne pas me suivre » ne sont pas comptés, et les robots non plus. Pour savoir d’où viennent vos visiteurs, ajoutez ?utm_source=facebook (ou whatsapp, tiktok…) à vos liens.</p>
        </>
      )}
    </>
  )
}
