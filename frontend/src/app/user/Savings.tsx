import { useState } from 'react'
import { useStore } from '../store'
import { cmd } from '../commands'
import { allocated, goalSaved, totalBalance, unallocated } from '../engine'
import type { Goal } from '../types'
import { dateLong, dateShort, fmt, parseAmount } from '../money'
import { Dialog, Disclose, Empty, Field, FormError, Meter, PageHead, Seg } from '../ui'

const TINTS: Goal['tint'][] = ['thu', 'fri', 'wed', 'tue', 'sat', 'sun', 'mon']

export function Savings() {
  const { user } = useStore()
  const [creating, setCreating] = useState(false)
  const [moving, setMoving] = useState<Goal | null>(null)
  const goals = user.goals.filter((g) => !g.archived)

  return (
    <>
      <PageHead title="Épargne" actions={<button type="button" className="btn btn--primary" onClick={() => setCreating(true)}>Nouvel objectif</button>} />

      <dl className="stats stats--3">
        <div><dt>Solde total</dt><dd className="num">{fmt(totalBalance(user))}</dd></div>
        <div><dt>Épargne affectée</dt><dd className="num">{fmt(allocated(user))}</dd></div>
        <div><dt>Disponible non affecté</dt><dd className="num">{fmt(unallocated(user))}</dd></div>
      </dl>
      <p className="muted note">Mettre de l’argent de côté pour un objectif le réserve, sans le compter une deuxième fois : le solde total ne change pas.</p>

      {goals.length === 0 ? (
        <Empty art="savings" title="Aucun objectif pour l’instant" text="Un ordinateur, un fonds d’urgence, la rentrée scolaire : donnez un montant cible et suivez la progression." action={<button type="button" className="btn btn--primary" onClick={() => setCreating(true)}>Nouvel objectif</button>} />
      ) : (
        <ul className="goals">
          {goals.map((g) => {
            const saved = goalSaved(user, g.id)
            const pct = Math.round((saved / g.target) * 100)
            const reached = saved >= g.target
            return (
              <li key={g.id} className={`goal goal--${g.tint}`}>
                <div className="goal__top">
                  <h2>{g.title}</h2>
                  <span className={`tag${reached ? ' tag--green' : ''}`}>{reached ? 'Atteint' : 'En cours'}</span>
                </div>
                <p className="goal__fig num">{fmt(saved)}<span> sur {fmt(g.target)} FCFA</span></p>
                <Meter value={saved / g.target} label={`${g.title} : ${pct} %`} />
                <p className="muted">{pct}&nbsp;% atteint{!reached && `, ${fmt(g.target - saved)} restants`}{g.deadline && `. Échéance le ${dateLong(g.deadline)}`}</p>
                <div className="wallet__actions">
                  <button type="button" className="btn btn--quiet btn--sm" onClick={() => setMoving(g)}>Déposer ou retirer</button>
                  <ArchiveBtn g={g} />
                </div>
                <History goalId={g.id} />
              </li>
            )
          })}
        </ul>
      )}

      <Dialog open={creating} onClose={() => setCreating(false)} title="Nouvel objectif">
        <NewGoal onDone={() => setCreating(false)} />
      </Dialog>
      <Dialog open={!!moving} onClose={() => setMoving(null)} title={moving ? moving.title : ''}>
        {moving && <MoveForm g={moving} onDone={() => setMoving(null)} />}
      </Dialog>
    </>
  )
}

function History({ goalId }: { goalId: string }) {
  const { user } = useStore()
  const moves = user.goalMoves.filter((m) => m.goalId === goalId).slice(0, 4)
  if (!moves.length) return null
  return (
    <Disclose summary="Historique">
      <ul className="mini">
        {moves.map((m) => (
          <li key={m.id}><span>{dateShort(m.date)}, {m.amount > 0 ? 'dépôt' : 'retrait'}</span><span className="num">{m.amount > 0 ? '+' : '−'}{fmt(Math.abs(m.amount))}</span></li>
        ))}
      </ul>
    </Disclose>
  )
}

