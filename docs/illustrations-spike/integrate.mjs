import fs from 'node:fs'
const rd = (p) => fs.readFileSync(p, 'utf8'), wr = (p, s) => fs.writeFileSync(p, s)
for (const f of ['index.html', 'en/index.html']) {
  let s = rd(f)
  const m = /(<p class="terms">[^<]*<\/p>\r?\n)(\s*<\/div>)/.exec(s)
  const nl = s.includes('\r\n') ? '\r\n' : '\n'
  s = s.slice(0, m.index + m[1].length) + '            <img class="hero__art" src="/illus/hero.svg" alt="" width="400" height="380" decoding="async" />' + nl + s.slice(m.index + m[1].length)
  s = s.replace(/<div class="container close__in">(\r?\n)/, `<div class="container close__in">$1          <img class="close__art" src="/illus/savings.svg" alt="" width="360" height="340" loading="lazy" decoding="async" />$1`)
  wr(f, s)
}
let p = 'src/app/ui.tsx', s = rd(p)
s = s.replace(/export function Empty\(\{ title, text, action \}: \{ title: string; text: string; action\?: ReactNode \}\) \{(\r?\n)  return \((\r?\n)    <div className="empty">(\r?\n)/,
  `export function Empty({ title, text, action, art }: { title: string; text: string; action?: ReactNode; art?: 'empty' | 'savings' | 'budget' | 'hero' }) {$1  return ($2    <div className="empty">$3      {art && <img className="empty__art" src={\`/illus/\${art}.svg\`} alt="" width="320" height="270" loading="lazy" decoding="async" />}$3`)
wr(p, s)
for (const [f, a] of [['Budgets', 'budget'], ['Savings', 'savings'], ['Debts', 'empty'], ['Transactions', 'empty']]) {
  p = `src/app/user/${f}.tsx`; s = rd(p)
  s = s.includes('<Empty title=') ? s.replace('<Empty title=', `<Empty art="${a}" title=`) : s.replace(/<Empty(\r?\n)(\s*)title=/, `<Empty$1$2art="${a}"$1$2title=`)
  wr(p, s)
}
p = 'src/app/user/Dashboard.tsx'; s = rd(p)
s = s.replace(/(<section className="hero-balance" aria-label="Solde">)(\r?\n)/, `$1$2        <img className="hero-balance__art" src="/illus/savings.svg" alt="" width="360" height="340" decoding="async" />$2`)
s = s.replace(/(<div className="welcome">)(\r?\n)/, `$1$2      <img className="welcome__art" src="/illus/hero.svg" alt="" width="400" height="380" decoding="async" />$2`)
wr(p, s)
