// Données de démonstration : six mois d'un compte exemple, recalculés par rapport à aujourd'hui.
// Les montants sont des exemples ronds, jamais des chiffres réels.

import type { AdminState, Category, Debt, DebtPayment, Goal, GoalMove, Transaction, Transfer, UserState, Wallet } from './types'
import { shiftMonth } from './money'

export const CATEGORIES: Category[] = [
  ['cat-salaire', 'Salaire', 'income'],
  ['cat-commerce', 'Commerce', 'income'],
  ['cat-prestation', 'Prestation', 'income'],
  ['cat-transfert-recu', 'Transfert reçu', 'income'],
  ['cat-emprunt-recu', 'Emprunt reçu', 'income'],
  ['cat-remb-recu', 'Remboursement reçu', 'income'],
  ['cat-autre-revenu', 'Autre revenu', 'income'],
  ['cat-alimentation', 'Alimentation', 'expense'],
  ['cat-transport', 'Transport', 'expense'],
  ['cat-logement', 'Logement', 'expense'],
  ['cat-sante', 'Santé', 'expense'],
  ['cat-education', 'Éducation', 'expense'],
  ['cat-loisirs', 'Loisirs', 'expense'],
  ['cat-factures', 'Factures', 'expense'],
  ['cat-internet', 'Internet et téléphone', 'expense'],
  ['cat-pret-accorde', 'Prêt accordé', 'expense'],
  ['cat-remb-dette', 'Remboursement de dette', 'expense'],
  ['cat-autre-depense', 'Autre dépense', 'expense'],
].map(([id, name, kind]) => ({ id, name, kind: kind as Category['kind'], system: true }))

// Générateur pseudo-aléatoire déterministe : la démo est la même à chaque réinitialisation.
function rng(seed: number) {
  return () => {
    seed = (seed * 1664525 + 1013904223) % 4294967296
    return seed / 4294967296
  }
}

