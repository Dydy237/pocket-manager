import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
const here = path.dirname(fileURLToPath(import.meta.url))
const C = 0.866, S = 0.5
const f = (n) => +n.toFixed(2)
const col = {
  G: { t: '#7fe0b2', l: '#25a06d', r: '#0e7a52' },
  Gd: { t: '#35c48a', l: '#10905f', r: '#086040' },
  W: { t: '#ffffff', l: '#e3eee7', r: '#c6dacd' },
  M: { t: '#d6f6e6', l: '#a8e4c6', r: '#86cfa9' },
  I: { t: '#3a4b44', l: '#24332c', r: '#17221d' },
  Y: { t: '#ffe28f', l: '#f2b93c', r: '#cf9420' },
}
function scene(w, h, ox, oy, body) {
  const P = (x, y, z) => [ox + (x - y) * C, oy + (x + y) * S - z]
  const pts = (a) => a.map((p) => p.map(f).join(',')).join(' ')
  const poly = (a, fill) => `<polygon points="${pts(a)}" fill="${fill}" stroke="${fill}" stroke-width="0.8" stroke-linejoin="round"/>`
  const box = (x, y, z, bw, d, bh, c) =>
    poly([P(x, y + d, z), P(x + bw, y + d, z), P(x + bw, y + d, z + bh), P(x, y + d, z + bh)], c.l) +
    poly([P(x + bw, y, z), P(x + bw, y + d, z), P(x + bw, y + d, z + bh), P(x + bw, y, z + bh)], c.r) +
    poly([P(x, y, z + bh), P(x + bw, y, z + bh), P(x + bw, y + d, z + bh), P(x, y + d, z + bh)], c.t)
  const tf = (m, x, y, z) => { const [a, b] = P(x, y, z); return `transform="matrix(${m} ${f(a)} ${f(b)})"` }
  const front = (x, y, z) => tf(`${C} ${S} 0 -1`, x, y, z) // u=x, v=up on a plane y=const
  const side = (x, y, z) => tf(`${-C} ${S} 0 -1`, x, y, z) // u=y, v=up on a plane x=const
  const top = (x, y, z) => tf(`${C} ${S} ${-C} ${S}`, x, y, z) // u=x, v=y
  const cyl = (cx, cy, z, r, ch, c) => {
    const [px, py] = P(cx, cy, z + ch), rx = r * 1.2247, ry = r * 0.7071, by = py + ch
    return `<path d="M${f(px - rx)},${f(py)} L${f(px - rx)},${f(by)} A${f(rx)} ${f(ry)} 0 0 0 ${f(px + rx)},${f(by)} L${f(px + rx)},${f(py)} Z" fill="${c.l}" stroke="${c.l}" stroke-width="0.8"/>` +
      `<ellipse cx="${f(px)}" cy="${f(py)}" rx="${f(rx)}" ry="${f(ry)}" fill="${c.t}"/>`
  }
  const shadow = (x, y, z, rx, ry, o = 0.14) => { const [a, b] = P(x, y, z); return `<ellipse cx="${f(a)}" cy="${f(b)}" rx="${rx}" ry="${ry}" fill="#0b3d2b" opacity="${o}" filter="url(#bl)"/>` }
  const sparkle = (x, y, s, c = '#bff0d8') => `<path d="M${x},${y - s} Q${x},${y} ${x + s},${y} Q${x},${y} ${x},${y + s} Q${x},${y} ${x - s},${y} Q${x},${y} ${x},${y - s}Z" fill="${c}"/>`
  const inner = body({ P, box, cyl, front, side, top, shadow, sparkle, poly })
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" fill="none"><defs><filter id="bl" x="-30%" y="-30%" width="160%" height="160%"><feGaussianBlur stdDeviation="6"/></filter></defs>${inner}</svg>`
}
const platform = (k, size, hgt = 14) => k.shadow(size / 2, size / 2 + 20, 0, size * 0.62, size * 0.3, 0.16) + k.box(0, 0, 0, size, size, hgt, col.W) +
  `<g ${k.top(0, 0, hgt)}><rect x="10" y="10" width="${size - 20}" height="${size - 20}" rx="12" fill="#e8f7ef"/></g>`

