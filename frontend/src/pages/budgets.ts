// Simulateur de budget : tout est calculé dans le navigateur, rien n'est envoyé.

const fmt = (n: number) => new Intl.NumberFormat('fr-FR').format(n).replace(/[  ]/g, ' ')
const num = (el: HTMLInputElement | null) => Math.max(0, Math.round(Number(el?.value) || 0))

const root = document.querySelector<HTMLElement>('[data-planner]')
if (root) {
  const income = root.querySelector<HTMLInputElement>('#revenu')
  const cats = [...root.querySelectorAll<HTMLInputElement>('[data-cat]')]
  const out = (sel: string) => root.querySelector<HTMLElement>(sel)

  const sync = () => {
    const rev = num(income)
    const spent = cats.reduce((s, c) => s + num(c), 0)
    const left = rev - spent
    out('[data-income]')!.textContent = fmt(rev)
    out('[data-spent]')!.textContent = fmt(spent)
    out('[data-left]')!.textContent = fmt(Math.abs(left))
    out('.result__label')!.textContent = left >= 0 ? 'Reste à répartir' : 'Dépassement du revenu'
    const state = out('[data-state]')!
    state.classList.toggle('is-over', left < 0)
    state.textContent =
      left > 0
        ? 'Votre budget tient dans le revenu du mois.'
        : left === 0
          ? 'Chaque franc a sa place ce mois-ci.'
          : `Les plafonds dépassent le revenu de ${fmt(-left)} FCFA. Baissez une catégorie.`
    cats.forEach((c) => {
      const share = root.querySelector<HTMLElement>(`[data-share="${c.id}"]`)
      if (share) share.textContent = rev > 0 ? `${Math.round((num(c) / rev) * 100)} % du revenu` : ''
    })
  }

  ;[income, ...cats].forEach((i) => i?.addEventListener('input', sync))
  sync()
}
