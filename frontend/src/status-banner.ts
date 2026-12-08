// Bandeau de maintenance des pages publiques : lit l'état de la plateforme (GET /api/v1/status/).
// Silencieux en cas d'erreur réseau : le site reste lisible.

type Status = { maintenance: boolean; message: string; registrationOpen: boolean; until: string | null; resume?: string }

const EN = document.documentElement.lang === 'en'
// Le message de maintenance est rédigé en français par l'équipe : en anglais, on n'affiche que l'heure de reprise.
const enResume = (until: string | null) =>
  until ? `Service resumes at ${new Date(until).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}.` : 'Service will resume very soon.'

export async function showStatusBanner() {
  try {
    const r = await fetch('/api/v1/status/', { credentials: 'same-origin' })
    if (!r.ok) return
    const s = (await r.json()) as Status
    // Inscriptions fermées (maintenance, puis jusqu'à ce que l'équipe les rouvre) : le formulaire le dit d'emblée.
    const signup = document.querySelector<HTMLFormElement>('form[data-endpoint="/api/v1/auth/register/"]')
    if (signup && (s.maintenance || !s.registrationOpen)) {
      const note = document.createElement('p')
      note.className = 'closed-note'
      note.setAttribute('role', 'status')
      note.textContent = EN ? (s.maintenance ? 'Sign-ups are paused during maintenance. Please come back a little later.' : 'Sign-ups are closed for now. Please come back soon.') : s.maintenance ? 'Les inscriptions sont suspendues pendant la maintenance. Revenez un peu plus tard.' : 'Les inscriptions sont fermées pour le moment. Revenez bientôt.'
      signup.before(note)
      signup.querySelectorAll<HTMLInputElement | HTMLButtonElement>('input, button').forEach((el) => (el.disabled = true))
    }
    // Connexion pendant la maintenance : on prévient avant que la personne tape son mot de passe.
    const login = document.querySelector<HTMLFormElement>('form[data-login]')
    if (login && s.maintenance) {
      const box = document.createElement('div')
      box.className = 'closed-note closed-note--login'
      box.setAttribute('role', 'status')
      const title = document.createElement('strong')
      title.textContent = EN ? 'PocketManager is under maintenance.' : 'PocketManager est en maintenance.'
      box.append(title, document.createElement('br'), document.createTextNode(EN ? enResume(s.until) : s.resume || 'Le service reprendra très bientôt.'), document.createElement('br'), document.createTextNode(EN ? 'Your data is safe. Only the team can sign in meanwhile.' : 'Vos données sont en sécurité. Seule l’équipe peut se connecter en attendant.'))
      login.before(box)
    }
    if (!s.maintenance) return
    const bar = document.createElement('div')
    bar.className = 'maint-banner'
    bar.setAttribute('role', 'status')
    const strong = document.createElement('strong')
    strong.textContent = EN ? 'Maintenance in progress. ' : 'Maintenance en cours. '
    bar.append(strong, document.createTextNode(EN ? enResume(s.until) : s.message))
    document.body.prepend(bar)
    // Un seul bandeau en haut de l'écran : pendant la maintenance, celui de l'offre (ou du site) s'efface.
    document.querySelector<HTMLElement>('p.banner')?.setAttribute('hidden', '')
  } catch {
    /* hors ligne : rien à afficher */
  }
}

const css = `.maint-banner{position:relative;z-index:var(--z-toast,500);padding:10px 16px;text-align:center;font:500 0.9375rem/1.4 var(--font-body,system-ui);background:var(--color-ink);color:var(--color-paper)}.maint-banner strong{font-weight:700;color:var(--p-wed,oklch(91.5% 0.064 98))}.closed-note{margin:16px 0;line-height:1.5;padding:12px 16px;border-radius:var(--radius-input,10px);background:var(--color-paper-3);color:var(--color-ink);font-weight:500}`
const style = document.createElement('style')
style.textContent = css
document.head.append(style)
void showStatusBanner()
