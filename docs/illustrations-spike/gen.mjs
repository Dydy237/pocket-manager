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
// ---- Scènes animées : dette (rouge) et sans dette (vert) ----
col.R = { t: '#ff9d92', l: '#e24a3d', r: '#a52b23' }
col.Rd = { t: '#f2705f', l: '#c4372c', r: '#8a211b' }
col.K = { t: '#d8c5c2', l: '#b59b97', r: '#977d79' }
const ANIM = `<style>
.bob{animation:bob 3.2s ease-in-out infinite}@keyframes bob{50%{transform:translateY(-7px)}}
.press{animation:press 2.6s ease-in-out infinite}@keyframes press{50%{transform:translateY(5px)}}
.pulse{transform-box:fill-box;transform-origin:center;animation:pulse 1.3s ease-in-out infinite}@keyframes pulse{50%{transform:scale(1.18)}}
.rain{animation:rain 1.1s linear infinite}@keyframes rain{0%{transform:translateY(-4px);opacity:0}25%{opacity:1}100%{transform:translateY(22px);opacity:0}}
.leave{animation:leave 3s ease-in infinite}@keyframes leave{0%{transform:translate(0,0);opacity:1}100%{transform:translate(26px,-34px);opacity:0}}
.conf{animation:conf 3.4s linear infinite}@keyframes conf{0%{transform:translateY(-20px) rotate(0);opacity:0}15%{opacity:1}100%{transform:translateY(190px) rotate(300deg);opacity:0}}
.fly{animation:fly 3.6s ease-in infinite}@keyframes fly{0%{transform:translate(0,0);opacity:0}15%{opacity:1}80%{opacity:1}100%{transform:translate(var(--dx),var(--dy));opacity:0}}
.tw{animation:tw 2s ease-in-out infinite}@keyframes tw{50%{opacity:.25}}
.shake{transform-box:fill-box;transform-origin:center bottom;animation:shake 2.8s ease-in-out infinite}@keyframes shake{0%,100%{transform:rotate(-2deg)}50%{transform:rotate(2deg)}}
@media (prefers-reduced-motion:reduce){*{animation:none!important}}
</style>`
const withAnim = (svg) => svg.replace('<defs>', '<defs>' + ANIM)
const platformTint = (k, size, hgt, tile) => k.shadow(size / 2, size / 2 + 20, 0, size * 0.62, size * 0.3, 0.16) + k.box(0, 0, 0, size, size, hgt, col.W) +
  `<g ${k.top(0, 0, hgt)}><rect x="10" y="10" width="${size - 20}" height="${size - 20}" rx="12" fill="${tile}"/></g>`

scenes.debt = withAnim(scene(360, 340, 180, 120, (k) => {
  let s = platformTint(k, 170, 12, '#fde6e2')
  s += k.shadow(60, 70, 12, 50, 18, 0.22)
  s += k.box(30, 34, 12, 80, 80, 26, col.Rd)
  s += k.box(36, 40, 38, 68, 68, 24, col.R)
  s += `<g class="press">` + k.box(42, 46, 62, 56, 56, 22, col.Rd) +
    `<g ${k.top(42, 46, 84)}><rect x="16" y="26" width="24" height="5" rx="2.5" fill="#fff"/></g></g>`
  // pièces qui s'en vont
  for (let i = 0; i < 3; i++) s += `<g class="leave" style="animation-delay:${i * 1}s">` + k.cyl(132 + i * 6, 128 - i * 4, 14, 13, 5, col.Y) + '</g>'
  s += k.cyl(40, 140, 12, 12, 5, col.Y)
  // nuage + pluie
  const [cx, cy] = k.P(60, 60, 168)
  s += `<g class="bob"><g fill="${col.K.l}"><ellipse cx="${cx - 26}" cy="${cy + 6}" rx="26" ry="16"/><ellipse cx="${cx + 22}" cy="${cy + 8}" rx="30" ry="17"/><ellipse cx="${cx}" cy="${cy - 8}" rx="28" ry="20"/></g><g fill="${col.K.t}"><ellipse cx="${cx - 4}" cy="${cy - 14}" rx="18" ry="9"/></g></g>`
  for (let i = 0; i < 5; i++) s += `<line class="rain" style="animation-delay:${i * 0.22}s" x1="${cx - 30 + i * 15}" y1="${cy + 26}" x2="${cx - 33 + i * 15}" y2="${cy + 38}" stroke="#7aa7d6" stroke-width="3" stroke-linecap="round"/>`
  // alerte
  const [ax, ay] = k.P(150, 30, 120)
  s += `<g class="pulse"><path d="M${ax},${ay - 22} L${ax + 22},${ay + 16} L${ax - 22},${ay + 16} Z" fill="#e24a3d" stroke="#e24a3d" stroke-width="6" stroke-linejoin="round"/><rect x="${ax - 2.5}" y="${ay - 8}" width="5" height="14" rx="2.5" fill="#fff"/><circle cx="${ax}" cy="${ay + 10}" r="2.8" fill="#fff"/></g>`
  return s
}))

