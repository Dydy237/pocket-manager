// Assemble les pages intérieures : en-tête et pied de page partagés + corps propre à chaque page.
// Usage : node src/pages/build-pages.mjs  (depuis frontend/)
import { readFileSync, writeFileSync } from 'node:fs'
const dir = new URL('./', import.meta.url)
const head = readFileSync(new URL('partials/head.html', dir), 'utf8')
const foot = readFileSync(new URL('partials/foot.html', dir), 'utf8')
const pages = JSON.parse(readFileSync(new URL('pages.json', dir), 'utf8'))
for (const p of pages) {
  const body = readFileSync(new URL(`bodies/${p.slug}.html`, dir), 'utf8')
  const top = head
    .replaceAll('{{TITLE}}', p.title)
    .replaceAll('{{DESC}}', p.desc)
    .replaceAll('{{SLUG}}', p.slug)
    .replace(`<a href="/${p.slug}.html">`, `<a href="/${p.slug}.html" aria-current="page">`)
  const bottom = foot.replace('{{SCRIPTS}}', (p.scripts ?? []).map((s) => `    <script type="module" src="${s}"></script>\n`).join(''))
  writeFileSync(new URL(`../../${p.slug}.html`, dir), `${top}\n    <main id="main">\n${body}\n${bottom}`)
  console.log('écrit', `${p.slug}.html`)
}
