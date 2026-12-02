import { useMemo } from 'react'
import { useStore } from '../store'
import { allocated, activeWallets, balanceOf, budgetUsage, byCategory, catName, debtRemaining, goalSaved, monthlySeries, periodOf, sums, totalBalance, unallocated, walletName, type Period } from '../engine'
import { dateShort, fmt, shiftMonth, thisMonth, time } from '../money'
import { setQuery, type Route } from '../router'
import { Amount, Meter, PageHead, Seg } from '../ui'
import { CatBars, MonthBars } from '../charts'

type Key = 'today' | 'week' | 'month' | 'year' | 'custom'

export function Dashboard({ route }: { route: Route }) {
  const { user } = useStore()
  const key = (route.query.get('periode') as Key) || 'month'
  const period: Period = key === 'custom' ? { from: route.query.get('du') || periodOf('month').from, to: route.query.get('au') || periodOf('month').to } : periodOf(key)
  const s = sums(user, period)
  const cats = byCategory(user, period)
  const m = thisMonth()
  const series = useMemo(() => monthlySeries(user, [-5, -4, -3, -2, -1, 0].map((i) => shiftMonth(m, i))), [user, m])
  const usage = budgetUsage(user, m)
  const debts = user.debts.filter((d) => d.kind === 'debt').reduce((a, d) => a + debtRemaining(user, d), 0)
  const recv = user.debts.filter((d) => d.kind === 'receivable').reduce((a, d) => a + debtRemaining(user, d), 0)
  const recent = user.transactions.filter((t) => t.status === 'valid').slice(0, 6)

  const go = (patch: Record<string, string | undefined>) => setQuery('/', { periode: key, du: route.query.get('du') ?? undefined, au: route.query.get('au') ?? undefined, ...patch })

  return (
    <>
      <PageHead
        title="Tableau de bord"
        actions={
          <Seg<Key>
            label="Période"
            value={key}
            onChange={(v) => go({ periode: v })}
            options={[
              ['today', 'Aujourd’hui'],
              ['week', 'Semaine'],
              ['month', 'Mois'],
              ['year', 'Année'],
              ['custom', 'Dates'],
            ]}
          />
        }
      />
      {key === 'custom' && (
        <div className="range">
          <label>Du <input className="input" type="date" value={period.from} onChange={(e) => go({ du: e.target.value })} /></label>
          <label>au <input className="input" type="date" value={period.to} onChange={(e) => go({ au: e.target.value })} /></label>
        </div>
      )}

      <section className="hero-balance" aria-label="Solde">
        <div className="hero-balance__main">
          <p className="label">Solde total</p>
          <p className="big num">{fmt(totalBalance(user))}<span className="unit"> FCFA</span></p>
          <p className="muted">dont {fmt(allocated(user))} réservés à l’épargne, {fmt(unallocated(user))} disponibles</p>
        </div>
        <ul className="wallet-strip">
          {activeWallets(user).map((w) => (
            <li key={w.id} className={`wchip wchip--${w.type}`}>
              <span>{w.name}</span>
              <span className="num">{fmt(balanceOf(user, w.id))}</span>
            </li>
          ))}
        </ul>
      </section>

      <dl className="stats">
        <div><dt>Revenus</dt><dd><Amount n={s.income} /></dd></div>
        <div><dt>Dépenses</dt><dd><Amount n={s.expense} /></dd></div>
        <div><dt>Épargne affectée</dt><dd><Amount n={allocated(user)} /></dd></div>
        <div><dt>Dettes à rembourser</dt><dd><Amount n={debts} /></dd></div>
        <div><dt>Créances à récupérer</dt><dd><Amount n={recv} /></dd></div>
      </dl>

      <div className="grid2">
        <section className="panel">
          <MonthBars rows={series} title="Revenus et dépenses, six derniers mois" />
        </section>
        <section className="panel">
          <h2 className="panel__title">Où part l’argent</h2>
          <CatBars rows={cats.slice(0, 6)} total={s.expense} empty="Aucune dépense sur cette période." />
        </section>
      </div>

      <div className="grid2">
        <section className="panel">
          <div className="panel__row">
            <h2 className="panel__title">Budget du mois</h2>
            <a href="#/budgets">Gérer</a>
          </div>
          {usage ? (
            <>
              <p className="num">{fmt(usage.spent)} <span className="muted">sur {fmt(usage.budget.total)} FCFA</span></p>
              <Meter value={usage.spent / Math.max(1, usage.budget.total)} label="Budget global utilisé" muted={usage.pct >= 100} />
              <ul className="mini">
                {usage.rows.slice(0, 4).map((r) => (
                  <li key={r.categoryId}>
                    <span>{r.name}</span>
                    <span className="num">{r.pct}&nbsp;%</span>
                  </li>
                ))}
              </ul>
            </>
          ) : (
            <p className="muted">Pas encore de budget ce mois-ci. <a href="#/budgets">Définir un budget</a></p>
          )}
        </section>
        <section className="panel">
          <div className="panel__row">
            <h2 className="panel__title">Objectifs d’épargne</h2>
            <a href="#/epargne">Voir tout</a>
          </div>
          <ul className="goals-mini">
            {user.goals.filter((g) => !g.archived).map((g) => {
              const saved = goalSaved(user, g.id)
              return (
                <li key={g.id}>
                  <div className="panel__row"><span>{g.title}</span><span className="num">{Math.round((saved / g.target) * 100)}&nbsp;%</span></div>
                  <Meter value={saved / g.target} label={`Progression : ${g.title}`} />
                </li>
              )
            })}
          </ul>
        </section>
      </div>

      <section className="panel">
        <div className="panel__row">
          <h2 className="panel__title">Dernières opérations</h2>
          <a href="#/transactions">Tout l’historique</a>
        </div>
        <table className="table table--tx">
          <thead><tr><th scope="col">Date</th><th scope="col">Description</th><th scope="col">Catégorie</th><th scope="col">Portefeuille</th><th scope="col" className="r">Montant</th></tr></thead>
          <tbody>
            {recent.map((t) => (
              <tr key={t.id}>
                <td className="nowrap">{dateShort(t.date)}, {time(t.date)}</td>
                <th scope="row">{t.description}</th>
                <td>{catName(user, t.categoryId)}</td>
                <td>{walletName(user, t.walletId)}</td>
                <td className="r"><Amount n={t.amount} kind={t.kind} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </>
  )
}