scenes.debtfree = withAnim(scene(360, 340, 180, 120, (k) => {
  let s = platformTint(k, 170, 12, '#e3f7ec')
  s += k.shadow(70, 90, 12, 56, 20, 0.2)
  for (let i = 0; i < 5; i++) s += k.cyl(55, 55, 12 + i * 7, 22, 7, col.Y)
  s += k.shadow(120, 60, 12, 30, 10, 0.2)
  s += `<g class="bob">` + k.box(96, 30, 22, 50, 50, 50, col.G) +
    `<g ${k.front(96, 80, 22)}><circle cx="25" cy="25" r="17" fill="#fff"/><polyline points="16,24 23,17 35,33" stroke="#0e7a52" stroke-width="5" stroke-linecap="round" stroke-linejoin="round" fill="none"/></g></g>`
  // ballons
  const [bx, by] = k.P(30, 120, 100)
  const ball = (x, y, c, d) => `<g class="bob" style="animation-delay:${d}s"><line x1="${x}" y1="${y + 26}" x2="${x + 4}" y2="${y + 70}" stroke="#86cfa9" stroke-width="2"/><ellipse cx="${x}" cy="${y}" rx="18" ry="23" fill="${c}"/><ellipse cx="${x - 6}" cy="${y - 8}" rx="5" ry="8" fill="#fff" opacity=".4"/></g>`
  s += ball(bx - 10, by - 40, '#f2b93c', 0) + ball(bx + 28, by - 20, '#35c48a', 0.8) + ball(bx - 44, by - 10, '#7fe0b2', 1.6)
  // confettis
  const cc = ['#f2b93c', '#35c48a', '#ff9d92', '#7fe0b2']
  for (let i = 0; i < 8; i++) s += `<rect class="conf" style="animation-delay:${i * 0.42}s" x="${60 + i * 32}" y="${10 + (i % 3) * 12}" width="7" height="11" rx="2" fill="${cc[i % 4]}"/>`
  s += `<g class="tw">` + k.sparkle(300, 70, 12) + `</g><g class="tw" style="animation-delay:.7s">` + k.sparkle(60, 60, 8, '#ffe28f') + '</g>'
  return s
}))

