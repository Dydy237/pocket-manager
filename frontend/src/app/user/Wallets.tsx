import { useState } from 'react'
import { useStore } from '../store'
import { cmd } from '../commands'
import { activeWallets, balanceOf, totalBalance } from '../engine'
import type { Wallet, WalletType } from '../types'
import { fmt, parseAmount, toLocalInput } from '../money'
import { Amount, Dialog, Field, FormError, PageHead } from '../ui'

const TYPES: [WalletType, string][] = [
  ['cash', 'Espèces'],
  ['orange', 'Orange Money'],
  ['mtn', 'MTN MoMo'],
  ['bank', 'Compte bancaire'],
  ['savings', 'Épargne'],
]
const typeLabel = (t: WalletType) => TYPES.find(([k]) => k === t)?.[1] ?? t

export function Wallets() {
  const { user, act } = useStore()
  const [creating, setCreating] = useState(false)
  const [moving, setMoving] = useState(false)
  const [renaming, setRenaming] = useState<Wallet | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const archived = user.wallets.filter((w) => w.archived)

  return (
    <>
      <PageHead
        title="Portefeuilles"
        lead={<>Solde total <span className="num">{fmt(totalBalance(user))}</span> FCFA</>}
        actions={
          <>
            <button type="button" className="btn btn--quiet" onClick={() => setMoving(true)}>Transférer</button>
            <button type="button" className="btn btn--primary" onClick={() => setCreating(true)}>Nouveau portefeuille</button>
          </>
        }
      />
      <FormError msg={err} />
      <ul className="wallets">
        {activeWallets(user).map((w) => {
          const b = balanceOf(user, w.id)
          return (
            <li key={w.id} className={`wallet wallet--${w.type}`}>
              <div className="wallet__top">
                <h2>{w.name}</h2>
                <span className="wallet__type">{typeLabel(w.type)}</span>
              </div>
              <p className="wallet__bal"><Amount n={b} unit="FCFA" /></p>
              <p className="muted">Solde initial {fmt(w.initial)}</p>
              <div className="wallet__actions">
                <a className="btn btn--ghost btn--sm" href={`#/transactions?pf=${w.id}`}>Opérations</a>
                <button type="button" className="btn btn--ghost btn--sm" onClick={() => setRenaming(w)}>Renommer</button>
                <button type="button" className="btn btn--ghost btn--sm" onClick={async () => setErr(await act(() => cmd.archiveWallet(w.id, true), `« ${w.name} » archivé.`))}>Archiver</button>
              </div>
            </li>
          )
        })}
      </ul>

      {archived.length > 0 && (
        <section className="panel">
          <h2 className="panel__title">Archivés</h2>
          <ul className="mini">
            {archived.map((w) => (
              <li key={w.id}>
                <span>{w.name}</span>
                <button type="button" className="btn btn--ghost btn--sm" onClick={async () => setErr(await act(() => cmd.archiveWallet(w.id, false), `« ${w.name} » réactivé.`))}>Réactiver</button>
              </li>
            ))}
          </ul>
        </section>
      )}

      <Dialog open={creating} onClose={() => setCreating(false)} title="Nouveau portefeuille">
        <NewWallet onDone={() => setCreating(false)} />
      </Dialog>
      <Dialog open={moving} onClose={() => setMoving(false)} title="Transférer entre portefeuilles">
        <TransferForm onDone={() => setMoving(false)} />
      </Dialog>
      <Dialog open={!!renaming} onClose={() => setRenaming(null)} title="Renommer le portefeuille">
        {renaming && <Rename w={renaming} onDone={() => setRenaming(null)} />}
      </Dialog>
    </>
  )
}

