// Langue : le choix FR/EN est retenu ; un téléphone réglé en anglais se voit proposer la version anglaise.
// Rien n'est envoyé au serveur ; le choix vit dans le navigateur (localStorage).

const KEY = 'pm-lang'
const pageLang = document.documentElement.lang === 'en' ? 'en' : 'fr'

const read = () => {
  try {
    return localStorage.getItem(KEY)
  } catch {
    return null
  }
}
const remember = (v: string) => {
  try {
    localStorage.setItem(KEY, v)
  } catch {
    /* stockage indisponible : on redemandera */
  }
}

document.querySelectorAll<HTMLAnchorElement>('[data-lang-switch]').forEach((a) => a.addEventListener('click', () => remember(a.dataset.langSwitch ?? 'fr')))

const other = document.querySelector<HTMLAnchorElement>('[data-lang-switch="en"]')
if (pageLang === 'fr' && other && !read() && navigator.languages?.some((l) => l.toLowerCase().startsWith('en')) && !navigator.languages[0].toLowerCase().startsWith('fr')) {
  const box = document.createElement('div')
  box.className = 'lang-hint'
  box.setAttribute('role', 'region')
  box.setAttribute('aria-label', 'Language')
  box.lang = 'en'
  const link = document.createElement('a')
  link.href = other.href
  link.textContent = 'Read PocketManager in English'
  link.addEventListener('click', () => remember('en'))
  const stay = document.createElement('button')
  stay.type = 'button'
  stay.lang = 'fr'
  stay.textContent = 'Rester en français'
  stay.addEventListener('click', () => {
    remember('fr')
    box.remove()
  })
  box.append(link, stay)
  document.body.append(box)
}
