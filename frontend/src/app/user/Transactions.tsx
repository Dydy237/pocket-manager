import { useMemo, useState } from 'react'
import { useStore } from '../store'
import { cmd } from '../commands'
import { catName, walletName } from '../engine'
import type { Transaction } from '../types'
import { dateShort, downloadCSV, fmt, time } from '../money'
import { setQuery, type Route } from '../router'
import { Amount, Dialog, Empty, FormError, PageHead } from '../ui'
import { TxForm } from './TxForm'

const PATH = '/transactions'

export function Transactions({ route }: { route: Route }) {
  const { user, act, say } = useStore()
  const q = route.query
  const adding = q.get('ajouter') === '1'
  const [editing, setEditing] = useState<Transaction | null>(null)
  const [confirmDel, setConfirmDel] = useState<Transaction | null>(null)
  const [err, setErr] = useState<string | null>(null)

  const f = { texte: q.get('texte') ?? '', type: q.get('type') ?? '', cat: q.get('cat') ?? '', pf: q.get('pf') ?? '', du: q.get('du') ?? '', au: q.get('au') ?? '', annulees: q.get('annulees') ?? '' }
  const set = (patch: Partial<typeof f>) => setQuery(PATH, { ...f, ...patch })

  const rows = useMemo(() => {
    const txt = f.texte.toLowerCase()
    return user.transactions.filter(
      (t) =>
        (f.annulees || t.status === 'valid') &&
        (!f.type || t.kind === f.type) &&
        (!f.cat || t.categoryId === f.cat) &&
        (!f.pf || t.walletId === f.pf) &&
        (!f.du || t.date.slice(0, 10) >= f.du) &&
        (!f.au || t.date.slice(0, 10) <= f.au) &&
        (!txt || `${t.description} ${t.note ?? ''} ${catName(user, t.categoryId)}`.toLowerCase().includes(txt)),
    )
  }, [user, f.texte, f.type, f.cat, f.pf, f.du, f.au, f.annulees])

  const transfers = user.transfers.filter((t) => (f.annulees || t.status === 'valid') && (!f.pf || t.fromId === f.pf || t.toId === f.pf) && !f.type && !f.cat).slice(0, 8)
  const filtered = Object.entries(f).some(([k, v]) => v && k !== 'annulees')
  const totalIn = rows.filter((t) => t.kind === 'income' && t.status === 'valid').reduce((a, t) => a + t.amount, 0)
  const totalOut = rows.filter((t) => t.kind === 'expense' && t.status === 'valid').reduce((a, t) => a + t.amount, 0)

  const exportCSV = () => {
    downloadCSV(`pocketmanager-operations-${new Date().toISOString().slice(0, 10)}.csv`, [
      ['Date', 'Type', 'Description', 'Catégorie', 'Portefeuille', 'Montant (FCFA)', 'Statut', 'Note'],
      ...rows.map((t) => [t.date.slice(0, 16).replace('T', ' '), t.kind === 'income' ? 'Revenu' : 'Dépense', t.description, catName(user, t.categoryId), walletName(user, t.walletId), t.kind === 'income' ? t.amount : -t.amount, t.status === 'valid' ? 'Validée' : 'Annulée', t.note ?? '']),
    ])
    say(`${rows.length} opérations exportées en CSV.`)
  }

  const toggle = async (t: Transaction) => {
    const next = t.status === 'valid' ? 'cancelled' : 'valid'
    setErr(await act(() => cmd.setTransactionStatus(t.id, next), next === 'cancelled' ? 'Opération annulée. Elle ne compte plus dans les calculs.' : 'Opération rétablie.'))
  }

  return (
    <>
      <PageHead
        title="Transactions"
        lead={<>{rows.length} opérations, <span className="num">+{fmt(totalIn)}</span> et <span className="num">−{fmt(totalOut)}</span> FCFA</>}
        actions={
          <>
            <button type="button" className="btn btn--quiet" onClick={exportCSV} disabled={!rows.length}>Exporter en CSV</button>
            <a className="btn btn--primary" href="#/transactions?ajouter=1">Nouvelle opération</a>
          </>
        }
      />

      <RecurringPanel />

      <form className="filters" role="search" onSubmit={(e) => e.preventDefault()}>
        <label className="filters__search">
          <span className="visually-hidden">Rechercher</span>
          <input className="input" type="search" placeholder="Rechercher une opération" value={f.texte} onChange={(e) => set({ texte: e.target.value })} />
        </label>
        <label>
          <span className="visually-hidden">Type</span>
          <select className="input" value={f.type} onChange={(e) => set({ type: e.target.value, cat: '' })}>
            <option value="">Revenus et dépenses</option>
            <option value="income">Revenus</option>
            <option value="expense">Dépenses</option>
          </select>
        </label>
        <label>
          <span className="visually-hidden">Catégorie</span>
          <select className="input" value={f.cat} onChange={(e) => set({ cat: e.target.value })}>
            <option value="">Toutes les catégories</option>
            {user.categories.filter((c) => !f.type || c.kind === f.type).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </label>
        <label>
          <span className="visually-hidden">Portefeuille</span>
          <select className="input" value={f.pf} onChange={(e) => set({ pf: e.target.value })}>
            <option value="">Tous les portefeuilles</option>
            {user.wallets.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
          </select>
        </label>
        <label className="filters__date">Du <input className="input" type="date" value={f.du} onChange={(e) => set({ du: e.target.value })} /></label>
        <label className="filters__date">au <input className="input" type="date" value={f.au} onChange={(e) => set({ au: e.target.value })} /></label>
        <label className="check"><input type="checkbox" checked={!!f.annulees} onChange={(e) => set({ annulees: e.target.checked ? '1' : '' })} /> Afficher les annulées</label>
        {filtered && <button type="button" className="btn btn--ghost btn--sm" onClick={() => setQuery(PATH, {})}>Effacer les filtres</button>}
      </form>

      <FormError msg={err} />

      {rows.length === 0 ? (
        <Empty
          art="empty"
          title={filtered ? 'Aucune opération ne correspond' : 'Aucune opération pour l’instant'}
          text={filtered ? 'Élargissez la période ou retirez un filtre.' : 'Notez votre première dépense : le solde se met à jour tout seul.'}
          action={filtered ? <button type="button" className="btn btn--quiet" onClick={() => setQuery(PATH, {})}>Effacer les filtres</button> : <a className="btn btn--primary" href="#/transactions?ajouter=1">Nouvelle opération</a>}
        />
      ) : (
        <div className="table-wrap">
          <table className="table table--tx">
            <thead><tr><th scope="col">Date</th><th scope="col">Description</th><th scope="col">Catégorie</th><th scope="col">Portefeuille</th><th scope="col" className="r">Montant</th><th scope="col"><span className="visually-hidden">Actions</span></th></tr></thead>
            <tbody>
              {rows.slice(0, 200).map((t) => (
                <tr key={t.id} className={t.status === 'cancelled' ? 'is-cancelled' : undefined}>
                  <td className="nowrap">{dateShort(t.date)}<span className="muted">, {time(t.date)}</span></td>
                  <th scope="row">
                    {t.description}
                    {t.status === 'cancelled' && <span className="tag">Annulée</span>}
                    {t.origin && <span className="tag">Remboursement</span>}
                    {t.note && <span className="sub">{t.note}</span>}
                  </th>
                  <td>{catName(user, t.categoryId)}</td>
                  <td>{walletName(user, t.walletId)}</td>
                  <td className="r"><Amount n={t.amount} kind={t.kind} /></td>
                  <td className="actions">
                    {!t.origin && (
                      <>
                        <button type="button" className="btn btn--ghost btn--sm" onClick={() => setEditing(t)}>Modifier</button>
                        <button type="button" className="btn btn--ghost btn--sm" onClick={() => toggle(t)}>{t.status === 'valid' ? 'Annuler' : 'Rétablir'}</button>
                        <button type="button" className="btn btn--ghost btn--sm" onClick={() => setConfirmDel(t)}>Supprimer</button>
                      </>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {rows.length > 200 && <p className="muted">Les 200 plus récentes sont affichées. Affinez avec les filtres.</p>}
        </div>
      )}

      {transfers.length > 0 && (
        <section className="panel">
          <h2 className="panel__title">Transferts entre portefeuilles</h2>
          <p className="muted">Un transfert change l’argent de poche : il ne compte ni comme revenu ni comme dépense.</p>
          <table className="table table--stack">
            <thead><tr><th scope="col">Date</th><th scope="col">De</th><th scope="col">Vers</th><th scope="col" className="r">Montant</th><th scope="col"><span className="visually-hidden">Actions</span></th></tr></thead>
            <tbody>
              {transfers.map((t) => (
                <tr key={t.id} className={t.status === 'cancelled' ? 'is-cancelled' : undefined}>
                  <td className="nowrap">{dateShort(t.date)}</td>
                  <th scope="row">{walletName(user, t.fromId)}</th>
                  <td>{walletName(user, t.toId)}</td>
                  <td className="r num">{fmt(t.amount)}</td>
                  <td className="actions">
                    <button type="button" className="btn btn--ghost btn--sm" onClick={async () => setErr(await act(() => cmd.setTransferStatus(t.id, t.status === 'valid' ? 'cancelled' : 'valid'), t.status === 'valid' ? 'Transfert annulé, les deux mouvements ensemble.' : 'Transfert rétabli.'))}>
                      {t.status === 'valid' ? 'Annuler' : 'Rétablir'}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}

      <Dialog open={adding || !!editing} onClose={() => { setEditing(null); if (adding) setQuery(PATH, { ...f }) }} title={editing ? 'Modifier l’opération' : 'Nouvelle opération'}>
        <TxForm key={editing?.id ?? 'new'} edit={editing ?? undefined} onDone={() => { setEditing(null); if (adding) setQuery(PATH, { ...f }) }} />
      </Dialog>

      <Dialog open={!!confirmDel} onClose={() => setConfirmDel(null)} title="Supprimer cette opération ?">
        {confirmDel && (
          <div className="form">
            <p>« {confirmDel.description} », <Amount n={confirmDel.amount} kind={confirmDel.kind} unit="FCFA" />. Elle disparaît de l’historique et des calculs. Pour la garder en trace, choisissez plutôt « Annuler ».</p>
            <div className="form__actions">
              <button type="button" className="btn btn--danger" onClick={async () => { setErr(await act(() => cmd.deleteTransaction(confirmDel.id), 'Opération supprimée.')); setConfirmDel(null) }}>Supprimer définitivement</button>
              <button type="button" className="btn btn--quiet" onClick={() => setConfirmDel(null)}>Garder</button>
            </div>
          </div>
        )}
      </Dialog>
    </>
  )
}

/** Opérations automatiques (loyer, salaire…) : prochaine échéance, dernier souci, arrêt en un geste. */
function RecurringPanel() {
  const { user, act } = useStore()
  const rules = user.recurring ?? []
  if (!rules.length) return null
  return (
    <section className="panel recurring" aria-labelledby="rec-title">
      <h2 className="panel__title" id="rec-title">Opérations automatiques</h2>
      <ul className="recurring__list">
        {rules.map((r) => (
          <li key={r.id}>
            <div>
              <p className="recurring__name">{r.description} <Amount n={r.amount} kind={r.kind} /></p>
              <p className="muted">{r.frequency === 'weekly' ? 'Chaque semaine' : 'Chaque mois'} · {catName(user, r.categoryId)} · {walletName(user, r.walletId)} · prochaine le {dateShort(`${r.nextDate}T12:00:00`)}</p>
              {r.lastError && <p className="form-error">Non enregistrée le {r.lastError}</p>}
            </div>
            <button type="button" className="btn btn--ghost btn--sm" onClick={() => void act(() => cmd.stopRecurring(r.id), `« ${r.description} » ne sera plus ajoutée.`)}>Arrêter</button>
          </li>
        ))}
      </ul>
    </section>
  )
}
