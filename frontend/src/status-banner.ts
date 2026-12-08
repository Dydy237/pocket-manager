// Bandeau de maintenance des pages publiques : lit l'état de la plateforme (GET /api/v1/status/).
// Silencieux en cas d'erreur réseau : le site reste lisible.

type Status = { maintenance: boolean; message: string; registrationOpen: boolean; until: string | null }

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
      note.textContent = s.maintenance ? 'Les inscriptions sont suspendues pendant la maintenance. Revenez un peu plus tard.' : 'Les inscriptions sont fermées pour le moment. Revenez bientôt.'
      signup.before(note)
      signup.querySelectorAll<HTMLInputElement | HTMLButtonElement>('input, button').forEach((el) => (el.disabled = true))
    }
    if (!s.maintenance) return
    const bar = document.createElement('div')
    bar.className = 'maint-banner'
    bar.setAttribute('role', 'status')
    const strong = document.createElement('strong')
    strong.textContent = 'Maintenance en cours. '
    bar.append(strong, document.createTextNode(s.message))
    if (s.until) {
      const at = new Date(s.until).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }).replace(':', ' h ')
      bar.append(document.createTextNode(` Retour prévu à ${at}.`))
    }
    document.body.prepend(bar)
  } catch {
    /* hors ligne : rien à afficher */
  }
}

const css = `.maint-banner{position:relative;z-index:var(--z-toast,500);padding:10px 16px;text-align:center;font:500 0.9375rem/1.4 var(--font-body,system-ui);background:var(--color-ink);color:var(--color-paper)}.maint-banner strong{font-weight:700;color:var(--p-wed,oklch(91.5% 0.064 98))}.closed-note{margin:16px 0 0;padding:12px 16px;border-radius:var(--radius-input,10px);background:var(--color-paper-3);color:var(--color-ink);font-weight:500}`
const style = document.createElement('style')
style.textContent = css
document.head.append(style)
void showStatusBanner()
