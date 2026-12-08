// Pages compte : validation des formulaires, affichage du mot de passe,
// aperçu en direct. Aucun serveur n'est encore branché : un formulaire dont
// data-endpoint est vide le dit, et n'affiche jamais de faux succès.

import '../status-banner'
import '../track'
import '../lang'

const fcfa = new Intl.NumberFormat('fr-FR')
// Pages anglaises (/en/) : mêmes formulaires ; les messages du serveur, en français, sont traduits par leur code.
const EN = document.documentElement.lang === 'en'
const EN_CODES: Record<string, string> = {
  invalid_credentials: 'Wrong email or password.',
  email_not_verified: 'Confirm your email address first with the link we sent you. You can ask for a new one.',
  registration_closed: 'Sign-ups are closed for now. Please come back soon.',
  throttled: 'Too many attempts. Please wait before trying again.',
  maintenance: 'PocketManager is under maintenance. Please come back a little later.',
  invalid_token: 'This link is no longer valid. Ask for a new email.',
  already_verified: 'Your account is already active. You can sign in.',
  otp_required: 'Enter the 6-digit code from your authenticator app.',
  mfa_bad_code: 'Wrong or expired code. Sign in again if needed.',
  invalid: 'Please check the highlighted fields.',
}
const EN_FIELDS: Record<string, string> = {
  password: 'Choose a stronger password: at least 8 characters, not too common, and not close to your name or email.',
  email: 'Enter a valid email address.',
  name: 'Enter your name, without special characters.',
  token: 'This link is incomplete or no longer valid.',
}
const say = (data: { detail?: string; code?: string }, ok: boolean) =>
  EN ? (ok ? '' : (data.code && EN_CODES[data.code]) || 'That did not work. Please try again in a minute.') : (data.detail ?? (ok ? '' : 'Cela n’a pas abouti. Réessayez dans une minute.'))
const nbsp = (s: string) => s.replace(/[  ]/g, ' ')

type Field = HTMLInputElement | HTMLSelectElement

