// Moteur financier : règles métier et calculs, en fonctions pures.
// Chaque commande valide ses entrées et renvoie un nouvel état, ou lève une RuleError
// avec un message lisible. Aucun solde n'est stocké : tout se recalcule à partir
// du solde initial, des transactions et des transferts (une seule source de vérité).
// Côté serveur, ces mêmes règles vivront dans les services Django, dans des transactions SQL atomiques.

import type { Budget, Category, Debt, Goal, ID, Transaction, Transfer, UserState, Wallet } from './types'
import { fmt, monthOf, uid } from './money'

export class RuleError extends Error {}
const fail = (msg: string): never => {
  throw new RuleError(msg)
}

const valid = <T extends { status: string }>(x: T) => x.status === 'valid'
const posInt = (n: number, what = 'Le montant') => {
  if (!Number.isInteger(n) || n <= 0) fail(`${what} doit être un nombre entier positif.`)
}

// ---------------------------------------------------------------- Soldes

export function balanceOf(s: UserState, walletId: ID): number {
  const w = s.wallets.find((x) => x.id === walletId)
  if (!w) return 0
  let b = w.initial
  for (const t of s.transactions) if (valid(t) && t.walletId === walletId) b += t.kind === 'income' ? t.amount : -t.amount
  for (const t of s.transfers) {
    if (!valid(t)) continue
    if (t.fromId === walletId) b -= t.amount
    if (t.toId === walletId) b += t.amount
  }
  return b
}

export const activeWallets = (s: UserState) => s.wallets.filter((w) => !w.archived)
export const totalBalance = (s: UserState) => s.wallets.reduce((sum, w) => sum + balanceOf(s, w.id), 0)

export const goalSaved = (s: UserState, goalId: ID) =>
  s.goalMoves.filter((m) => m.goalId === goalId).reduce((sum, m) => sum + m.amount, 0)

/** Épargne affectée : argent réservé aux objectifs, déjà compté dans le solde total. */
export const allocated = (s: UserState) =>
  s.goals.filter((g) => !g.archived).reduce((sum, g) => sum + goalSaved(s, g.id), 0)

/** Disponible non affecté = solde total − épargne affectée. */
export const unallocated = (s: UserState) => totalBalance(s) - allocated(s)

// Un portefeuille bancaire peut passer à découvert ; les espèces et le mobile money, non.
const canGoNegative = (w: Wallet) => w.type === 'bank'

function assertFunds(s: UserState, walletId: ID, amount: number, ignoreTxId?: ID) {
  const w = s.wallets.find((x) => x.id === walletId) ?? fail('Ce portefeuille n’existe pas.')
  if (w.archived) fail(`Le portefeuille « ${w.name} » est archivé.`)
  if (canGoNegative(w)) return
  let available = balanceOf(s, walletId)
  if (ignoreTxId) {
    const old = s.transactions.find((t) => t.id === ignoreTxId)
    if (old && valid(old) && old.walletId === walletId) available += old.kind === 'income' ? -old.amount : old.amount
  }
  if (amount > available) fail(`Solde insuffisant sur « ${w.name} » : ${fmt(available)} disponibles.`)
}

// ---------------------------------------------------------------- Périodes

export type Period = { from: string; to: string } // dates AAAA-MM-JJ incluses

export function periodOf(key: 'today' | 'week' | 'month' | 'year', now = new Date()): Period {
  const d = (x: Date) => x.toISOString().slice(0, 10)
  const start = new Date(now)
  if (key === 'week') start.setDate(now.getDate() - ((now.getDay() + 6) % 7))
  if (key === 'month') start.setDate(1)
  if (key === 'year') start.setMonth(0, 1)
  return { from: d(start), to: d(now) }
}

export const inPeriod = (iso: string, p: Period) => iso.slice(0, 10) >= p.from && iso.slice(0, 10) <= p.to

export function sums(s: UserState, p: Period) {
  let income = 0
  let expense = 0
  for (const t of s.transactions) {
    if (!valid(t) || !inPeriod(t.date, p)) continue
    if (t.kind === 'income') income += t.amount
    else expense += t.amount
  }
  return { income, expense, net: income - expense }
}

