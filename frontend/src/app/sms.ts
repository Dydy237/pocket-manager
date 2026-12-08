// Lecture d'un SMS Orange Money ou MTN MoMo collé par l'utilisateur, entièrement dans le téléphone :
// rien n'est envoyé au serveur. Le résultat ne fait que pré-remplir le formulaire, que la personne vérifie.

export interface SmsGuess {
  provider: 'orange' | 'mtn' | null
  kind: 'income' | 'expense'
  amount: number
  fee: number
  counterparty: string
  date: string | null // ISO, si le SMS en contient une
}

const num = (s: string) => Number(s.replace(/[\s .  ]/g, '').replace(/,\d{1,2}$/, '').replace(/,/g, ''))
const AMOUNT = String.raw`(\d{1,3}(?:[\s.,  ]\d{3})+|\d+)(?:[.,]\d{1,2})?\s*(?:F\s?CFA|FCFA|XAF|F\b|frs?\b)`

export function parseSms(raw: string): SmsGuess | null {
  const text = raw.replace(/\s+/g, ' ').trim()
  if (text.length < 10) return null
  const low = text.toLowerCase()
  const provider = /orange|\bom\b|orangemoney/.test(low) ? 'orange' : /mtn|momo|mobile money|y.ello/.test(low) ? 'mtn' : null

  // Les montants, dans l'ordre ; on écarte le solde et les frais pour trouver le montant de l'opération.
  const all = [...text.matchAll(new RegExp(AMOUNT, 'gi'))].map((m) => ({ value: num(m[1]), at: m.index ?? 0 }))
  if (!all.length) return null
  const near = (at: number, words: RegExp) => words.test(low.slice(Math.max(0, at - 28), at))
  const fee = all.find((a) => near(a.at, /frais|fee|commission|taxe/))?.value ?? 0
  const main = all.find((a) => !near(a.at, /solde|balance|frais|fee|commission|taxe/))
  if (!main || !main.value) return null

  const income = /re[çc]u|received|r[ée]ception|d[ée]p[ôo]t|depot|cr[ée]dit[ée]|vous avez re/.test(low) && !/retrait|paiement|payment|transfert (de|vers)|envoy|sent|achat/.test(low.split(/re[çc]u|received/)[0] ?? '')
  const kind: 'income' | 'expense' = income ? 'income' : 'expense'

  // Nom ou numéro de l'autre personne : « de JEAN (2376…) », « à / vers MARIE », « from … », « to … ».
  const who = text.match(income ? /(?:\bde\b|\bfrom\b|\bpar\b)\s+([A-ZÀ-Ý][\wÀ-ÿ' .-]{1,40}?|\+?\d{8,13}(?:\s+[A-ZÀ-Ý][A-ZÀ-Ý' -]{1,30}?)?)(?=\s*(?:\(|,|\.|\s(?:le|au|sur|à|a|est|Nouveau|New|ID|Ref|Trans)\b|$))/i : /(?:\bà\b|\ba\b|\bvers\b|\bto\b|\bchez\b)\s+([A-ZÀ-Ý][\wÀ-ÿ' .-]{1,40}?|\+?\d{8,13}(?:\s+[A-ZÀ-Ý][A-ZÀ-Ý' -]{1,30}?)?)(?=\s*(?:\(|,|\.|\s(?:le|au|sur|est|Nouveau|New|ID|Ref|Trans|effectu\w*|r[ée]ussi\w*)\b|$))/i)
  const counterparty = (who?.[1] ?? '').trim().slice(0, 40)

  // Date : 08/12/2026 14:32 ou 2026-12-08 14:32:10.
  let date: string | null = null
  const d1 = text.match(/(\d{2})[/-](\d{2})[/-](\d{4})(?:\D{1,3}(\d{2}):(\d{2}))?/)
  const d2 = text.match(/(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2}))?/)
  const mk = (y: string, m: string, d: string, h = '12', mi = '00') => {
    const v = new Date(Number(y), Number(m) - 1, Number(d), Number(h), Number(mi))
    return Number.isNaN(v.getTime()) || v.getTime() > Date.now() + 864e5 ? null : v.toISOString()
  }
  if (d2) date = mk(d2[1], d2[2], d2[3], d2[4], d2[5])
  else if (d1) date = mk(d1[3], d1[2], d1[1], d1[4], d1[5])

  return { provider, kind, amount: Math.round(main.value), fee: Math.round(fee), counterparty, date }
}
