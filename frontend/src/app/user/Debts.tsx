import { useState } from 'react'
import { useStore } from '../store'
import { cmd } from '../commands'
import { activeWallets, balanceOf, debtPaid, debtRemaining, walletName } from '../engine'
import type { Debt } from '../types'
import { dateLong, dateShort, fmt, parseAmount, toLocalInput } from '../money'
import { setQuery, type Route } from '../router'
import { Dialog, Disclose, Empty, Field, FormError, Meter, PageHead, Seg } from '../ui'

export function Debts({ route }: { route: Route }) {
  const { user, act } = useStore()
  const tab = (route.query.get('vue') as 'debt' | 'receivable') || 'debt'
  const [creating, setCreating] = useState(false)
  const [paying, setPaying] = useState<Debt | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const list = user.debts.filter((d) => d.kind === tab)
  const open = list.filter((d) => debtRemaining(user, d) > 0)
  const done = list.filter((d) => debtRemaining(user, d) <= 0)
  const totalRest = open.reduce((a, d) => a + debtRemaining(user, d), 0)
  const today = new Date().toISOString().slice(0, 10)

  return (
    <>
      <PageHead
        title="Dettes et créances"
        lead={tab === 'debt' ? <>Reste à rembourser <span className="num">{fmt(totalRest)}</span> FCFA</> : <>Reste à récupérer <span className="num">{fmt(totalRest)}</span> FCFA</>}
        actions={
          <>
            <Seg label="Vue" value={tab} onChange={(v) => setQuery('/dettes', { vue: v })} options={[['debt', 'Ce que je dois'], ['receivable', 'Ce qu’on me doit']]} />
            <button type="button" className="btn btn--primary" onClick={() => setCreating(true)}>{tab === 'debt' ? 'Nouvelle dette' : 'Nouvelle créance'}</button>
          </>
        }
      />
      <FormError msg={err} />

      {open.length === 0 ? (
        <Empty art={tab === 'debt' ? 'debtfree' : 'empty'} title={tab === 'debt' ? 'Aucune dette en cours' : 'Aucune créance en cours'} text={tab === 'debt' ? 'Notez un emprunt pour suivre ce qu’il reste à rembourser et ne jamais rater une échéance.' : 'Notez l’argent prêté pour savoir qui doit quoi, et depuis quand.'} />
      ) : (
        <>
        {tab === 'debt' && (
          <div className="debt-alert" role="status">
            <img className="debt-alert__art" src="/illus/debt.svg" alt="" width="360" height="340" decoding="async" />
            <p><strong>{open.length} dette{open.length > 1 ? 's' : ''} en cours</strong><br />Chaque remboursement vous rapproche du jour où il ne restera rien.</p>
          </div>
        )}
        <ul className="debts">
          {open.map((d) => {
            const paid = debtPaid(user, d.id)
            const rest = debtRemaining(user, d)
            const late = d.dueDate && d.dueDate < today
            return (
              <li key={d.id} className="debt">
                <div className="debt__top">
                  <h2>{d.person}</h2>
                  {d.dueDate && <span className={`tag${late ? ' tag--grey' : ''}`}>{late ? 'Échéance passée' : `Échéance le ${dateShort(d.dueDate)}`}</span>}
                </div>
                <dl className="debt__nums">
                  <div><dt>Montant initial</dt><dd className="num">{fmt(d.amount)}</dd></div>
                  <div><dt>{tab === 'debt' ? 'Remboursé' : 'Récupéré'}</dt><dd className="num">{fmt(paid)}</dd></div>
                  <div><dt>Reste</dt><dd className="num strong">{fmt(rest)}</dd></div>
                </dl>
                <Meter value={paid / d.amount} label={`${d.person} : ${Math.round((paid / d.amount) * 100)} % réglé`} />
                {d.note && <p className="muted">{d.note}</p>}
                <div className="wallet__actions">
                  <button type="button" className="btn btn--quiet btn--sm" onClick={() => setPaying(d)}>{tab === 'debt' ? 'Enregistrer un remboursement' : 'Enregistrer une rentrée'}</button>
                  {paid === 0 && <button type="button" className="btn btn--ghost btn--sm" onClick={async () => setErr(await act(() => cmd.deleteDebt(d.id), 'Supprimée.'))}>Supprimer</button>}
                </div>
                <Payments debtId={d.id} onError={setErr} />
              </li>
            )
          })}
        </ul>
        </>
      )}

      {done.length > 0 && (
        <section className="panel">
          <h2 className="panel__title">Soldées</h2>
          <ul className="mini">
            {done.map((d) => <li key={d.id}><span>{d.person}</span><span className="num">{fmt(d.amount)}</span></li>)}
          </ul>
        </section>
      )}

      <Dialog open={creating} onClose={() => setCreating(false)} title={tab === 'debt' ? 'Nouvelle dette' : 'Nouvelle créance'}>
        <NewDebt kind={tab} onDone={() => setCreating(false)} />
      </Dialog>
      <Dialog open={!!paying} onClose={() => setPaying(null)} title={paying ? `${paying.kind === 'debt' ? 'Rembourser' : 'Récupérer'} : ${paying.person}` : ''}>
        {paying && <PayForm d={paying} onDone={() => setPaying(null)} />}
      </Dialog>
    </>
  )
}

