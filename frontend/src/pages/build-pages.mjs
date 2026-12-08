// Assemble les pages intérieures : en-tête et pied de page partagés + corps propre à chaque page,
// en français (racine du site) et en anglais (/en/).
// Usage : node src/pages/build-pages.mjs  (depuis frontend/)
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
const dir = new URL('./', import.meta.url)
const read = (p) => readFileSync(new URL(p, dir), 'utf8')

const locales = [
  { pages: 'pages.json', head: 'partials/head.html', foot: 'partials/foot.html', bodies: 'bodies/', out: '../../', prefix: '/', alt: (p) => ({ FR: `/${p.slug}.html`, EN: p.en }) },
  { pages: 'pages.en.json', head: 'partials/head.en.html', foot: 'partials/foot.en.html', bodies: 'bodies/en/', out: '../../en/', prefix: '/en/', alt: (p) => ({ FR: p.fr, EN: `/en/${p.slug}.html` }) },
]

for (const loc of locales) {
  const head = read(loc.head)
  const foot = read(loc.foot)
  mkdirSync(new URL(loc.out, dir), { recursive: true })
  for (const p of JSON.parse(read(loc.pages))) {
    const body = read(`${loc.bodies}${p.slug}.html`)
    const { FR, EN } = loc.alt(p)
    const fill = (s) => s.replaceAll('{{TITLE}}', p.title).replaceAll('{{DESC}}', p.desc).replaceAll('{{SLUG}}', p.slug).replaceAll('{{FR}}', FR).replaceAll('{{EN}}', EN)
    const top = fill(head).replace(`<a href="${loc.prefix}${p.slug}.html">`, `<a href="${loc.prefix}${p.slug}.html" aria-current="page">`)
    const bottom = fill(foot).replace('{{SCRIPTS}}', (p.scripts ?? []).map((s) => `    <script type="module" src="${s}"></script>\n`).join(''))
    writeFileSync(new URL(`${loc.out}${p.slug}.html`, dir), `${top}\n    <main id="main">\n${body}\n${bottom}`)
    console.log('écrit', `${loc.prefix}${p.slug}.html`)
  }
}