export function byCategory(s: UserState, p: Period, kind: 'income' | 'expense' = 'expense') {
  const map = new Map<ID, number>()
  for (const t of s.transactions) {
    if (!valid(t) || t.kind !== kind || !inPeriod(t.date, p)) continue
    map.set(t.categoryId, (map.get(t.categoryId) ?? 0) + t.amount)
  }
  return [...map]
    .map(([categoryId, amount]) => ({ categoryId, name: catName(s, categoryId), amount }))
    .sort((a, b) => b.amount - a.amount)
}

export const catName = (s: UserState, id: ID) => s.categories.find((c) => c.id === id)?.name ?? 'Sans catégorie'
export const walletName = (s: UserState, id: ID) => s.wallets.find((w) => w.id === id)?.name ?? 'Portefeuille supprimé'

export function monthlySeries(s: UserState, months: string[]) {
  return months.map((m) => {
    const p = { from: `${m}-01`, to: `${m}-31` }
    return { month: m, ...sums(s, p) }
  })
}

// ---------------------------------------------------------------- Budgets

export const budgetOf = (s: UserState, month: string) => s.budgets.find((b) => b.month === month)

/** Dépensé = transactions de dépense validées, dans le mois et la catégorie. Les transferts n'en font pas partie. */
export function budgetUsage(s: UserState, month: string) {
  const b = budgetOf(s, month)
  if (!b) return null
  const p = { from: `${month}-01`, to: `${month}-31` }
  const spentBy = new Map(byCategory(s, p).map((r) => [r.categoryId, r.amount]))
  const rows = Object.entries(b.limits)
    .map(([categoryId, limit]) => {
      const spent = spentBy.get(categoryId) ?? 0
      return { categoryId, name: catName(s, categoryId), limit, spent, pct: limit > 0 ? Math.round((spent / limit) * 100) : 0 }
    })
    .sort((a, b2) => b2.pct - a.pct)
  const spent = sums(s, p).expense
  return { budget: b, rows, spent, pct: b.total > 0 ? Math.round((spent / b.total) * 100) : 0 }
}

// ---------------------------------------------------------------- Dettes

export const debtPaid = (s: UserState, debtId: ID) =>
  s.debtPayments.filter((p) => p.debtId === debtId).reduce((sum, p) => sum + p.amount, 0)
export const debtRemaining = (s: UserState, d: Debt) => d.amount - debtPaid(s, d.id)

// ---------------------------------------------------------------- Notifications (dérivées, jamais stockées)

export interface Notice {
  id: string
  kind: 'budget' | 'due' | 'overdue' | 'goal' | 'entry'
  title: string
  text: string
  date: string
  link: string
}

export function notices(s: UserState, thresholds: number[], now = new Date()): Notice[] {
  const out: Notice[] = []
  const m = now.toISOString().slice(0, 7)
  const usage = budgetUsage(s, m)
  if (usage) {
    for (const r of usage.rows) {
      const hit = [...thresholds].sort((a, b) => b - a).find((t) => r.pct >= t)
      if (hit) {
        out.push({
          id: `budget-${m}-${r.categoryId}-${hit}`,
          kind: 'budget',
          title: hit >= 100 ? `${r.name} : plafond atteint` : `${r.name} : ${hit} % du budget`,
          text: `${fmt(r.spent)} dépensés sur ${fmt(r.limit)}. ${r.limit - r.spent > 0 ? `Il reste ${fmt(r.limit - r.spent)}.` : 'Plus rien à dépenser dans cette catégorie ce mois-ci.'}`,
          date: now.toISOString(),
          link: '#/budgets',
        })
      }
    }
  }
  const day = now.toISOString().slice(0, 10)
  for (const d of s.debts) {
    const rest = debtRemaining(s, d)
    if (rest <= 0 || !d.dueDate) continue
    const days = Math.round((Date.parse(d.dueDate) - Date.parse(day)) / 864e5)
    const who = d.kind === 'debt' ? `À rembourser à ${d.person}` : `À récupérer auprès de ${d.person}`
    if (days < 0) out.push({ id: `overdue-${d.id}`, kind: 'overdue', title: `Échéance dépassée : ${d.person}`, text: `${who} : ${fmt(rest)} depuis ${-days} jour${days < -1 ? 's' : ''}.`, date: d.dueDate, link: '#/dettes' })
    else if (days <= 7) out.push({ id: `due-${d.id}-${d.dueDate}`, kind: 'due', title: `Échéance dans ${days} jour${days > 1 ? 's' : ''}`, text: `${who} : ${fmt(rest)}.`, date: d.dueDate, link: '#/dettes' })
  }
  for (const g of s.goals) {
    if (!g.archived && goalSaved(s, g.id) >= g.target) out.push({ id: `goal-${g.id}`, kind: 'goal', title: `Objectif atteint : ${g.title}`, text: `${fmt(g.target)} mis de côté.`, date: now.toISOString(), link: '#/epargne' })
  }
  if (s.profile.remindEntry) {
    const last = s.transactions.filter(valid).map((t) => t.date).sort().pop()
    if (!last || last.slice(0, 10) < day) out.push({ id: `entry-${day}`, kind: 'entry', title: 'Rien de noté aujourd’hui', text: 'Une dépense oubliée ? Notez-la pendant que vous y pensez.', date: now.toISOString(), link: '#/transactions?ajouter=1' })
  }
  return out
}

