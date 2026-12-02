// Graphiques en SVG, sans bibliothèque. Deux séries au plus (revenus en vert, dépenses en ocre),
// palette validée pour le daltonisme ; chaque graphique a sa légende, ses étiquettes et une vue en tableau.
import { useState } from 'react'
import { fmt, monthShort } from './money'

type Row = { month: string; income: number; expense: number }

export function MonthBars({ rows, title }: { rows: Row[]; title: string }) {
  const [hover, setHover] = useState<number | null>(null)
  const [table, setTable] = useState(false)
  const max = Math.max(1, ...rows.flatMap((r) => [r.income, r.expense]))
  const W = 640
  const H = 220
  const pad = { t: 16, b: 28, l: 8, r: 8 }
  const band = (W - pad.l - pad.r) / rows.length
  const bw = Math.min(22, band / 3.2)
  const y = (v: number) => pad.t + (H - pad.t - pad.b) * (1 - v / max)
  const base = H - pad.b
  const bar = (x: number, v: number) => {
    const top = y(v)
    const h = Math.max(0, base - top)
    const r = Math.min(4, h)
    // extrémité arrondie de 4 px, base posée sur l'axe
    return `M${x},${base} V${top + r} Q${x},${top} ${x + r},${top} H${x + bw - r} Q${x + bw},${top} ${x + bw},${top + r} V${base} Z`
  }
  return (
    <figure className="chart">
      <div className="chart__head">
        <figcaption>{title}</figcaption>
        <ul className="legend">
          <li><span className="key key--in" />Revenus</li>
          <li><span className="key key--out" />Dépenses</li>
        </ul>
        <button type="button" className="btn btn--ghost btn--sm" aria-pressed={table} onClick={() => setTable((t) => !t)}>
          {table ? 'Voir le graphique' : 'Voir en tableau'}
        </button>
      </div>
      {table ? (
        <table className="table">
          <thead><tr><th scope="col">Mois</th><th scope="col" className="r">Revenus</th><th scope="col" className="r">Dépenses</th><th scope="col" className="r">Solde du mois</th></tr></thead>
          <tbody>{rows.map((r) => <tr key={r.month}><th scope="row">{monthShort(r.month)}</th><td className="r num">{fmt(r.income)}</td><td className="r num">{fmt(r.expense)}</td><td className="r num">{fmt(r.income - r.expense)}</td></tr>)}</tbody>
        </table>
      ) : (
        <div className="chart__plot">
          <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`${title} : ${rows.map((r) => `${monthShort(r.month)}, revenus ${fmt(r.income)}, dépenses ${fmt(r.expense)}`).join(' ; ')}`}>
            {[0.5, 1].map((g) => <line key={g} className="grid" x1={pad.l} x2={W - pad.r} y1={y(max * g)} y2={y(max * g)} />)}
            <line className="axis" x1={pad.l} x2={W - pad.r} y1={base} y2={base} />
            {rows.map((r, i) => {
              const cx = pad.l + band * i + band / 2
              return (
                <g key={r.month} onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)}>
                  <rect className="hit" x={pad.l + band * i} y={pad.t} width={band} height={H - pad.t} />
                  <path className="mark mark--in" d={bar(cx - bw - 1, r.income)} />
                  <path className="mark mark--out" d={bar(cx + 1, r.expense)} />
                  <text className="tick" x={cx} y={H - 8} textAnchor="middle">{monthShort(r.month)}</text>
                </g>
              )
            })}
          </svg>
          {hover !== null && (
            <div className="tip" style={{ left: `${((hover + 0.5) / rows.length) * 100}%` }}>
              <p className="tip__t">{monthShort(rows[hover].month)}</p>
              <p><span className="key key--in" />Revenus <b className="num">{fmt(rows[hover].income)}</b></p>
              <p><span className="key key--out" />Dépenses <b className="num">{fmt(rows[hover].expense)}</b></p>
            </div>
          )}
        </div>
      )}
    </figure>
  )
}

/** Une seule série : barres horizontales triées, valeur écrite au bout. */
export function CatBars({ rows, total, empty }: { rows: { name: string; amount: number }[]; total: number; empty: string }) {
  if (!rows.length) return <p className="muted">{empty}</p>
  const max = Math.max(...rows.map((r) => r.amount))
  return (
    <ul className="catbars">
      {rows.map((r) => (
        <li key={r.name}>
          <span className="catbars__name">{r.name}</span>
          <span className="catbars__track" aria-hidden="true"><span style={{ transform: `scaleX(${r.amount / max})` }} /></span>
          <span className="catbars__val num">{fmt(r.amount)}</span>
          <span className="catbars__pct">{total ? Math.round((r.amount / total) * 100) : 0}&nbsp;%</span>
        </li>
      ))}
    </ul>
  )
}
