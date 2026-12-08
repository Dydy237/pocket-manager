// Formats et petites aides. Les dates suivent la langue du compte (fr-FR ou en-GB) ; les montants gardent l'espace FCFA.
import { locale } from './i18n'

const nf = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 0 })
const nbsp = (s: string) => s.replace(/[  ]/g, ' ')

export const unitOf = (c: string) => (c === 'XAF' || c === 'XOF' ? 'FCFA' : c)
export const fmt = (n: number) => nbsp(nf.format(Math.round(n)))
export const money = (n: number, c = 'XAF') => `${fmt(n)} ${unitOf(c)}`
export const signed = (n: number, kind: 'income' | 'expense') => `${kind === 'income' ? '+' : '−'}${fmt(n)}`

/** Lit un montant saisi : chiffres seulement, entier positif, ou null. */
export function parseAmount(raw: string): number | null {
  const clean = raw.replace(/[\s  ]/g, '').replace(',', '.')
  if (!/^\d+(\.\d+)?$/.test(clean)) return null
  const n = Math.round(Number(clean))
  return Number.isFinite(n) && n > 0 ? n : null
}

const cache = new Map<string, Intl.DateTimeFormat>()
const fmtOf = (key: string, opts: Intl.DateTimeFormatOptions) => {
  const k = `${locale()}|${key}`
  let f = cache.get(k)
  if (!f) cache.set(k, (f = new Intl.DateTimeFormat(locale(), opts)))
  return f
}

export const dateShort = (iso: string) => fmtOf('ds', { day: 'numeric', month: 'short' }).format(new Date(iso))
export const dateLong = (iso: string) => fmtOf('dl', { day: 'numeric', month: 'long', year: 'numeric' }).format(new Date(iso))
export const time = (iso: string) => fmtOf('t', { hour: '2-digit', minute: '2-digit' }).format(new Date(iso))
export const monthLabel = (m: string) => {
  const s = fmtOf('ml', { month: 'long', year: 'numeric' }).format(new Date(`${m}-01T12:00:00`))
  return s.charAt(0).toUpperCase() + s.slice(1)
}
export const monthShort = (m: string) => fmtOf('ms', { month: 'short' }).format(new Date(`${m}-01T12:00:00`)).replace('.', '')

export const monthOf = (iso: string) => iso.slice(0, 7)
export const thisMonth = () => new Date().toISOString().slice(0, 7)
export const today = () => new Date().toISOString().slice(0, 10)
export const shiftMonth = (m: string, by: number) => {
  const d = new Date(`${m}-01T12:00:00`)
  d.setMonth(d.getMonth() + by)
  return d.toISOString().slice(0, 7)
}
/** Valeur pour un <input type="datetime-local"> */
export const toLocalInput = (iso: string) => {
  const d = new Date(iso)
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`
}

export const uid = () => (crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(16).slice(2)}`)

export function downloadCSV(name: string, rows: (string | number)[][]) {
  const esc = (v: string | number) => {
    let s = String(v)
    // Injection de formule : un texte saisi commençant par = + - @ serait exécuté par Excel. On le neutralise.
    if (typeof v === 'string' && /^[=+\-@\t\r]/.test(s)) s = `'${s}`
    return /[";\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
  }
  // Point-virgule et BOM : s'ouvre correctement dans Excel en français.
  const csv = '﻿' + rows.map((r) => r.map(esc).join(';')).join('\r\n')
  const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }))
  const a = Object.assign(document.createElement('a'), { href: url, download: name })
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