function NewWallet({ onDone }: { onDone: () => void }) {
  const { act } = useStore()
  const [type, setType] = useState<WalletType>('cash')
  const [name, setName] = useState('Espèces')
  const [initial, setInitial] = useState('')
  const [err, setErr] = useState<string | null>(null)
  return (
    <form
      className="form"
      noValidate
      onSubmit={async (e) => {
        e.preventDefault()
        const n = initial.trim() === '' || initial.trim() === '0' ? 0 : parseAmount(initial)
        if (n === null) return setErr('Le solde initial doit être un nombre entier, par exemple 15000.')
        const msg = await act(() => cmd.addWallet({ name, type, initial: n }), `Portefeuille « ${name.trim()} » créé.`)
        setErr(msg)
        if (!msg) onDone()
      }}
    >
      <Field label="Type">
        {(id) => (
          <select className="input" id={id} value={type} onChange={(e) => { const t = e.target.value as WalletType; setType(t); setName(typeLabel(t)) }}>
            {TYPES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </select>
        )}
      </Field>
      <Field label="Nom">{(id) => <input className="input" id={id} value={name} maxLength={40} onChange={(e) => setName(e.target.value)} />}</Field>
      <Field label="Solde aujourd’hui (FCFA)" help="Ce que contient ce portefeuille maintenant, au franc près.">
        {(id, d) => <input className="input input--num" id={id} aria-describedby={d} inputMode="numeric" value={initial} placeholder="0" onChange={(e) => setInitial(e.target.value)} />}
      </Field>
      <FormError msg={err} />
      <div className="form__actions">
        <button className="btn btn--primary" type="submit">Créer le portefeuille</button>
        <button className="btn btn--quiet" type="button" onClick={onDone}>Annuler</button>
      </div>
    </form>
  )
}

function Rename({ w, onDone }: { w: Wallet; onDone: () => void }) {
  const { act } = useStore()
  const [name, setName] = useState(w.name)
  const [err, setErr] = useState<string | null>(null)
  return (
    <form className="form" noValidate onSubmit={async (e) => { e.preventDefault(); const m = await act(() => cmd.renameWallet(w.id, name), 'Portefeuille renommé.'); setErr(m); if (!m) onDone() }}>
      <Field label="Nom">{(id) => <input className="input" id={id} value={name} maxLength={40} onChange={(e) => setName(e.target.value)} autoFocus />}</Field>
      <FormError msg={err} />
      <div className="form__actions">
        <button className="btn btn--primary" type="submit">Enregistrer</button>
        <button className="btn btn--quiet" type="button" onClick={onDone}>Annuler</button>
      </div>
    </form>
  )
}

export function TransferForm({ onDone }: { onDone: () => void }) {
  const { user, act } = useStore()
  const ws = activeWallets(user)
  const [fromId, setFrom] = useState(ws[0]?.id ?? '')
  const [toId, setTo] = useState(ws[1]?.id ?? '')
  const [amount, setAmount] = useState('')
  const [date, setDate] = useState(toLocalInput(new Date().toISOString()))
  const [note, setNote] = useState('')
  const [err, setErr] = useState<string | null>(null)
  return (
    <form
      className="form"
      noValidate
      onSubmit={async (e) => {
        e.preventDefault()
        const n = parseAmount(amount)
        if (!n) return setErr('Indiquez un montant entier, par exemple 5000.')
        const msg = await act(() => cmd.addTransfer({ fromId, toId, amount: n, date: new Date(date).toISOString(), note }), 'Transfert enregistré. Votre solde total ne change pas.')
        setErr(msg)
        if (!msg) onDone()
      }}
    >
      <div className="form__row">
        <Field label="De">
          {(id) => <select className="input" id={id} value={fromId} onChange={(e) => setFrom(e.target.value)}>{ws.map((w) => <option key={w.id} value={w.id}>{w.name} ({fmt(balanceOf(user, w.id))})</option>)}</select>}
        </Field>
        <Field label="Vers">
          {(id) => <select className="input" id={id} value={toId} onChange={(e) => setTo(e.target.value)}>{ws.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}</select>}
        </Field>
      </div>
      <Field label="Montant (FCFA)">{(id) => <input className="input input--num" id={id} inputMode="numeric" value={amount} onChange={(e) => setAmount(e.target.value)} autoFocus />}</Field>
      <div className="form__row">
        <Field label="Date">{(id) => <input className="input" id={id} type="datetime-local" value={date} onChange={(e) => setDate(e.target.value)} />}</Field>
        <Field label="Note" help="Facultatif.">{(id, d) => <input className="input" id={id} aria-describedby={d} value={note} onChange={(e) => setNote(e.target.value)} />}</Field>
      </div>
      <FormError msg={err} />
      <div className="form__actions">
        <button className="btn btn--primary" type="submit">Transférer</button>
        <button className="btn btn--quiet" type="button" onClick={onDone}>Annuler</button>
      </div>
    </form>
  )
}