function Payments({ debtId, onError }: { debtId: string; onError: (m: string | null) => void }) {
  const { user, act } = useStore()
  const list = user.debtPayments.filter((p) => p.debtId === debtId)
  if (!list.length) return null
  return (
    <Disclose summary={`${list.length} remboursement${list.length > 1 ? 's' : ''}`}>
      <ul className="mini">
        {list.map((p) => (
          <li key={p.id}>
            <span>{dateShort(p.date)}, {walletName(user, p.walletId)}</span>
            <span className="num">{fmt(p.amount)}</span>
            <button type="button" className="btn btn--ghost btn--sm" onClick={async () => onError(await act(() => cmd.undoDebtPayment(p.id), 'Remboursement annulé, avec son opération.'))}>Annuler</button>
          </li>
        ))}
      </ul>
    </Disclose>
  )
}

function NewDebt({ kind, onDone }: { kind: Debt['kind']; onDone: () => void }) {
  const { user, act } = useStore()
  const ws = activeWallets(user)
  const [person, setPerson] = useState('')
  const [amount, setAmount] = useState('')
  const [dueDate, setDue] = useState('')
  const [note, setNote] = useState('')
  const [moved, setMoved] = useState(true)
  const [walletId, setWallet] = useState(ws[0]?.id ?? '')
  const [err, setErr] = useState<string | null>(null)
  return (
    <form className="form" noValidate onSubmit={async (e) => { e.preventDefault(); const n = parseAmount(amount); if (!n) return setErr('Indiquez un montant entier.'); const m = await act(() => cmd.addDebt({ kind, person, amount: n, dueDate, note, moveWalletId: moved ? walletId : undefined }), kind === 'debt' ? 'Dette enregistrée.' : 'Créance enregistrée.'); setErr(m); if (!m) onDone() }}>
      <Field label={kind === 'debt' ? 'À qui je dois' : 'Qui me doit'}>{(id) => <input className="input" id={id} value={person} maxLength={60} onChange={(e) => setPerson(e.target.value)} autoFocus />}</Field>
      <div className="form__row">
        <Field label="Montant (FCFA)">{(id) => <input className="input input--num" id={id} inputMode="numeric" value={amount} onChange={(e) => setAmount(e.target.value)} />}</Field>
        <Field label="Échéance" help="Facultatif. Un rappel arrive 7 jours avant.">{(id, d) => <input className="input" id={id} aria-describedby={d} type="date" value={dueDate} onChange={(e) => setDue(e.target.value)} />}</Field>
      </div>
      <label className="check"><input type="checkbox" checked={moved} onChange={(e) => setMoved(e.target.checked)} /> {kind === 'debt' ? 'J’ai reçu l’argent aujourd’hui' : 'L’argent est sorti aujourd’hui'}</label>
      {moved && (
        <Field label={kind === 'debt' ? 'Reçu sur' : 'Sorti de'}>
          {(id) => <select className="input" id={id} value={walletId} onChange={(e) => setWallet(e.target.value)}>{ws.map((w) => <option key={w.id} value={w.id}>{w.name} ({fmt(balanceOf(user, w.id))})</option>)}</select>}
        </Field>
      )}
      <Field label="Note" help="Facultatif.">{(id, d) => <input className="input" id={id} aria-describedby={d} value={note} onChange={(e) => setNote(e.target.value)} />}</Field>
      <FormError msg={err} />
      <div className="form__actions">
        <button className="btn btn--primary" type="submit">Enregistrer</button>
        <button className="btn btn--quiet" type="button" onClick={onDone}>Annuler</button>
      </div>
    </form>
  )
}

function PayForm({ d, onDone }: { d: Debt; onDone: () => void }) {
  const { user, act } = useStore()
  const ws = activeWallets(user)
  const rest = debtRemaining(user, d)
  const [amount, setAmount] = useState(String(rest))
  const [walletId, setWallet] = useState(ws[0]?.id ?? '')
  const [date, setDate] = useState(toLocalInput(new Date().toISOString()))
  const [err, setErr] = useState<string | null>(null)
  return (
    <form className="form" noValidate onSubmit={async (e) => { e.preventDefault(); const n = parseAmount(amount); if (!n) return setErr('Indiquez un montant entier.'); const m = await act(() => cmd.payDebt(d.id, { amount: n, walletId, date: new Date(date).toISOString() }), n === rest ? 'Soldé. L’opération a été ajoutée à vos transactions.' : 'Remboursement enregistré, avec son opération.'); setErr(m); if (!m) onDone() }}>
      <p className="muted">Reste {fmt(rest)} FCFA{d.dueDate ? `, échéance le ${dateLong(d.dueDate)}` : ''}. Une opération sera ajoutée à vos transactions dans le même geste.</p>
      <Field label="Montant (FCFA)">{(id) => <input className="input input--num" id={id} inputMode="numeric" value={amount} onChange={(e) => setAmount(e.target.value)} autoFocus />}</Field>
      <div className="form__row">
        <Field label={d.kind === 'debt' ? 'Payé avec' : 'Reçu sur'}>{(id) => <select className="input" id={id} value={walletId} onChange={(e) => setWallet(e.target.value)}>{ws.map((w) => <option key={w.id} value={w.id}>{w.name} ({fmt(balanceOf(user, w.id))})</option>)}</select>}</Field>
        <Field label="Date">{(id) => <input className="input" id={id} type="datetime-local" value={date} onChange={(e) => setDate(e.target.value)} />}</Field>
      </div>
      <FormError msg={err} />
      <div className="form__actions">
        <button className="btn btn--primary" type="submit">Enregistrer</button>
        <button className="btn btn--quiet" type="button" onClick={onDone}>Annuler</button>
      </div>
    </form>
  )
}