export function seedUser(now = new Date()): UserState {
  const r = rng(237)
  const cur = now.toISOString().slice(0, 7)
  const start = shiftMonth(cur, -5)
  const at = (m: string, day: number, h = 9, min = 0) => {
    const d = new Date(`${m}-${String(day).padStart(2, '0')}T${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}:00`)
    return d > now ? null : d.toISOString()
  }
  const wallets: Wallet[] = [
    { id: 'w-cash', name: 'Espèces', type: 'cash', initial: 20000, createdAt: `${start}-01T08:00:00.000Z` },
    { id: 'w-om', name: 'Orange Money', type: 'orange', initial: 30000, createdAt: `${start}-01T08:00:00.000Z` },
    { id: 'w-momo', name: 'MTN MoMo', type: 'mtn', initial: 5000, createdAt: `${start}-01T08:00:00.000Z` },
    { id: 'w-bank', name: 'Banque', type: 'bank', initial: 80000, createdAt: `${start}-01T08:00:00.000Z` },
  ]
  const tx: Transaction[] = []
  const tr: Transfer[] = []
  let n = 0
  const T = (m: string, day: number, h: number, kind: 'income' | 'expense', amount: number, cat: string, w: string, description: string) => {
    const date = at(m, day, h, Math.floor(r() * 60))
    if (date) tx.push({ id: `t${++n}`, kind, amount, categoryId: cat, walletId: w, date, description, status: 'valid' })
  }
  const X = (m: string, day: number, from: string, to: string, amount: number, note: string) => {
    const date = at(m, day, 10)
    if (date) tr.push({ id: `x${++n}`, fromId: from, toId: to, amount, date, note, status: 'valid' })
  }
  const round = (a: number, b: number, step = 500) => Math.round((a + r() * (b - a)) / step) * step

  for (let i = 0; i < 6; i++) {
    const m = shiftMonth(start, i)
    T(m, 1, 8, 'income', 150000, 'cat-salaire', 'w-bank', 'Salaire du mois')
    X(m, 2, 'w-bank', 'w-om', 40000, 'Recharge Orange Money')
    X(m, 2, 'w-bank', 'w-cash', 45000, 'Retrait au guichet')
    T(m, 3, 11, 'expense', 50000, 'cat-logement', 'w-bank', 'Loyer')
    T(m, 5, 18, 'expense', 12000, 'cat-internet', 'w-om', 'Forfait internet du mois')
    T(m, 10, 12, 'expense', round(7000, 11000), 'cat-factures', 'w-om', 'Facture d’électricité')
    for (const day of [4, 7, 9, 12, 15, 18, 21, 24]) T(m, day, 7, 'expense', round(1000, 2000), 'cat-transport', 'w-cash', 'Moto-taxi')
    for (const day of [6, 11, 16, 20, 25]) T(m, day, 18, 'expense', round(3000, 8000), 'cat-alimentation', 'w-cash', 'Marché')
    for (const day of [8, 14, 22]) T(m, day, 13, 'expense', round(2000, 3000), 'cat-alimentation', 'w-om', 'Déjeuner')
    if (i % 2 === 1) T(m, 17, 16, 'income', 15000, 'cat-commerce', 'w-cash', 'Vente au marché')
    if (i % 3 === 0) T(m, 19, 15, 'expense', round(3000, 6000), 'cat-sante', 'w-om', 'Pharmacie')
    T(m, 23, 20, 'expense', round(3000, 6000), 'cat-loisirs', 'w-momo', 'Sortie entre amis')
    X(m, 13, 'w-cash', 'w-momo', 5000, 'Recharge MoMo')
  }

  const budgets = [shiftMonth(cur, -1), cur].map((month) => ({
    month,
    total: 150000,
    limits: { 'cat-alimentation': 40000, 'cat-transport': 15000, 'cat-logement': 50000, 'cat-internet': 12000, 'cat-factures': 10000, 'cat-loisirs': 6000, 'cat-sante': 5000 },
  }))

  const goals: Goal[] = [
    { id: 'g-pc', title: 'Ordinateur portable', target: 350000, deadline: `${shiftMonth(cur, 8)}-30`, tint: 'thu', createdAt: `${start}-02T08:00:00.000Z` },
    { id: 'g-urgence', title: 'Fonds d’urgence', target: 150000, tint: 'fri', createdAt: `${start}-02T08:00:00.000Z` },
  ]
  const goalMoves: GoalMove[] = [
    { id: 'gm1', goalId: 'g-pc', amount: 25000, date: `${shiftMonth(cur, -2)}-03T09:00:00.000Z` },
    { id: 'gm2', goalId: 'g-urgence', amount: 40000, date: `${shiftMonth(cur, -4)}-03T09:00:00.000Z` },
    { id: 'gm3', goalId: 'g-urgence', amount: 20000, date: `${shiftMonth(cur, -1)}-03T09:00:00.000Z` },
  ]

  const due = new Date(now)
  due.setDate(due.getDate() + 5)
  const debts: Debt[] = [
    { id: 'd-ami', kind: 'receivable', person: 'Un ami', amount: 100000, createdAt: `${shiftMonth(cur, -4)}-06T09:00:00.000Z`, note: 'Prêt pour son loyer' },
    { id: 'd-avance', kind: 'debt', person: 'Avance sur salaire', amount: 40000, createdAt: `${shiftMonth(cur, -1)}-15T09:00:00.000Z`, dueDate: due.toISOString().slice(0, 10) },
    { id: 'd-tontine', kind: 'debt', person: 'Cotisation de tontine', amount: 25000, createdAt: `${shiftMonth(cur, -3)}-01T09:00:00.000Z` },
  ]
  // L'argent prêté à l'ami et l'avance reçue ont bougé à la création.
  tx.push({ id: 'td1', kind: 'expense', amount: 100000, categoryId: 'cat-pret-accorde', walletId: 'w-bank', date: debts[0].createdAt, description: 'Prêt à un ami', status: 'valid' })
  tx.push({ id: 'td2', kind: 'income', amount: 40000, categoryId: 'cat-emprunt-recu', walletId: 'w-bank', date: debts[1].createdAt, description: 'Avance sur salaire', status: 'valid' })
  const payments: DebtPayment[] = []
  const pay = (id: string, debtId: string, amount: number, date: string, walletId: string, kind: 'income' | 'expense', label: string) => {
    tx.push({ id: `tp-${id}`, kind, amount, categoryId: kind === 'income' ? 'cat-remb-recu' : 'cat-remb-dette', walletId, date, description: label, status: 'valid', origin: { type: 'debt', debtId } })
    payments.push({ id, debtId, amount, date, walletId, txId: `tp-${id}` })
  }
  pay('p1', 'd-ami', 30000, `${shiftMonth(cur, -2)}-28T17:00:00.000Z`, 'w-om', 'income', 'Remboursement d’un ami')
  pay('p2', 'd-ami', 20000, `${shiftMonth(cur, -1)}-28T17:00:00.000Z`, 'w-om', 'income', 'Remboursement d’un ami')
  pay('p3', 'd-avance', 10000, `${shiftMonth(cur, -1)}-30T17:00:00.000Z`, 'w-bank', 'expense', 'Remboursement de l’avance')
  pay('p4', 'd-tontine', 25000, `${shiftMonth(cur, -3)}-20T17:00:00.000Z`, 'w-cash', 'expense', 'Cotisation de tontine')

  return {
    version: 1,
    profile: { name: 'Compte exemple', email: 'exemple@exemple.com', currency: 'XAF', theme: 'system', remindEntry: true },
    wallets,
    categories: CATEGORIES,
    transactions: tx.sort((a, b) => b.date.localeCompare(a.date)),
    transfers: tr.sort((a, b) => b.date.localeCompare(a.date)),
    budgets,
    goals,
    goalMoves,
    debts,
    debtPayments: payments,
    readNotifications: [],
  }
}