// ---------------------------------------------------------------- Commandes

export interface TxInput {
  kind: 'income' | 'expense'
  amount: number
  categoryId: ID
  walletId: ID
  date: string
  description: string
  note?: string
}

function checkTx(s: UserState, i: TxInput) {
  posInt(i.amount)
  const c: Category = s.categories.find((x) => x.id === i.categoryId) ?? fail('Choisissez une catégorie.')
  if (c.kind !== i.kind) fail(`« ${c.name} » est une catégorie de ${c.kind === 'income' ? 'revenu' : 'dépense'}.`)
  if (!i.date || Number.isNaN(Date.parse(i.date))) fail('La date n’est pas valide.')
}

export function addTransaction(s: UserState, i: TxInput): UserState {
  checkTx(s, i)
  if (i.kind === 'expense') assertFunds(s, i.walletId, i.amount)
  else assertFunds(s, i.walletId, 0)
  const t: Transaction = { id: uid(), status: 'valid', ...i, description: i.description.trim() || catName(s, i.categoryId) }
  return { ...s, transactions: [t, ...s.transactions] }
}

export function updateTransaction(s: UserState, id: ID, i: TxInput): UserState {
  const old = s.transactions.find((t) => t.id === id) ?? fail('Cette opération n’existe plus.')
  if (old.origin) fail('Cette opération vient d’un remboursement : modifiez-la depuis Dettes et créances.')
  checkTx(s, i)
  if (i.kind === 'expense') assertFunds(s, i.walletId, i.amount, id)
  return { ...s, transactions: s.transactions.map((t) => (t.id === id ? { ...t, ...i } : t)) }
}

export function setTransactionStatus(s: UserState, id: ID, status: 'valid' | 'cancelled'): UserState {
  const t = s.transactions.find((x) => x.id === id) ?? fail('Cette opération n’existe plus.')
  if (t.origin) fail('Cette opération vient d’un remboursement : annulez le remboursement depuis Dettes et créances.')
  if (status === 'valid' && t.kind === 'expense') assertFunds(s, t.walletId, t.amount)
  return { ...s, transactions: s.transactions.map((x) => (x.id === id ? { ...x, status } : x)) }
}

export function deleteTransaction(s: UserState, id: ID): UserState {
  const t = s.transactions.find((x) => x.id === id) ?? fail('Cette opération n’existe plus.')
  if (t.origin) fail('Cette opération vient d’un remboursement : supprimez le remboursement depuis Dettes et créances.')
  return { ...s, transactions: s.transactions.filter((x) => x.id !== id) }
}

// Portefeuilles
export function addWallet(s: UserState, w: { name: string; type: Wallet['type']; initial: number }): UserState {
  if (!w.name.trim()) fail('Donnez un nom au portefeuille.')
  if (!Number.isInteger(w.initial) || w.initial < 0) fail('Le solde initial doit être un nombre entier, 0 ou plus.')
  if (s.wallets.some((x) => !x.archived && x.name.toLowerCase() === w.name.trim().toLowerCase())) fail('Un portefeuille porte déjà ce nom.')
  return { ...s, wallets: [...s.wallets, { id: uid(), name: w.name.trim(), type: w.type, initial: w.initial, createdAt: new Date().toISOString() }] }
}

export function renameWallet(s: UserState, id: ID, name: string): UserState {
  if (!name.trim()) fail('Donnez un nom au portefeuille.')
  return { ...s, wallets: s.wallets.map((w) => (w.id === id ? { ...w, name: name.trim() } : w)) }
}

