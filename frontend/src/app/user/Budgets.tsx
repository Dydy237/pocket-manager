import { useState } from 'react'
import { useStore } from '../store'
import { cmd } from '../commands'
import { budgetOf, budgetUsage } from '../engine'
import { fmt, monthLabel, parseAmount, shiftMonth, thisMonth } from '../money'
import { setQuery, type Route } from '../router'
import { Dialog, Empty, Field, FormError, Meter, PageHead } from '../ui'

export function Budgets({ route }: { route: Route }) {
  const { user } = useStore()
  const month = route.query.get('mois') || thisMonth()
  const usage = budgetUsage(user, month)
  const prev = budgetUsage(user, shiftMonth(month, -1))
  const [editing, setEditing] = useState(false)
  const [t1, t2, t3] = user.config.thresholds
  const level = (pct: number) => (pct >= t3 ? 'Plafond atteint' : pct >= t2 ? `Plus de ${t2} %` : pct >= t1 ? `Plus de ${t1} %` : '')

  return (
    <>
      <PageHead
        title="Budgets"
        lead={`Alertes à ${t1} %, ${t2} % et ${t3} % de chaque plafond.`}
        actions={
          <>
            <div className="monthnav">
              <button type="button" className="btn btn--ghost btn--sm" onClick={() => setQuery('/budgets', { mois: shiftMonth(month, -1) })}>Mois précédent</button>
              <span className="monthnav__label">{monthLabel(month)}</span>
              <button type="button" className="btn btn--ghost btn--sm" onClick={() => setQuery('/budgets', { mois: shiftMonth(month, 1) })}>Mois suivant</button>
            </div>
            <button type="button" className="btn btn--primary" onClick={() => setEditing(true)}>{usage ? 'Modifier le budget' : 'Définir le budget'}</button>
          </>
        }
      />

      {!usage ? (
        <Empty art="budget" title={`Pas de budget pour ${monthLabel(month).toLowerCase()}`} text="Fixez un montant global, puis un plafond par catégorie. Les dépenses du mois s’y comparent toutes seules." action={<button type="button" className="btn btn--primary" onClick={() => setEditing(true)}>Définir le budget</button>} />
      ) : (
        <>
          <section className="hero-balance">
            <div className="hero-balance__main">
              <p className="label">Dépensé en {monthLabel(month).toLowerCase()}</p>
              <p className="big num">{fmt(usage.spent)}<span className="unit"> sur {fmt(usage.budget.total)} FCFA</span></p>
              <Meter value={usage.spent / Math.max(1, usage.budget.total)} label="Budget global" muted={usage.pct >= 100} />
              <p className="muted">{usage.budget.total - usage.spent >= 0 ? `Il reste ${fmt(usage.budget.total - usage.spent)} FCFA.` : `Dépassé de ${fmt(usage.spent - usage.budget.total)} FCFA.`} Les transferts ne comptent pas comme dépenses.</p>
            </div>
          </section>
          <section className="panel">
            <table className="table">
              <thead><tr><th scope="col">Catégorie</th><th scope="col" className="r">Dépensé</th><th scope="col" className="r">Plafond</th><th scope="col" className="r">Reste</th><th scope="col">Avancement</th>{prev && <th scope="col" className="r">Mois précédent</th>}</tr></thead>
              <tbody>
                {usage.rows.map((r) => {
                  const p = prev?.rows.find((x) => x.categoryId === r.categoryId)
                  return (
                    <tr key={r.categoryId}>
                      <th scope="row">{r.name}{level(r.pct) && <span className={`tag${r.pct >= t3 ? ' tag--grey' : ' tag--green'}`}>{level(r.pct)}</span>}</th>
                      <td className="r num">{fmt(r.spent)}</td>
                      <td className="r num">{fmt(r.limit)}</td>
                      <td className="r num">{fmt(Math.max(0, r.limit - r.spent))}</td>
                      <td className="w-meter"><Meter value={r.spent / Math.max(1, r.limit)} label={`${r.name} : ${r.pct} %`} muted={r.pct >= t3} /> <span className="num muted">{r.pct}&nbsp;%</span></td>
                      {prev && <td className="r num muted">{p ? `${p.pct} %` : '–'}</td>}
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </section>
        </>
      )}

      <Dialog open={editing} onClose={() => setEditing(false)} title={`Budget de ${monthLabel(month).toLowerCase()}`} wide>
        <BudgetForm month={month} onDone={() => setEditing(false)} />
      </Dialog>
    </>
  )
}

function BudgetForm({ month, onDone }: { month: string; onDone: () => void }) {
  const { user, act } = useStore()
  const existing = budgetOf(user, month) ?? budgetOf(user, shiftMonth(month, -1))
  const cats = user.categories.filter((c) => c.kind === 'expense' && !['cat-pret-accorde', 'cat-remb-dette'].includes(c.id))
  const [total, setTotal] = useState(existing ? String(existing.total) : '')
  const [limits, setLimits] = useState<Record<string, string>>(() => Object.fromEntries(cats.map((c) => [c.id, existing?.limits[c.id] ? String(existing.limits[c.id]) : ''])))
  const [err, setErr] = useState<string | null>(null)
  const sum = Object.values(limits).reduce((a, v) => a + (parseAmount(v) ?? 0), 0)
  const tot = parseAmount(total) ?? 0

  return (
    <form
      className="form"
      noValidate
      onSubmit={async (e) => {
        e.preventDefault()
        if (!tot) return setErr('Indiquez le budget global du mois.')
        const bad = Object.entries(limits).find(([, v]) => v.trim() && parseAmount(v) === null)
        if (bad) return setErr('Chaque plafond doit être un nombre entier.')
        const l = Object.fromEntries(Object.entries(limits).map(([k, v]) => [k, parseAmount(v) ?? 0]))
        const msg = await act(() => cmd.setBudget({ month, total: tot, limits: l }), 'Budget enregistré.')
        setErr(msg)
        if (!msg) onDone()
      }}
    >
      {existing && existing.month !== month && <p className="muted">Prérempli avec le budget du mois précédent.</p>}
      <Field label="Budget global (FCFA)">{(id) => <input className="input input--num" id={id} inputMode="numeric" value={total} onChange={(e) => setTotal(e.target.value)} autoFocus />}</Field>
      <fieldset className="limits">
        <legend>Plafonds par catégorie</legend>
        {cats.map((c) => (
          <label key={c.id} className="limits__row">
            <span>{c.name}</span>
            <input className="input input--num" inputMode="numeric" value={limits[c.id]} placeholder="0" onChange={(e) => setLimits({ ...limits, [c.id]: e.target.value })} />
          </label>
        ))}
      </fieldset>
      <p className={`sumline${tot && sum > tot ? ' is-over' : ''}`}>Réparti <span className="num">{fmt(sum)}</span> sur <span className="num">{fmt(tot)}</span> FCFA{tot ? `, reste ${fmt(Math.max(0, tot - sum))}` : ''}</p>
      <FormError msg={err} />
      <div className="form__actions">
        <button className="btn btn--primary" type="submit">Enregistrer le budget</button>
        <button className="btn btn--quiet" type="button" onClick={onDone}>Annuler</button>
      </div>
    </form>
  )
}
