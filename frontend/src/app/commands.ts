// Les actions de l'utilisateur, chacune envoyée à l'API. Les règles sont appliquées par le serveur ;
// ses messages d'erreur (en français) remontent tels quels dans les formulaires.
import { api, id } from './api'
import type { Budget, Debt, Goal, WalletType } from './types'

type TxIn = { kind: 'income' | 'expense'; amount: number; categoryId: string; walletId: string; date: string; description: string; note?: string }

export const cmd = {
  addTransaction: (t: TxIn) => api.post('/transactions/', { ...t, clientRef: crypto.randomUUID() }),
  updateTransaction: (txId: string, t: TxIn) => api.patch(`/transactions/${id(txId)}/`, t),
  setTransactionStatus: (txId: string, status: 'valid' | 'cancelled') => api.post(`/transactions/${id(txId)}/status/`, { status }),
  deleteTransaction: (txId: string) => api.del(`/transactions/${id(txId)}/`),
  addRecurring: (r: Omit<TxIn, 'date' | 'note'> & { frequency: 'weekly' | 'monthly'; startDate: string }) => api.post('/recurring/', r),
  stopRecurring: (ruleId: string) => api.del(`/recurring/${id(ruleId)}/`),

  addWallet: (w: { name: string; type: WalletType; initial: number }) => api.post('/wallets/', w),
  renameWallet: (wId: string, name: string) => api.patch(`/wallets/${id(wId)}/`, { name }),
  archiveWallet: (wId: string, archived: boolean) => api.patch(`/wallets/${id(wId)}/`, { archived }),

  addTransfer: (t: { fromId: string; toId: string; amount: number; date: string; note?: string }) => api.post('/transfers/', t),
  setTransferStatus: (tId: string, status: 'valid' | 'cancelled') => api.post(`/transfers/${id(tId)}/status/`, { status }),

  setBudget: (b: Budget) => {
    if (!/^\d{4}-\d{2}$/.test(b.month)) throw new Error('Mois invalide')
    return api.put(`/budgets/${b.month}/`, { total: b.total, limits: b.limits })
  },

  addGoal: (g: { title: string; target: number; deadline?: string; tint: Goal['tint'] }) => api.post('/goals/', g),
  moveGoal: (gId: string, amount: number) => api.post(`/goals/${id(gId)}/moves/`, { amount }),
  archiveGoal: (gId: string) => api.post(`/goals/${id(gId)}/archive/`),

  addDebt: (d: { kind: Debt['kind']; person: string; amount: number; dueDate?: string; note?: string; moveWalletId?: string }) => api.post('/debts/', d),
  payDebt: (dId: string, p: { amount: number; walletId: string; date: string }) => api.post(`/debts/${id(dId)}/payments/`, p),
  undoDebtPayment: (pId: string) => api.del(`/debt-payments/${id(pId)}/`),
  deleteDebt: (dId: string) => api.del(`/debts/${id(dId)}/`),

  addCategory: (c: { name: string; kind: 'income' | 'expense' }) => api.post('/categories/', c),
  deleteCategory: (cId: string) => api.del(`/categories/${id(cId)}/`),

  markRead: (keys: string[]) => api.post('/notifications/read/', { keys }),

  updateProfile: (p: Partial<{ name: string; currency: string; theme: string; remind_entry: boolean; language: 'fr' | 'en' }>) => api.patch('/auth/me/', p),
  uploadAvatar: (file: Blob) => {
    const f = new FormData()
    f.append('photo', file, 'photo.jpg')
    return api.upload('/auth/me/avatar/', f)
  },
  deleteAvatar: () => api.del('/auth/me/avatar/'),
  deleteAccount: (password: string) => api.del('/auth/me/', { password }),
}
