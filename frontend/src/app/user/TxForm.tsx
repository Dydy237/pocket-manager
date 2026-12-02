import { useMemo, useState } from 'react'
import { useStore } from '../store'
import { activeWallets, addTransaction, balanceOf, isLocked, updateTransaction } from '../engine'
import type { Transaction } from '../types'
import { fmt, parseAmount, toLocalInput } from '../money'
import { Field, FormError, Seg } from '../ui'

/** Ajouter ou modifier une opération, en deux ou trois gestes. */
export function TxForm({ edit, onDone }: { edit?: Transaction; onDone: () => void }) {
  const { user, run } = useStore()
  const wallets = activeWallets(user)
  const [kind, setKind] = useState<'income' | 'expense'>(edit?.kind ?? 'expense')
  const cats = useMemo(() => user.categories.filter((c) => c.kind === kind && !isLocked(c.id)), [user.categories, kind])
  const [amount, setAmount] = useState(edit ? String(edit.amount) : '')
  const [categoryId, setCategoryId] = useState(edit?.categoryId ?? '')
  const [walletId, setWalletId] = useState(edit?.walletId ?? wallets[0]?.id ?? '')
  const [date, setDate] = useState(toLocalInput(edit?.date ?? new Date().toISOString()))
  const [description, setDescription] = useState(edit?.description ?? '')
  const [note, setNote] = useState(edit?.note ?? '')
  const [err, setErr] = useState<string | null>(null)
  const [amountErr, setAmountErr] = useState<string | null>(null)

  const catValid = cats.some((c) => c.id === categoryId)

  const submit = (e: React.FormEvent) => {
    e.preventDefault()
    const n = parseAmount(amount)
    setAmountErr(n ? null : 'Indiquez un montant entier, par exemple 2500.')
    if (!n) {
      document.getElementById('tx-amount')?.focus()
      return
    }
    if (!catValid) {
      setErr('Choisissez une catégorie.')
      return
    }
    const input = { kind, amount: n, categoryId, walletId, date: new Date(date).toISOString(), description, note }
    const msg = edit
      ? run((s) => updateTransaction(s, edit.id, input), 'Opération modifiée.')
      : run((s) => addTransaction(s, input), kind === 'income' ? 'Revenu enregistré.' : 'Dépense enregistrée.')
    setErr(msg)
    if (!msg) onDone()
  }

  return (
    <form className="form" onSubmit={submit} noValidate>
      <Seg
        label="Type d’opération"
        value={kind}
        options={[
          ['expense', 'Dépense'],
          ['income', 'Revenu'],
        ]}
        onChange={(k) => {
          setKind(k)
          setCategoryId('')
        }}
      />
      <Field label="Montant (FCFA)" id="tx-amount" error={amountErr}>
        {(id, d) => (
          <input className="input input--num" id={id} aria-describedby={d} aria-invalid={!!amountErr} inputMode="numeric" autoComplete="off" value={amount} onChange={(e) => setAmount(e.target.value)} autoFocus />
        )}
      </Field>
      <fieldset className="chips-field">
        <legend>Catégorie</legend>
        <div className="chips">
          {cats.map((c) => (
            <label key={c.id} className="chip">
              <input type="radio" name="cat" value={c.id} checked={categoryId === c.id} onChange={() => setCategoryId(c.id)} />
              <span>{c.name}</span>
            </label>
          ))}
        </div>
      </fieldset>
      <div className="form__row">
        <Field label="Portefeuille">
          {(id, d) => (
            <select className="input" id={id} aria-describedby={d} value={walletId} onChange={(e) => setWalletId(e.target.value)}>
              {wallets.map((w) => (
                <option key={w.id} value={w.id}>
                  {w.name} ({fmt(balanceOf(user, w.id))})
                </option>
              ))}
            </select>
          )}
        </Field>
        <Field label="Date et heure">
          {(id, d) => <input className="input" id={id} aria-describedby={d} type="datetime-local" value={date} onChange={(e) => setDate(e.target.value)} />}
        </Field>
      </div>
      <Field label="Description" help="Facultatif. Par défaut, le nom de la catégorie.">
        {(id, d) => <input className="input" id={id} aria-describedby={d} value={description} maxLength={120} onChange={(e) => setDescription(e.target.value)} />}
      </Field>
      <Field label="Note" help="Facultatif.">
        {(id, d) => <input className="input" id={id} aria-describedby={d} value={note} maxLength={240} onChange={(e) => setNote(e.target.value)} />}
      </Field>
      <FormError msg={err} />
      <div className="form__actions">
        <button className="btn btn--primary" type="submit">
          {edit ? 'Enregistrer les modifications' : kind === 'income' ? 'Enregistrer le revenu' : 'Enregistrer la dépense'}
        </button>
        <button className="btn btn--quiet" type="button" onClick={onDone}>
          Annuler
        </button>
      </div>
    </form>
  )
}
