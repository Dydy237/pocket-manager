import { useMemo, useState } from 'react'
import { useStore } from '../store'
import { cmd } from '../commands'
import { activeWallets, balanceOf } from '../engine'
import type { Transaction } from '../types'
import { fmt, parseAmount, toLocalInput } from '../money'
import { Disclose, Field, FormError, Seg } from '../ui'
import { parseSms } from '../sms'

/** Ajouter ou modifier une opération, en deux ou trois gestes. */
export function TxForm({ edit, onDone }: { edit?: Transaction; onDone: () => void }) {
  const { user, act } = useStore()
  const wallets = activeWallets(user)
  const [kind, setKind] = useState<'income' | 'expense'>(edit?.kind ?? 'expense')
  const cats = useMemo(() => user.categories.filter((c) => c.kind === kind && !c.locked), [user.categories, kind])
  const [amount, setAmount] = useState(edit ? String(edit.amount) : '')
  const [categoryId, setCategoryId] = useState(edit?.categoryId ?? '')
  const [walletId, setWalletId] = useState(edit?.walletId ?? wallets[0]?.id ?? '')
  const [date, setDate] = useState(toLocalInput(edit?.date ?? new Date().toISOString()))
  const [description, setDescription] = useState(edit?.description ?? '')
  const [note, setNote] = useState(edit?.note ?? '')
  const [err, setErr] = useState<string | null>(null)
  const [amountErr, setAmountErr] = useState<string | null>(null)
  const [repeat, setRepeat] = useState<'' | 'weekly' | 'monthly'>('')
  const [sms, setSms] = useState('')
  const [smsInfo, setSmsInfo] = useState<string | null>(null)

  /** Remplit le formulaire à partir d'un SMS Orange Money ou MTN MoMo collé (lu dans le téléphone seulement). */
  const readSms = () => {
    const g = parseSms(sms)
    if (!g) return setSmsInfo('Aucun montant reconnu dans ce message. Vérifiez que c’est bien un SMS de transaction.')
    setKind(g.kind)
    setCategoryId('')
    const total = g.kind === 'expense' ? g.amount + g.fee : g.amount
    setAmount(String(total))
    const w = g.provider ? wallets.find((x) => x.type === g.provider) : undefined
    if (w) setWalletId(w.id)
    if (g.date) setDate(toLocalInput(g.date))
    if (g.counterparty) setDescription((g.kind === 'income' ? 'Reçu de ' : '') + g.counterparty)
    if (g.fee) setNote(`Dont ${fmt(g.fee)} FCFA de frais`)
    setSmsInfo(`Lu : ${g.kind === 'income' ? 'revenu' : 'dépense'} de ${fmt(total)} FCFA${g.fee ? ` (frais compris)` : ''}${w ? `, portefeuille ${w.name}` : ''}. Choisissez la catégorie puis vérifiez avant d’enregistrer.`)
  }

  const catValid = cats.some((c) => c.id === categoryId)

  const submit = async (e: React.FormEvent) => {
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
    const msg = await (edit
      ? act(() => cmd.updateTransaction(edit.id, input), 'Opération modifiée.')
      : act(async () => {
          await cmd.addTransaction(input)
          if (repeat) await cmd.addRecurring({ kind, amount: n, categoryId, walletId, description, frequency: repeat, startDate: nextOccurrence(date, repeat) })
        }, repeat ? `Enregistré, et répété ${repeat === 'weekly' ? 'chaque semaine' : 'chaque mois'}.` : kind === 'income' ? 'Revenu enregistré.' : 'Dépense enregistrée.'))
    setErr(msg)
    if (!msg) onDone()
  }

  return (
    <form className="form" onSubmit={submit} noValidate>
      {!edit && (
        <Disclose summary="Remplir depuis un SMS Orange Money ou MTN MoMo">
          <div className="sms-fill">
            <label className="visually-hidden" htmlFor="tx-sms">SMS de transaction</label>
            <textarea className="input" id="tx-sms" rows={3} value={sms} onChange={(e) => setSms(e.target.value)} placeholder="Collez ici le SMS reçu après la transaction" />
            <button type="button" className="btn btn--quiet btn--sm" disabled={sms.trim().length < 10} onClick={readSms}>Lire le SMS</button>
            {smsInfo && <p className="help" role="status">{smsInfo}</p>}
            <p className="help">Le message est lu sur votre téléphone : il n’est envoyé nulle part.</p>
          </div>
        </Disclose>
      )}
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
      {!edit && (
        <Field label="Répéter" help="Loyer, salaire, abonnement : l’opération sera ajoutée toute seule à chaque échéance.">
          {(id, d) => (
            <select className="input" id={id} aria-describedby={d} value={repeat} onChange={(e) => setRepeat(e.target.value as typeof repeat)}>
              <option value="">Ne pas répéter</option>
              <option value="weekly">Chaque semaine</option>
              <option value="monthly">Chaque mois, le même jour</option>
            </select>
          )}
        </Field>
      )}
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

/** Prochaine échéance après la date saisie, toujours dans le futur (AAAA-MM-JJ). */
function nextOccurrence(local: string, freq: 'weekly' | 'monthly'): string {
  const base = new Date(local)
  const day = base.getDate()
  const today = new Date()
  today.setHours(23, 59, 59, 999)
  const d = new Date(base)
  do {
    if (freq === 'weekly') d.setDate(d.getDate() + 7)
    else {
      const y = d.getFullYear()
      const m = d.getMonth() + 1
      d.setFullYear(y, m, Math.min(day, new Date(y, m + 1, 0).getDate()))
    }
  } while (d <= today)
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
}
