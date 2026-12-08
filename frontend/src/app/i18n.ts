// Langue de l'application. Le code est écrit en français ; pour un compte en anglais, un traducteur suit l'écran
// et remplace chaque texte (et les attributs lisibles : placeholder, aria-label, title, alt) par sa version anglaise.
// Il traduit aussi les messages renvoyés par le serveur, qui arrivent en français.
// Un texte absent du dictionnaire reste en français : rien ne casse, il manque seulement une traduction.
import { DICT, PATTERNS } from './i18n-en'

export type Lang = 'fr' | 'en'
let lang: Lang = 'fr'
let observer: MutationObserver | null = null

export const currentLang = (): Lang => lang
export const locale = () => (lang === 'en' ? 'en-GB' : 'fr-FR')

const norm = (s: string) => s.replace(/[  ]/g, ' ').replace(/\s+/g, ' ').trim()

/** Traduit une chaîne française complète, ou la rend telle quelle. */
export function tr(fr: string): string {
  if (lang !== 'en') return fr
  const key = norm(fr)
  if (!key) return fr
  const hit = DICT[key]
  if (hit !== undefined) return keepSpaces(fr, hit)
  for (const [re, fn] of PATTERNS) {
    const m = key.match(re)
    if (m) return keepSpaces(fr, fn(m))
  }
  return fr
}

const keepSpaces = (orig: string, out: string) => {
  const lead = /^\s/.test(orig) ? ' ' : ''
  const trail = /\s$/.test(orig) ? ' ' : ''
  return lead + out + trail
}

const ATTRS = ['placeholder', 'aria-label', 'title', 'alt']
const SKIP = new Set(['SCRIPT', 'STYLE', 'TEXTAREA', 'CODE'])

function translateNode(n: Node) {
  if (n.nodeType === Node.TEXT_NODE) {
    const p = n.parentElement
    if (!p || SKIP.has(p.tagName) || p.closest('[data-no-tr]')) return
    const v = n.nodeValue ?? ''
    if (!/[A-Za-zÀ-ÿ]/.test(v)) return
    const t = tr(v)
    if (t !== v) n.nodeValue = t
    return
  }
  if (n.nodeType !== Node.ELEMENT_NODE) return
  const el = n as Element
  if (el.tagName === 'SCRIPT' || el.tagName === 'STYLE' || el.closest('[data-no-tr]')) return
  for (const a of ATTRS) {
    const v = el.getAttribute(a)
    if (v) {
      const t = tr(v)
      if (t !== v) el.setAttribute(a, t)
    }
  }
  if (!SKIP.has(el.tagName)) el.childNodes.forEach(translateNode) // le contenu d'une zone de saisie appartient à la personne
}

function start() {
  translateNode(document.body)
  document.title = tr(document.title)
  observer = new MutationObserver((records) => {
    for (const r of records) {
      if (r.type === 'characterData') translateNode(r.target)
      else if (r.type === 'attributes') translateNode(r.target)
      else r.addedNodes.forEach(translateNode)
    }
    const t = tr(document.title)
    if (t !== document.title) document.title = t
  })
  observer.observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ATTRS })
  observer.observe(document.head, { subtree: true, childList: true, characterData: true })
}

/** Appelée au chargement du compte. Passer de l'anglais au français recharge la page (textes d'origine). */
export function setLanguage(next: Lang) {
  if (next === lang) return
  const was = lang
  lang = next
  document.documentElement.lang = next
  if (next === 'en') start()
  else if (was === 'en') {
    observer?.disconnect()
    location.reload()
  }
}