// ---- Tontine : un cercle d'épargne, les cotisations rejoignent la cagnotte, chacun son tour ----
scenes.tontine = withAnim(scene(360, 330, 180, 110, (k) => {
  let s = platformTint(k, 170, 12, '#e3f7ec')
  const [cx0, cy0] = k.P(85, 85, 12)
  s += `<g ${k.top(85, 85, 12)}><circle r="58" fill="none" stroke="#86cfa9" stroke-width="3" stroke-dasharray="7 7"><animate attributeName="stroke-dashoffset" from="0" to="-56" dur="4s" repeatCount="indefinite"/></circle></g>`
  s += k.shadow(85, 100, 12, 40, 14, 0.2)
  // cagnotte au centre
  for (let i = 0; i < 3; i++) s += k.cyl(85, 85, 12 + i * 8, 22, 8, col.Y)
  s += k.cyl(85, 85, 36, 22, 3, col.G)
  s += `<g ${k.top(85, 85, 39)}><rect x="-9" y="-2.5" width="18" height="5" rx="2.5" fill="#086040"/></g>`
  // quatre membres autour
  const pos = [[85, 27], [143, 85], [85, 143], [27, 85]], cs = [col.G, col.Gd, col.M, col.G]
  const [tx, ty] = k.P(85, 85, 52)
  pos.forEach(([x, y], i) => {
    const [px, py] = k.P(x, y, 12 + 26)
    s += k.shadow(x, y + 6, 12, 14, 6, 0.2)
    s += k.cyl(x, y, 12, 9, 22, cs[i])
    s += `<ellipse cx="${f(px)}" cy="${f(py - 6)}" rx="9.5" ry="9.5" fill="#f6d6b8"/><ellipse cx="${f(px - 3)}" cy="${f(py - 9)}" rx="3" ry="2.5" fill="#fff" opacity=".45"/>`
    const [sx, sy] = k.P(x, y, 44)
    s += `<g class="fly" style="--dx:${f(tx - sx)}px;--dy:${f(ty - sy)}px;animation-delay:${i * 0.9}s"><ellipse cx="${f(sx)}" cy="${f(sy)}" rx="7" ry="7" fill="#f2b93c" stroke="#cf9420" stroke-width="2"/></g>`
  })
  // le membre qui reçoit ce tour : couronne + pièce
  const [kx, ky] = k.P(143, 85, 74)
  s += `<g class="bob"><path d="M${f(kx - 10)},${f(ky + 6)} L${f(kx - 10)},${f(ky - 6)} L${f(kx - 5)},${f(ky)} L${f(kx)},${f(ky - 9)} L${f(kx + 5)},${f(ky)} L${f(kx + 10)},${f(ky - 6)} L${f(kx + 10)},${f(ky + 6)} Z" fill="#f2b93c" stroke="#cf9420" stroke-width="2" stroke-linejoin="round"/></g>`
  s += `<g class="tw">` + k.sparkle(310, 60, 12) + `</g><g class="tw" style="animation-delay:.8s">` + k.sparkle(50, 50, 8, '#ffe28f') + '</g>'
  return s
}))

const out = path.join(here, 'svg'); fs.mkdirSync(out, { recursive: true })
for (const [n, v] of Object.entries(scenes)) fs.writeFileSync(path.join(out, n + '.svg'), v)
const card = (n, t) => `<figure><div class="p">${scenes[n]}</div><figcaption>${t}</figcaption></figure>`
fs.writeFileSync(path.join(here, 'planche.html'), `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Planche illustrations 2.5D</title><style>
body{margin:0;padding:32px;background:#fbfdfb;font-family:system-ui,sans-serif;color:#17221d}h1{font-size:20px;margin:0 0 20px}
.g{display:grid;grid-template-columns:repeat(auto-fit,minmax(300px,1fr));gap:20px}
figure{margin:0;background:linear-gradient(160deg,#eefaf3,#fff);border:1px solid #d9e8df;border-radius:20px;padding:16px}
.p svg{width:100%;height:auto;display:block}figcaption{font-size:13px;color:#4a5d54;margin-top:8px}
</style><h1>Pocket Manager : planche d'essai 2.5D</h1><div class="g">${card('hero', 'Accueil, hero')}${card('empty', 'Dashboard, aucune transaction')}${card('savings', 'Dashboard, épargne')}${card('budget', 'Dashboard, budgets')}${card('debt', 'Dettes, animée (rouge)')}${card('debtfree', 'Dettes, sans dette (animée)')}</div>`)
console.log('ok')