function ArchiveBtn({ g }: { g: Goal }) {
  const { act } = useStore()
  const [ask, setAsk] = useState(false)
  return (
    <>
      <button type="button" className="btn btn--ghost btn--sm" onClick={() => setAsk(true)}>Archiver</button>
      <Dialog open={ask} onClose={() => setAsk(false)} title="Archiver cet objectif ?">
        <div className="form">
          <p>L’argent réservé pour « {g.title} » redevient disponible. Rien ne quitte vos portefeuilles.</p>
          <div className="form__actions">
            <button type="button" className="btn btn--primary" onClick={async () => { await act(() => cmd.archiveGoal(g.id), 'Objectif archivé.'); setAsk(false) }}>Archiver</button>
            <button type="button" className="btn btn--quiet" onClick={() => setAsk(false)}>Garder</button>
          </div>
        </div>
      </Dialog>
    </>
  )
}

function NewGoal({ onDone }: { onDone: () => void }) {
  const { act } = useStore()
  const [title, setTitle] = useState('')
  const [target, setTarget] = useState('')
  const [deadline, setDeadline] = useState('')
  const [tint, setTint] = useState<Goal['tint']>('thu')
  const [err, setErr] = useState<string | null>(null)
  return (
    <form className="form" noValidate onSubmit={async (e) => { e.preventDefault(); const n = parseAmount(target); if (!n) return setErr('Indiquez un montant cible entier, par exemple 350000.'); const m = await act(() => cmd.addGoal({ title, target: n, deadline: deadline || undefined, tint }), 'Objectif créé.'); setErr(m); if (!m) onDone() }}>
      <Field label="Nom de l’objectif">{(id) => <input className="input" id={id} value={title} maxLength={60} placeholder="Ordinateur portable" onChange={(e) => setTitle(e.target.value)} autoFocus />}</Field>
      <div className="form__row">
        <Field label="Montant cible (FCFA)">{(id) => <input className="input input--num" id={id} inputMode="numeric" value={target} onChange={(e) => setTarget(e.target.value)} />}</Field>
        <Field label="Date limite" help="Facultatif.">{(id, d) => <input className="input" id={id} aria-describedby={d} type="date" value={deadline} onChange={(e) => setDeadline(e.target.value)} />}</Field>
      </div>
      <fieldset className="tints">
        <legend>Couleur</legend>
        {TINTS.map((t) => (
          <label key={t} className={`tint tint--${t}`}>
            <input type="radio" name="tint" checked={tint === t} onChange={() => setTint(t)} />
            <span className="visually-hidden">Couleur {TINTS.indexOf(t) + 1}</span>
          </label>
        ))}
      </fieldset>
      <FormError msg={err} />
      <div className="form__actions">
        <button className="btn btn--primary" type="submit">Créer l’objectif</button>
        <button className="btn btn--quiet" type="button" onClick={onDone}>Annuler</button>
      </div>
    </form>
  )
}

function MoveForm({ g, onDone }: { g: Goal; onDone: () => void }) {
  const { user, act } = useStore()
  const [dir, setDir] = useState<'in' | 'out'>('in')
  const [amount, setAmount] = useState('')
  const [err, setErr] = useState<string | null>(null)
  return (
    <form className="form" noValidate onSubmit={async (e) => { e.preventDefault(); const n = parseAmount(amount); if (!n) return setErr('Indiquez un montant entier.'); const m = await act(() => cmd.moveGoal(g.id, dir === 'in' ? n : -n), dir === 'in' ? 'Montant mis de côté.' : 'Montant retiré de l’objectif.'); setErr(m); if (!m) onDone() }}>
      <Seg label="Sens" value={dir} onChange={setDir} options={[['in', 'Mettre de côté'], ['out', 'Retirer']]} />
      <Field label="Montant (FCFA)" help={dir === 'in' ? `Disponible non affecté : ${fmt(unallocated(user))}` : `Dans cet objectif : ${fmt(goalSaved(user, g.id))}`}>
        {(id, d) => <input className="input input--num" id={id} aria-describedby={d} inputMode="numeric" value={amount} onChange={(e) => setAmount(e.target.value)} autoFocus />}
      </Field>
      <FormError msg={err} />
      <div className="form__actions">
        <button className="btn btn--primary" type="submit">{dir === 'in' ? 'Mettre de côté' : 'Retirer'}</button>
        <button className="btn btn--quiet" type="button" onClick={onDone}>Annuler</button>
      </div>
    </form>
  )
}
