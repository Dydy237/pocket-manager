// Modèle de données de PocketManager.
// Tous les montants sont des entiers en unité de la devise (FCFA n'a pas de centimes) :
// jamais de nombres à virgule flottante pour l'argent. Côté PostgreSQL : NUMERIC(15,2).

export type ID = string
export type WalletType = 'cash' | 'orange' | 'mtn' | 'bank' | 'savings'
export type TxKind = 'income' | 'expense'
export type Status = 'valid' | 'cancelled'

export interface Wallet {
  id: ID
  name: string
  type: WalletType
  initial: number
  createdAt: string
  archived?: boolean
}

export interface Category {
  id: ID
  name: string
  kind: TxKind
  system: boolean // catégorie par défaut, gérée par l'administrateur
  locked?: boolean // réservée aux dettes et créances
  code?: string
}

export interface Transaction {
  id: ID
  kind: TxKind
  amount: number
  categoryId: ID
  walletId: ID
  date: string // ISO 8601
  description: string
  note?: string
  status: Status
  origin?: { type: 'debt'; debtId: ID } // opération générée par un remboursement
}

export interface Transfer {
  id: ID
  fromId: ID
  toId: ID
  amount: number
  date: string
  note?: string
  status: Status
}

export interface Budget {
  month: string // AAAA-MM
  total: number
  limits: Record<ID, number> // plafond par catégorie de dépense
}

export interface Goal {
  id: ID
  title: string
  target: number
  deadline?: string
  tint: 'mon' | 'tue' | 'wed' | 'thu' | 'fri' | 'sat' | 'sun'
  archived?: boolean
  createdAt: string
}

export interface GoalMove {
  id: ID
  goalId: ID
  amount: number // > 0 dépôt (affectation), < 0 retrait
  date: string
}

export interface Debt {
  id: ID
  kind: 'debt' | 'receivable' // dette : je dois ; créance : on me doit
  person: string
  amount: number
  createdAt: string
  dueDate?: string
  note?: string
}

export interface DebtPayment {
  id: ID
  debtId: ID
  amount: number
  date: string
  walletId: ID
  txId: ID // la transaction générée dans le même geste
}

export interface Profile {
  name: string
  email: string
  currency: 'XAF' | 'XOF' | 'EUR' | 'USD'
  theme: 'system' | 'light' | 'dark'
  remindEntry: boolean
  avatar: string | null
  isStaff: boolean
  language: 'fr' | 'en'
}

export interface UserState {
  version: 1
  config: { thresholds: [number, number, number]; aiDailyQuota: number }
  profile: Profile
  wallets: Wallet[]
  categories: Category[]
  transactions: Transaction[]
  transfers: Transfer[]
  budgets: Budget[]
  goals: Goal[]
  goalMoves: GoalMove[]
  debts: Debt[]
  debtPayments: DebtPayment[]
  readNotifications: ID[]
  kyc: KycInfo
  referral: ReferralInfo
  recurring: RecurringRule[]
  mfa: boolean
}

export interface RecurringRule {
  id: ID
  kind: 'income' | 'expense'
  amount: number
  categoryId: ID
  walletId: ID
  description: string
  frequency: 'weekly' | 'monthly'
  nextDate: string
  active: boolean
  lastError: string
}

export interface SupportTicket {
  id: ID
  topic: string
  topicLabel: string
  subject: string
  status: 'open' | 'answered' | 'closed'
  createdAt: string
  updatedAt: string
  messages: { fromStaff: boolean; body: string; at: string }[]
  email?: string
  name?: string
}

export interface KycInfo {
  status: 'none' | 'pending' | 'approved' | 'rejected'
  city?: string
  phone?: string
  phone2?: string
  reason?: string
  submittedAt?: string
  reviewedAt?: string | null
}

export interface ReferralInfo {
  code: string
  link: string
  bonus: number
  invited: number
  confirmed: number
  pending: number
  total: number
  recent: { name: string; status: 'pending' | 'earned' | 'flagged' | 'cancelled'; bonus: number; date: string }[]
}

// ---------- Administration (données de plateforme, jamais les finances des utilisateurs) ----------

export interface AdminUser {
  id: ID
  email: string
  createdAt: string
  lastSeen: string | null
  status: 'active' | 'suspended' | 'unverified'
  isStaff: boolean
  name: string
  kyc: KycInfo['status']
}

export interface AdminKyc {
  id: ID
  email: string
  name: string
  city: string
  phone: string
  phone2: string
  status: 'pending' | 'approved' | 'rejected'
  reason: string
  submittedAt: string
  reviewedAt: string | null
  reviewer: string | null
}

export interface AuditEntry {
  id: number
  at: string
  actor: string
  action: string
  kind: string
  target: string
}

export interface AdminConfig {
  thresholds: [number, number, number]
  aiDailyQuota: number
  publicAiDailyLimit: number
  aiProvider: string
  registrationOpen: boolean
  maintenance: boolean
  maintenanceMessage: string
  referralBonus: number
  maintenanceUntil: string | null
  reopenRegistration: boolean
}
