// Mesure d'audience interne : une visite = un petit envoi (page et source), sans cookie ni identifiant.
// Respecte « Ne pas me suivre » (DNT / Global Privacy Control) : rien n'est envoyé.

const nav = navigator as Navigator & { globalPrivacyControl?: boolean }
if (nav.doNotTrack !== '1' && !nav.globalPrivacyControl && 'sendBeacon' in navigator) {
  const q = new URLSearchParams(location.search)
  let source = q.get('utm_source') || (q.get('parrain') ? 'parrainage' : '')
  if (!source && document.referrer) {
    try {
      const host = new URL(document.referrer).hostname
      if (host !== location.hostname) source = host
    } catch {
      /* référent illisible : accès direct */
    }
  }
  const body = new Blob([JSON.stringify({ p: location.pathname, s: source })], { type: 'application/json' })
  navigator.sendBeacon('/api/v1/t/', body)
}
