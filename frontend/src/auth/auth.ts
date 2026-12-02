// Pages compte : validation des formulaires, affichage du mot de passe,
// aperçu en direct. Aucun serveur n'est encore branché : un formulaire dont
// data-endpoint est vide le dit, et n'affiche jamais de faux succès.

const fcfa = new Intl.NumberFormat('fr-FR')
const nbsp = (s: string) => s.replace(/[  ]/g, ' ')

type Field = HTMLInputElement | HTMLSelectElement

function messageFor(el: Field): string {
  const v = el.validity
  if (v.valueMissing) return el.dataset.msgRequired ?? 'Ce champ est à remplir.'
  if (v.typeMismatch) return el.dataset.msgType ?? 'Le format ne correspond pas.'
  if (v.tooShort) return el.dataset.msgShort ?? `Au moins ${(el as HTMLInputElement).minLength} caractères.`
  if (v.rangeUnderflow || v.badInput || v.patternMismatch) return el.dataset.msgFormat ?? 'Cette valeur ne convient pas.'
  return ''
}

function check(el: Field): boolean {
  const help = document.getElementById(el.getAttribute('aria-describedby')?.split(' ')[0] ?? '')
  const ok = el.checkValidity()
  el.setAttribute('aria-invalid', String(!ok))
  if (help) {
    if (!help.dataset.hint) help.dataset.hint = help.textContent ?? ''
    help.textContent = ok ? help.dataset.hint : messageFor(el)
    help.classList.toggle('is-error', !ok)
  }
  return ok
}

document.querySelectorAll<HTMLFormElement>('form[data-endpoint]').forEach((form) => {
  form.noValidate = true
  const fields = [...form.querySelectorAll<Field>('input:not([type="radio"]):not([type="checkbox"]), select')].filter((f) => f.willValidate)
  const status = form.querySelector<HTMLElement>('[data-status]')
  const submit = form.querySelector<HTMLButtonElement>('button[type="submit"]')

  fields.forEach((f) => {
    f.addEventListener('blur', () => {
      f.dataset.touched = '1'
      check(f)
    })
    f.addEventListener('input', () => {
      if (f.dataset.touched) check(f)
    })
  })

  form.addEventListener('submit', async (e) => {
    e.preventDefault()
    fields.forEach((f) => (f.dataset.touched = '1'))
    const bad = fields.filter((f) => !check(f))
    if (bad.length) {
      bad[0].focus()
      if (status) status.textContent = ''
      return
    }
    if (!form.dataset.endpoint) {
      if (status) status.textContent = form.dataset.offline ?? 'Rien n’a été envoyé : ce formulaire n’est pas encore relié au serveur.'
      return
    }
    submit?.setAttribute('aria-busy', 'true')
    if (submit) submit.disabled = true
    try {
      const r = await fetch(form.dataset.endpoint, { method: 'POST', body: new FormData(form) })
      if (status) status.textContent = r.ok ? '' : 'Cela n’a pas abouti. Réessayez dans une minute.'
      if (r.ok && form.dataset.next) location.assign(form.dataset.next)
    } catch {
      if (status) status.textContent = 'Pas de connexion au serveur. Vérifiez votre réseau, puis réessayez.'
    } finally {
      submit?.removeAttribute('aria-busy')
      if (submit) submit.disabled = false
    }
  })
})

// Afficher / masquer le mot de passe
document.querySelectorAll<HTMLButtonElement>('[data-reveal]').forEach((btn) => {
  const input = document.getElementById(btn.getAttribute('aria-controls') ?? '') as HTMLInputElement | null
  if (!input) return
  btn.hidden = false
  btn.addEventListener('click', () => {
    const show = input.type === 'password'
    input.type = show ? 'text' : 'password'
    btn.textContent = show ? 'Masquer' : 'Afficher'
    btn.setAttribute('aria-pressed', String(show))
  })
})

// Aperçu en direct : [data-bind="champ"] reprend la valeur d'un champ
document.querySelectorAll<HTMLElement>('[data-bind]').forEach((out) => {
  const src = document.querySelector<Field>(`[name="${out.dataset.bind}"]`)
  if (!src) return
  const fallback = out.textContent ?? ''
  const sync = () => {
    let v = src.value.trim()
    if (src instanceof HTMLSelectElement) v = src.selectedOptions[0]?.dataset.short ?? v
    out.textContent = v || fallback
  }
  src.addEventListener('input', sync)
  src.addEventListener('change', sync)
  sync()
})

// Bienvenue : portefeuille choisi + solde initial dans l'aperçu
const balance = document.querySelector<HTMLInputElement>('[name="solde"]')
const walletOut = document.querySelector<HTMLElement>('[data-wallet-name]')
const totalOut = document.querySelector<HTMLElement>('[data-total]')
const rowOut = document.querySelector<HTMLElement>('[data-row-amount]')
function syncWelcome() {
  const picked = document.querySelector<HTMLInputElement>('[name="portefeuille"]:checked')
  if (walletOut && picked) walletOut.textContent = picked.dataset.label ?? picked.value
  const n = Math.max(0, Math.round(Number((balance?.value ?? '').replace(/\s/g, '')) || 0))
  const s = nbsp(fcfa.format(n))
  if (totalOut) totalOut.textContent = s
  if (rowOut) rowOut.textContent = s
}
if (balance || walletOut) {
  document.querySelectorAll('[name="portefeuille"]').forEach((r) => r.addEventListener('change', syncWelcome))
  balance?.addEventListener('input', syncWelcome)
  syncWelcome()
}