export function archiveWallet(s: UserState, id: ID, archived: boolean): UserState {
  if (archived && balanceOf(s, id) !== 0) fail('Videz d’abord ce portefeuille par un transfert : son solde doit être à 0 pour l’archiver.')
  return { ...s, wallets: s.wallets.map((w) => (w.id === id ? { ...w, archived } : w)) }
}

// Transferts : une seule opération, deux mouvements liés, validés ensemble.
export function addTransfer(s: UserState, t: { fromId: ID; toId: ID; amount: number; date: string; note?: string }): UserState {
  posInt(t.amount)
  if (t.fromId === t.toId) fail('Choisissez deux portefeuilles différents.')
  assertFunds(s, t.toId, 0)
  assertFunds(s, t.fromId, t.amount)
  const tr: Transfer = { id: uid(), status: 'valid', ...t }
  return { ...s, transfers: [tr, ...s.transfers] }
}

export function setTransferStatus(s: UserState, id: ID, status: 'valid' | 'cancelled'): UserState {
  const t = s.transfers.find((x) => x.id === id) ?? fail('Ce transfert n’existe plus.')
  if (status === 'valid') assertFunds(s, t.fromId, t.amount)
  else {
    // annuler un transfert retire l'argent du portefeuille destinataire
    const dest = s.wallets.find((w) => w.id === t.toId)
    if (dest && !canGoNegative(dest) && balanceOf(s, t.toId) < t.amount) fail(`« ${dest.name} » n’a plus assez pour annuler ce transfert.`)
  }
  return { ...s, transfers: s.transfers.map((x) => (x.id === id ? { ...x, status } : x)) }
}

// Budgets
export function setBudget(s: UserState, b: Budget): UserState {
  if (!Number.isInteger(b.total) || b.total < 0) fail('Le budget global doit être un nombre entier.')
  const limits: Record<ID, number> = {}
  for (const [k, v] of Object.entries(b.limits)) {
    if (!Number.isInteger(v) || v < 0) fail('Chaque plafond doit être un nombre entier positif.')
    if (v > 0) limits[k] = v
  }
  const sum = Object.values(limits).reduce((a, c) => a + c, 0)
  if (b.total > 0 && sum > b.total) fail(`Les plafonds (${fmt(sum)}) dépassent le budget global (${fmt(b.total)}).`)
  const next = { ...b, limits }
  return { ...s, budgets: [...s.budgets.filter((x) => x.month !== b.month), next] }
}

// Épargne : une contribution est une affectation de fonds, pas un nouveau revenu.
export function addGoal(s: UserState, g: { title: string; target: number; deadline?: string; tint: Goal['tint'] }): UserState {
  if (!g.title.trim()) fail('Donnez un nom à l’objectif.')
  posInt(g.target, 'Le montant cible')
  return { ...s, goals: [...s.goals, { id: uid(), createdAt: new Date().toISOString(), ...g, title: g.title.trim() }] }
}

export function moveGoal(s: UserState, goalId: ID, amount: number): UserState {
  if (!Number.isInteger(amount) || amount === 0) fail('Indiquez un montant entier.')
  const g = s.goals.find((x) => x.id === goalId) ?? fail('Cet objectif n’existe plus.')
  if (amount > 0 && amount > unallocated(s)) fail(`Vous n’avez que ${fmt(unallocated(s))} de disponible non affecté.`)
  if (amount < 0 && -amount > goalSaved(s, goalId)) fail(`Cet objectif ne contient que ${fmt(goalSaved(s, goalId))}.`)
  return { ...s, goalMoves: [{ id: uid(), goalId: g.id, amount, date: new Date().toISOString() }, ...s.goalMoves] }
}

export function archiveGoal(s: UserState, id: ID): UserState {
  // Archiver libère l'argent affecté : il redevient disponible.
  return { ...s, goals: s.goals.map((g) => (g.id === id ? { ...g, archived: true } : g)), goalMoves: s.goalMoves.filter((m) => m.goalId !== id) }
}

// Dettes et créances
const DEBT_CATS = { lend: 'cat-pret-accorde', borrow: 'cat-emprunt-recu', repay: 'cat-remb-dette', collect: 'cat-remb-recu' }