function messageFor(el: Field): string {
  const v = el.validity
  if (v.valueMissing) return el.dataset.msgRequired ?? (EN ? 'This field is required.' : 'Ce champ est à remplir.')
  if (v.typeMismatch) return el.dataset.msgType ?? (EN ? 'The format does not match.' : 'Le format ne correspond pas.')
  if (v.tooShort) return el.dataset.msgShort ?? (EN ? `At least ${(el as HTMLInputElement).minLength} characters.` : `Au moins ${(el as HTMLInputElement).minLength} caractères.`)
  if (v.rangeUnderflow || v.badInput || v.patternMismatch) return el.dataset.msgFormat ?? (EN ? 'This value is not valid.' : 'Cette valeur ne convient pas.')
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
      // L'API n'accepte que du JSON ; le cookie de session (HttpOnly) est géré par le navigateur.
      const body: Record<string, string> = {}
      new FormData(form).forEach((v, k) => (body[k] = String(v)))
      const r = await fetch(form.dataset.endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'PocketManager' },
        credentials: 'same-origin',
        body: JSON.stringify(body),
      })
      const data = (await r.json().catch(() => ({}))) as { detail?: string; code?: string; fields?: Record<string, string[]>; access?: string; ticket?: string }
      // Erreurs de champ renvoyées par le serveur : affichées sous le champ concerné.
      if (data.fields) {
        for (const [name, msgs] of Object.entries(data.fields)) {
          const f = form.querySelector<Field>(`[name="${name}"]`)
          const help = f && document.getElementById(f.getAttribute('aria-describedby')?.split(' ')[0] ?? '')
          if (f && help) {
            f.setAttribute('aria-invalid', 'true')
            help.textContent = EN ? (EN_FIELDS[name] ?? 'Please check this field.') : msgs.join(' ')
            help.classList.add('is-error')
          }
        }
        form.querySelector<Field>('[aria-invalid="true"]')?.focus()
      }
      if (r.ok && form.dataset.next) {
        location.assign(form.dataset.next)
        return
      }
      if (status) {
        status.textContent = say(data, r.ok)
        status.dataset.code = data.code ?? (r.ok ? 'ok' : '')
      }
      if (r.ok && form.dataset.done) {
        // Succès confirmé par le serveur : on remplace le formulaire par le message.
        form.hidden = true
        const done = document.getElementById(form.dataset.done)
        if (done) {
          done.hidden = false
          const msg = done.querySelector('[data-detail]')
          if (msg && data.detail && !EN) msg.textContent = data.detail
          done.querySelector<HTMLElement>('h2, [tabindex]')?.focus()
        }
      }
      form.dispatchEvent(new CustomEvent('pm:result', { detail: { ok: r.ok, code: data.code, ticket: data.ticket } }))
    } catch {
      if (status) status.textContent = EN ? 'No connection to the server. Check your network, then try again.' : 'Pas de connexion au serveur. Vérifiez votre réseau, puis réessayez.'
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
    btn.textContent = show ? (EN ? 'Hide' : 'Masquer') : EN ? 'Show' : 'Afficher'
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

// Connexion refusée car l'adresse n'est pas confirmée : proposer un nouveau lien.
document.querySelectorAll<HTMLFormElement>('form[data-login]').forEach((form) => {
  form.addEventListener('pm:result', (e) => {
    const { code, ticket } = (e as CustomEvent<{ code?: string; ticket?: string }>).detail
    const hint = form.querySelector<HTMLElement>('[data-unverified]')
    if (hint) hint.hidden = code !== 'email_not_verified'
    // Double authentification : le mot de passe est bon, on demande le code puis on envoie à la 2e étape.
    if (code === 'otp_required' && ticket) {
      const box = form.querySelector<HTMLElement>('[data-otp]')
      const otp = form.querySelector<HTMLInputElement>('#otp')
      const t = form.querySelector<HTMLInputElement>('[data-ticket]')
      if (!box || !otp || !t) return
      t.value = ticket
      box.hidden = false
      form.dataset.endpoint = '/api/v1/auth/login/otp/'
      form.querySelectorAll<HTMLInputElement>('#email, #motdepasse').forEach((i) => (i.readOnly = true))
      const submit = form.querySelector<HTMLButtonElement>('button[type="submit"]')
      if (submit) submit.textContent = EN ? 'Confirm the code' : 'Valider le code'
      otp.focus()
    }
  })
})

// Page de vérification : le jeton arrive dans le fragment (#jeton=…), jamais envoyé dans l'URL au serveur.
const verifyBox = document.querySelector<HTMLElement>('[data-verify]')
if (verifyBox) {
  const token = new URLSearchParams(location.hash.slice(1)).get('jeton')
  history.replaceState(null, '', location.pathname) // efface le jeton de la barre d'adresse et de l'historique
  const show = (id: string, text?: string) => {
    document.querySelectorAll<HTMLElement>('[data-state]').forEach((el) => (el.hidden = !(el.dataset.state === id || (id === 'invalid' && el.dataset.state === 'resend'))))
    const el = document.querySelector<HTMLElement>(`[data-state="${id}"]`)
    if (el && text) {
      const p = el.querySelector('[data-detail]')
      if (p) p.textContent = text
    }
    el?.querySelector<HTMLElement>('h1')?.focus()
  }
  if (!token) show('resend')
  else {
    show('checking')
    fetch('/api/v1/auth/verify-email/', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'PocketManager' },
      body: JSON.stringify({ token }),
    })
      .then(async (r) => {
        const data = (await r.json().catch(() => ({}))) as { detail?: string; code?: string }
        if (r.ok) return show('ok', EN ? undefined : data.detail)
        // Titre selon la vraie cause : un lien abîmé n'est pas un serveur indisponible.
        const title = EN ? (r.status === 429 ? 'Too many attempts' : r.status >= 500 ? 'Service unavailable' : 'Invalid link') : r.status === 429 ? 'Trop de tentatives' : r.status >= 500 ? 'Service indisponible' : 'Lien non valable'
        const h1 = document.querySelector<HTMLElement>('[data-state="invalid"] h1')
        if (h1) h1.textContent = title
        show('invalid', EN ? say(data as { code?: string }, false) : data.detail)
        document.querySelector<HTMLElement>('[data-state="resend"]')!.hidden = r.status === 429
      })
      .catch(() => {
        const h1 = document.querySelector<HTMLElement>('[data-state="invalid"] h1')
        if (h1) h1.textContent = EN ? 'Server unreachable' : 'Serveur injoignable'
        show('invalid', EN ? 'The server is not responding. Check your connection, then open the link from the email again.' : 'Le serveur ne répond pas. Vérifiez votre connexion, puis rouvrez le lien depuis l’e-mail.')
      })
  }
}


// Nouveau mot de passe : le jeton arrive dans le fragment de l'adresse, jamais envoyé au serveur web.
const resetToken = document.querySelector<HTMLInputElement>('[data-reset-token]')
if (resetToken) {
  const t = new URLSearchParams(location.hash.slice(1)).get('jeton')
  history.replaceState(null, '', location.pathname)
  if (t) resetToken.value = t
  else {
    document.querySelector<HTMLFormElement>('form[data-reset]')!.hidden = true
    document.querySelector<HTMLElement>('[data-reset-missing]')!.hidden = false
  }
}

// Parrainage : /inscription.html?parrain=CODE. Le code est gardé pour la session (l'ami peut aller lire
// les conditions puis revenir) et envoyé avec l'inscription. Un code inconnu est simplement ignoré par le serveur.
{
  const field = document.querySelector<HTMLInputElement>('[data-ref]')
  if (field) {
    const fromUrl = new URLSearchParams(location.search).get('parrain')?.trim().toUpperCase() ?? ''
    let code = /^[A-Z0-9]{4,12}$/.test(fromUrl) ? fromUrl : ''
    try {
      if (code) sessionStorage.setItem('pm-parrain', code)
      else code = sessionStorage.getItem('pm-parrain') ?? ''
    } catch {
      /* stockage indisponible : le code de l'adresse suffit */
    }
    field.value = code
    const note = document.querySelector<HTMLElement>('[data-ref-note]')
    if (note && code) note.hidden = false
  }
}
