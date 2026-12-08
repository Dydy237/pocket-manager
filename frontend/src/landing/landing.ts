// Interactions du site public. La page reste lisible sans ce script.
import '../pwa'
import '../status-banner'
import '../track'
import '../lang'

const fcfa = new Intl.NumberFormat('fr-FR')
const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches

// Barre de navigation qui se replie quand on descend, revient quand on remonte.
const bar = document.querySelector<HTMLElement>('[data-bar]')
if (bar && !reduce) {
  let last = scrollY
  let ticking = false
  addEventListener(
    'scroll',
    () => {
      if (ticking) return
      ticking = true
      requestAnimationFrame(() => {
        const y = scrollY
        bar.classList.toggle('is-hidden', y > last && y > 240 && !bar.contains(document.activeElement))
        last = y
        ticking = false
      })
    },
    { passive: true },
  )
}

// Plateau du hero : choisir ses portefeuilles met à jour le solde.
const keys = document.querySelectorAll<HTMLButtonElement>('[data-wallet]')
const total = document.querySelector<HTMLElement>('[data-total]')
function syncWallets() {
  let sum = 0
  keys.forEach((k) => {
    const on = k.getAttribute('aria-pressed') === 'true'
    const row = document.querySelector<HTMLElement>(`[data-row="${k.dataset.wallet}"]`)
    if (row) row.hidden = !on
    if (on) sum += Number(k.dataset.amount)
  })
  if (total) total.textContent = fcfa.format(sum).replace(/ /g, ' ')
}
keys.forEach((k) =>
  k.addEventListener('click', () => {
    const on = k.getAttribute('aria-pressed') === 'true'
    const others = [...keys].filter((o) => o !== k && o.getAttribute('aria-pressed') === 'true')
    if (on && others.length === 0) return // au moins un portefeuille
    k.setAttribute('aria-pressed', String(!on))
    syncWallets()
  }),
)

// Une journée : l'écran épinglé suit le reçu à l'écran.
const dayRows = document.querySelectorAll<HTMLElement>('[data-day-list] li')
function showStep(n: number) {
  dayRows.forEach((r) => {
    const s = Number(r.dataset.step)
    r.classList.toggle('is-on', s <= n)
    r.classList.toggle('is-now', s === n)
  })
}
const steps = document.querySelectorAll<HTMLElement>('[data-day]')
if (steps.length) {
  showStep(0)
  const io = new IntersectionObserver(
    (entries) =>
      entries.forEach((e) => {
        if (e.isIntersecting) showStep(Number((e.target as HTMLElement).dataset.day))
      }),
    { rootMargin: '-45% 0px -45% 0px' },
  )
  steps.forEach((s) => io.observe(s))
}

// Onglets Budgets / Épargne / Dettes, clavier compris.
document.querySelectorAll<HTMLElement>('[data-switch]').forEach((sw) => {
  const tabs = [...sw.querySelectorAll<HTMLButtonElement>('[role="tab"]')]
  const select = (t: HTMLButtonElement, focus = false) => {
    tabs.forEach((o) => {
      const on = o === t
      o.setAttribute('aria-selected', String(on))
      o.tabIndex = on ? 0 : -1
      const p = document.getElementById(o.getAttribute('aria-controls') ?? '')
      if (p) p.hidden = !on
    })
    if (focus) t.focus()
  }
  tabs.forEach((t, i) => {
    t.addEventListener('click', () => select(t))
    t.addEventListener('keydown', (e) => {
      const d = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0
      if (!d) return
      e.preventDefault()
      select(tabs[(i + d + tabs.length) % tabs.length], true)
    })
  })
  select(tabs[0])
})

// Offres datées (Noël) : retirées seules après leur date de fin, sans redéploiement.
for (const el of document.querySelectorAll<HTMLElement>('[data-until]')) {
  if (Date.now() < Date.parse(`${el.dataset.until}T00:00:00+01:00`)) continue
  if (el.dataset.after) {
    const span = el.querySelector('.container')
    if (span) span.textContent = el.dataset.after
  } else el.remove()
}