export function seedAdmin(now = new Date()): AdminState {
  const r = rng(91)
  const day = (back: number) => {
    const d = new Date(now)
    d.setDate(d.getDate() - back)
    return d.toISOString().slice(0, 10)
  }
  const users = Array.from({ length: 36 }, (_, i) => {
    const created = Math.floor(r() * 150)
    const seen = Math.min(created, Math.floor(r() * 20))
    const status: 'active' | 'suspended' | 'unverified' = i % 13 === 5 ? 'suspended' : i % 9 === 3 ? 'unverified' : 'active'
    return {
      id: `u${i + 1}`,
      email: `utilisateur-${String(i + 1).padStart(3, '0')}@exemple.com`,
      createdAt: `${day(created)}T09:00:00.000Z`,
      lastSeen: `${day(seen)}T18:00:00.000Z`,
      status,
      aiToday: status === 'active' ? Math.floor(r() * 12) : 0,
    }
  })
  return {
    users,
    audit: [
      { id: 'a1', at: `${day(0)}T08:12:00.000Z`, actor: 'admin@exemple.com', action: 'Connexion à l’administration', target: 'Session' },
      { id: 'a2', at: `${day(1)}T16:40:00.000Z`, actor: 'admin@exemple.com', action: 'Catégorie système ajoutée', target: 'Internet et téléphone' },
      { id: 'a3', at: `${day(2)}T11:05:00.000Z`, actor: 'admin@exemple.com', action: 'Compte suspendu', target: 'utilisateur-006@exemple.com' },
      { id: 'a4', at: `${day(4)}T09:30:00.000Z`, actor: 'système', action: 'Sauvegarde chiffrée terminée', target: 'Base de données' },
      { id: 'a5', at: `${day(6)}T14:22:00.000Z`, actor: 'admin@exemple.com', action: 'Limite Pocket AI modifiée', target: '20 questions par jour' },
    ],
    config: { aiDailyQuota: 20, thresholds: [75, 90, 100], registrationOpen: true, maintenance: false, aiProvider: 'Modèle open source (à brancher)' },
    aiDaily: Array.from({ length: 14 }, (_, i) => ({ day: day(13 - i), requests: Math.round(40 + r() * 80), errors: Math.round(r() * 4) })),
    signupsDaily: Array.from({ length: 14 }, (_, i) => ({ day: day(13 - i), count: Math.round(r() * 5) })),
  }
}