const scenes = {}
scenes.hero = scene(400, 380, 200, 140, (k) => {
  let s = platform(k, 200, 16)
  const bars = [28, 50, 76, 108], cs = [col.M, col.G, col.G, col.Gd]
  bars.forEach((h, i) => (s += k.box(18 + i * 34, 22, 16, 24, 24, h, cs[i])))
  // phone
  s += k.shadow(90, 112, 16, 40, 14, 0.18)
  s += k.box(58, 94, 16, 58, 14, 112, col.I)
  s += `<g ${k.front(58, 108, 16)}>
    <rect x="3.5" y="3.5" width="51" height="105" rx="8" fill="#fff"/>
    <rect x="19" y="101" width="20" height="3.5" rx="1.75" fill="#24332c"/>
    <rect x="8" y="64" width="42" height="30" rx="6" fill="#0e7a52"/>
    <rect x="13" y="82" width="16" height="3.5" rx="1.7" fill="#fff" opacity=".55"/>
    <rect x="13" y="72" width="26" height="6" rx="3" fill="#fff"/>
    <polyline points="8,40 17,46 25,37 34,48 50,57" stroke="#25a06d" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>
    <circle cx="50" cy="57" r="3" fill="#f2b93c"/>
    <rect x="8" y="16" width="42" height="11" rx="5" fill="#e3eee7"/><circle cx="15" cy="21.5" r="3.5" fill="#25a06d"/>
    <rect x="8" y="30" width="42" height="0.01" />
  </g>`
  // coins
  for (let i = 0; i < 4; i++) s += k.cyl(160, 138, 16 + i * 7, 17, 7, col.Y)
  s += k.cyl(138, 168, 16, 13, 6, col.Y)
  // floating card
  s += k.shadow(34, 150, 16, 42, 16, 0.18)
  s += k.box(8, 118, 74, 66, 42, 6, col.G)
  s += `<g ${k.top(8, 118, 80)}><rect x="8" y="22" width="14" height="10" rx="2.5" fill="#f2b93c"/><rect x="8" y="6" width="30" height="4" rx="2" fill="#fff" opacity=".9"/><rect x="40" y="30" width="18" height="4" rx="2" fill="#fff" opacity=".6"/></g>`
  s += k.sparkle(330, 60, 12) + k.sparkle(70, 80, 8) + k.sparkle(360, 190, 7, '#ffe28f')
  return s
})
scenes.empty = scene(320, 270, 160, 80, (k) => {
  let s = platform(k, 160, 12)
  for (let i = 0; i < 3; i++) s += k.box(22 + i * 3, 20 + i * 2, 12 + i * 6, 92, 70, 5, col.W)
  s += `<g ${k.top(28, 24, 35)}>
    <rect x="8" y="50" width="40" height="5" rx="2.5" fill="#25a06d"/>
    <rect x="8" y="38" width="62" height="4" rx="2" fill="#c6dacd"/><rect x="8" y="28" width="52" height="4" rx="2" fill="#c6dacd"/>
    <rect x="8" y="18" width="56" height="4" rx="2" fill="#c6dacd"/></g>`
  s += k.shadow(115, 108, 12, 30, 12, 0.18)
  s += k.cyl(115, 108, 12, 20, 7, col.Y)
  s += `<g ${k.top(115, 108, 19)}><circle r="12" fill="none" stroke="#cf9420" stroke-width="2.5" stroke-dasharray="4 3.5"/></g>`
  s += k.sparkle(255, 50, 10) + k.sparkle(60, 150, 7, '#ffe28f')
  return s
})
scenes.savings = scene(360, 340, 180, 120, (k) => {
  let s = platform(k, 170, 12)
  s += k.shadow(70, 90, 12, 56, 20, 0.2)
  s += k.box(24, 24, 12, 96, 96, 92, col.G)
  s += `<g ${k.front(24, 120, 12)}>
    <rect x="8" y="8" width="80" height="76" rx="8" fill="#10905f"/>
    <circle cx="48" cy="46" r="26" fill="#d6f6e6"/><circle cx="48" cy="46" r="19" fill="#fff"/>
    <circle cx="48" cy="46" r="5" fill="#0e7a52"/>
    <line x1="48" y1="46" x2="48" y2="63" stroke="#0e7a52" stroke-width="3.5" stroke-linecap="round"/>
    <line x1="48" y1="46" x2="34" y2="38" stroke="#0e7a52" stroke-width="3.5" stroke-linecap="round"/>
    <line x1="48" y1="46" x2="62" y2="38" stroke="#0e7a52" stroke-width="3.5" stroke-linecap="round"/></g>`
  s += `<g ${k.top(24, 24, 104)}><rect x="30" y="42" width="36" height="7" rx="3.5" fill="#086040"/></g>`
  s += k.shadow(72, 72, 104, 22, 9, 0.0)
  s += k.cyl(72, 62, 128, 15, 5, col.Y)
  s += `<g ${k.front(28, 62, 112)}><path d="M0,0" /></g>`
  for (let i = 0; i < 3; i++) s += k.cyl(140, 140, 12 + i * 7, 15, 7, col.Y)
  s += k.cyl(40, 146, 12, 12, 6, col.Y)
  s += k.sparkle(300, 70, 12) + k.sparkle(50, 40, 8, '#ffe28f') + k.sparkle(310, 200, 7)
  return s
})
scenes.budget = scene(360, 300, 180, 92, (k) => {
  let s = platform(k, 170, 12)
  const R = 40, W = 24, circ = 2 * Math.PI * R
  const segs = [[0.52, col.G.t, '#0e7a52'], [0.28, col.Y.t, '#cf9420'], [0.20, col.M.t, '#7fc79f']]
  const ring = (z, top) => {
    let off = 0, g = `<g ${k.top(85, 85, z)}><g transform="rotate(-90)">`
    segs.forEach(([p, t, d]) => { g += `<circle r="${R}" fill="none" stroke="${top ? t : d}" stroke-width="${W}" stroke-dasharray="${f(p * circ - 1.5)} ${f(circ)}" stroke-dashoffset="${f(-off)}"/>`; off += p * circ })
    return g + '</g></g>'
  }
  s += k.shadow(85, 100, 12, 62, 24, 0.2)
  for (let z = 12; z < 26; z += 1) s += ring(z, false)
  s += ring(26, true)
  s += `<g ${k.top(85, 85, 26)}><circle r="19" fill="#fff"/><circle r="19" fill="none" stroke="#e3eee7" stroke-width="2"/></g>`
  s += k.cyl(85, 85, 26, 8, 3, col.Y)
  s += k.box(140, 20, 12, 20, 20, 36, col.G) + k.box(140, 52, 12, 20, 20, 24, col.Y) + k.box(140, 84, 12, 20, 20, 14, col.M)
  s += k.sparkle(300, 60, 11) + k.sparkle(60, 40, 7, '#ffe28f')
  return s
})
const out = path.join(here, 'svg'); fs.mkdirSync(out, { recursive: true })
for (const [n, v] of Object.entries(scenes)) fs.writeFileSync(path.join(out, n + '.svg'), v)
const card = (n, t) => `<figure><div class="p">${scenes[n]}</div><figcaption>${t}</figcaption></figure>`
fs.writeFileSync(path.join(here, 'planche.html'), `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Planche illustrations 2.5D</title><style>
body{margin:0;padding:32px;background:#fbfdfb;font-family:system-ui,sans-serif;color:#17221d}h1{font-size:20px;margin:0 0 20px}
.g{display:grid;grid-template-columns:repeat(auto-fit,minmax(300px,1fr));gap:20px}
figure{margin:0;background:linear-gradient(160deg,#eefaf3,#fff);border:1px solid #d9e8df;border-radius:20px;padding:16px}
.p svg{width:100%;height:auto;display:block}figcaption{font-size:13px;color:#4a5d54;margin-top:8px}
</style><h1>Pocket Manager : planche d'essai 2.5D</h1><div class="g">${card('hero', 'Accueil, hero')}${card('empty', 'Dashboard, aucune transaction')}${card('savings', 'Dashboard, épargne')}${card('budget', 'Dashboard, budgets')}</div>`)
console.log('ok')
