import { useStore } from '../store'
import { byCategory, monthlySeries, sums } from '../engine'
import type { UserState } from '../types'
import { downloadCSV, fmt, monthLabel, shiftMonth, thisMonth } from '../money'
import { setQuery, type Route } from '../router'
import { PageHead, Seg } from '../ui'
import { CatBars, MonthBars } from '../charts'

/** Solde total à la fin d'une date : les transferts s'annulent, seuls comptent revenus et dépenses. */
function balanceAt(s: UserState, day: string) {
  const init = s.wallets.reduce((a, w) => a + w.initial, 0)
  return s.transactions.filter((t) => t.status === 'valid' && t.date.slice(0, 10) <= day).reduce((a, t) => a + (t.kind === 'income' ? t.amount : -t.amount), init)
}

export function Reports({ route }: { route: Route }) {
  const { user, say } = useStore()
  const view = (route.query.get('vue') as 'month' | 'year') || 'month'
  const month = route.query.get('mois') || thisMonth()
  const year = month.slice(0, 4)
  const period = view === 'month' ? { from: `${month}-01`, to: `${month}-31` } : { from: `${year}-01-01`, to: `${year}-12-31` }
  const prevPeriod = view === 'month' ? { from: `${shiftMonth(month, -1)}-01`, to: `${shiftMonth(month, -1)}-31` } : { from: `${+year - 1}-01-01`, to: `${+year - 1}-12-31` }
  const cur = sums(user, period)
  const prev = sums(user, prevPeriod)
  const out = byCategory(user, period, 'expense')
  const inc = byCategory(user, period, 'income')
  const months = view === 'month' ? [-5, -4, -3, -2, -1, 0].map((i) => shiftMonth(month, i)) : Array.from({ length: 12 }, (_, i) => `${year}-${String(i + 1).padStart(2, '0')}`)
  const series = monthlySeries(user, months)
  const label = view === 'month' ? monthLabel(month) : `Année ${year}`
  const rate = cur.income > 0 ? Math.round((cur.net / cur.income) * 100) : 0
  const delta = (a: number, b: number) => (b === 0 ? '–' : `${a >= b ? '+' : '−'}${Math.abs(Math.round(((a - b) / b) * 100))} %`)

  const exportCSV = () => {
    downloadCSV(`pocketmanager-rapport-${view === 'month' ? month : year}.csv`, [
      ['Rapport', label],
      [],
      ['Revenus', cur.income],
      ['Dépenses', cur.expense],
      ['Solde de la période', cur.net],
      [],
      ['Dépenses par catégorie', 'Montant (FCFA)'],
      ...out.map((r) => [r.name, r.amount]),
      [],
      ['Revenus par catégorie', 'Montant (FCFA)'],
      ...inc.map((r) => [r.name, r.amount]),
      [],
      ['Mois', 'Revenus', 'Dépenses', 'Solde total en fin de mois'],
      ...series.map((r) => [r.month, r.income, r.expense, balanceAt(user, `${r.month}-31`)]),
    ])
    say('Rapport exporté en CSV.')
  }

  return (
    <>
      <PageHead
        title="Rapports"
        lead={label}
        actions={
          <>
            <Seg label="Rapport" value={view} onChange={(v) => setQuery('/rapports', { vue: v, mois: month })} options={[['month', 'Mensuel'], ['year', 'Annuel']]} />
            <div className="monthnav">
              <button type="button" className="btn btn--ghost btn--sm" onClick={() => setQuery('/rapports', { vue: view, mois: shiftMonth(month, view === 'month' ? -1 : -12) })}>Précédent</button>
              <button type="button" className="btn btn--ghost btn--sm" onClick={() => setQuery('/rapports', { vue: view, mois: shiftMonth(month, view === 'month' ? 1 : 12) })}>Suivant</button>
            </div>
            <button type="button" className="btn btn--quiet" onClick={exportCSV}>Exporter en CSV</button>
            <button type="button" className="btn btn--quiet" onClick={() => print()}>Exporter en PDF</button>
          </>
        }
      />

      <dl className="stats stats--4">
        <div><dt>Revenus</dt><dd className="num">{fmt(cur.income)}</dd><dd className="muted">{delta(cur.income, prev.income)} sur la période précédente</dd></div>
        <div><dt>Dépenses</dt><dd className="num">{fmt(cur.expense)}</dd><dd className="muted">{delta(cur.expense, prev.expense)} sur la période précédente</dd></div>
        <div><dt>Solde de la période</dt><dd className="num">{cur.net < 0 ? '−' : ''}{fmt(Math.abs(cur.net))}</dd><dd className="muted">{cur.income ? `${rate} % des revenus gardés` : 'Aucun revenu sur la période'}</dd></div>
        <div><dt>Solde total en fin de période</dt><dd className="num">{fmt(balanceAt(user, period.to))}</dd><dd className="muted">tous portefeuilles</dd></div>
      </dl>

      <section className="panel"><MonthBars rows={series} title={view === 'month' ? 'Six mois jusqu’à celui-ci' : `Mois par mois, ${year}`} /></section>

      <div className="grid2">
        <section className="panel">
          <h2 className="panel__title">Dépenses par catégorie</h2>
          <CatBars rows={out} total={cur.expense} empty="Aucune dépense sur cette période." />
        </section>
        <section className="panel">
          <h2 className="panel__title">Revenus par catégorie</h2>
          <CatBars rows={inc} total={cur.income} empty="Aucun revenu sur cette période." />
        </section>
      </div>

      <section className="panel">
        <h2 className="panel__title">Historique des soldes</h2>
        <table className="table">
          <thead><tr><th scope="col">Mois</th><th scope="col" className="r">Revenus</th><th scope="col" className="r">Dépenses</th><th scope="col" className="r">Solde total en fin de mois</th></tr></thead>
          <tbody>
            {series.map((r) => (
              <tr key={r.month}><th scope="row">{monthLabel(r.month)}</th><td className="r num">{fmt(r.income)}</td><td className="r num">{fmt(r.expense)}</td><td className="r num">{fmt(balanceAt(user, `${r.month}-31`))}</td></tr>
            ))}
          </tbody>
        </table>
      </section>
    </>
  )
}
