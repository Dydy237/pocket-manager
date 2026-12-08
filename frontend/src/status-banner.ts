// Bandeau de maintenance des pages publiques : lit l'état de la plateforme (GET /api/v1/status/).
// Silencieux en cas d'erreur réseau : le site reste lisible.

type Status = { maintenance: boolean; message: string }

export async function showStatusBanner() {
  try {
    const r = await fetch('/api/v1/status/', { credentials: 'same-origin' })
    if (!r.ok) return
    const s = (await r.json()) as Status
    if (!s.maintenance) return
    const bar = document.createElement('div')
    bar.className = 'maint-banner'
    bar.setAttribute('role', 'status')
    const strong = document.createElement('strong')
    strong.textContent = 'Maintenance en cours. '
    bar.append(strong, document.createTextNode(s.message))
    document.body.prepend(bar)
  } catch {
    /* hors ligne : rien à afficher */
  }
}

const css = `.maint-banner{position:relative;z-index:var(--z-toast,500);padding:10px 16px;text-align:center;font:500 0.9375rem/1.4 var(--font-body,system-ui);background:oklch(28% 0.05 165);color:oklch(98% 0.01 90)}.maint-banner strong{font-weight:700;color:oklch(86% 0.12 85)}`
const style = document.createElement('style')
style.textContent = css
document.head.append(style)
void showStatusBanner()