export function addDebt(
  s: UserState,
  d: { kind: Debt['kind']; person: string; amount: number; dueDate?: string; note?: string; moveWalletId?: ID },
): UserState {
  if (!d.person.trim()) fail('Indiquez le nom de la personne ou de l’organisme.')
  posInt(d.amount)
  if (d.dueDate && Number.isNaN(Date.parse(d.dueDate))) fail('La date d’échéance n’est pas valide.')
  const debt: Debt = { id: uid(), kind: d.kind, person: d.person.trim(), amount: d.amount, createdAt: new Date().toISOString(), dueDate: d.dueDate || undefined, note: d.note?.trim() || undefined }
  let next: UserState = { ...s, debts: [debt, ...s.debts] }
  if (d.moveWalletId) {
    // L'argent a bougé au moment du prêt ou de l'emprunt : on l'enregistre dans le même geste.
    next = addTransaction(next, {
      kind: d.kind === 'debt' ? 'income' : 'expense',
      amount: d.amount,
      categoryId: d.kind === 'debt' ? DEBT_CATS.borrow : DEBT_CATS.lend,
      walletId: d.moveWalletId,
      date: new Date().toISOString(),
      description: d.kind === 'debt' ? `Emprunt auprès de ${debt.person}` : `Prêt à ${debt.person}`,
    })
  }
  return next
}

export function payDebt(s: UserState, debtId: ID, p: { amount: number; walletId: ID; date: string }): UserState {
  const d = s.debts.find((x) => x.id === debtId) ?? fail('Cette dette n’existe plus.')
  posInt(p.amount)
  const rest = debtRemaining(s, d)
  if (p.amount > rest) fail(`Il ne reste que ${fmt(rest)} à ${d.kind === 'debt' ? 'rembourser' : 'récupérer'}.`)
  const txId = uid()
  const tx: Transaction = {
    id: txId,
    kind: d.kind === 'debt' ? 'expense' : 'income',
    amount: p.amount,
    categoryId: d.kind === 'debt' ? DEBT_CATS.repay : DEBT_CATS.collect,
    walletId: p.walletId,
    date: p.date,
    description: d.kind === 'debt' ? `Remboursement à ${d.person}` : `Remboursement de ${d.person}`,
    status: 'valid',
    origin: { type: 'debt', debtId },
  }
  if (tx.kind === 'expense') assertFunds(s, p.walletId, p.amount)
  else assertFunds(s, p.walletId, 0)
  // Les deux enregistrements partent ensemble, ou aucun.
  return {
    ...s,
    transactions: [tx, ...s.transactions],
    debtPayments: [{ id: uid(), debtId, amount: p.amount, date: p.date, walletId: p.walletId, txId }, ...s.debtPayments],
  }
}

export function undoDebtPayment(s: UserState, paymentId: ID): UserState {
  const p = s.debtPayments.find((x) => x.id === paymentId) ?? fail('Ce remboursement n’existe plus.')
  return { ...s, debtPayments: s.debtPayments.filter((x) => x.id !== paymentId), transactions: s.transactions.filter((t) => t.id !== p.txId) }
}

export function deleteDebt(s: UserState, id: ID): UserState {
  if (s.debtPayments.some((p) => p.debtId === id)) fail('Des remboursements sont enregistrés : annulez-les d’abord, l’historique doit rester cohérent.')
  return { ...s, debts: s.debts.filter((d) => d.id !== id) }
}

// Catégories personnelles
export function addCategory(s: UserState, c: { name: string; kind: 'income' | 'expense' }, system = false): UserState {
  if (!c.name.trim()) fail('Donnez un nom à la catégorie.')
  if (s.categories.some((x) => x.kind === c.kind && x.name.toLowerCase() === c.name.trim().toLowerCase())) fail('Cette catégorie existe déjà.')
  return { ...s, categories: [...s.categories, { id: uid(), name: c.name.trim(), kind: c.kind, system }] }
}

export function deleteCategory(s: UserState, id: ID): UserState {
  if (Object.values(DEBT_CATS).includes(id)) fail('Cette catégorie sert aux remboursements : elle ne peut pas être supprimée.')
  if (s.transactions.some((t) => t.categoryId === id)) fail('Des opérations utilisent cette catégorie : elle ne peut pas être supprimée.')
  return { ...s, categories: s.categories.filter((c) => c.id !== id), budgets: s.budgets.map((b) => ({ ...b, limits: Object.fromEntries(Object.entries(b.limits).filter(([k]) => k !== id)) })) }
}

export const isLocked = (id: ID) => Object.values(DEBT_CATS).includes(id)
export const monthKey = monthOf
