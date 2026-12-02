// Pocket AI : interface de conversation, prête à être reliée à l'API.
//
// BRANCHEMENT (à faire côté backend Django, jamais ici) :
//   1. Créer l'endpoint POST /api/v1/ai/chat/ qui appelle le fournisseur d'IA.
//      La clé API reste sur le serveur, dans une variable d'environnement.
//   2. Renseigner data-endpoint="/api/v1/ai/chat/" sur [data-chat] dans
//      src/pages/bodies/pocket-ai.html, puis relancer build-pages.mjs.
//
// Contrat attendu :
//   requête  : { "message": string, "history": [{ "role": "user" | "assistant", "content": string }] }
//   réponse  : { "reply": string }
//   erreurs  : 401 (non connecté), 429 (limite de questions atteinte), 5xx

type Turn = { role: 'user' | 'assistant'; content: string }

const box = document.querySelector<HTMLElement>('[data-chat]')
const log = box?.querySelector<HTMLOListElement>('[data-chatlog]')
const form = box?.querySelector<HTMLFormElement>('[data-composer]')
const input = form?.querySelector<HTMLInputElement>('input[name="question"]')
const send = form?.querySelector<HTMLButtonElement>('button[type="submit"]')
const history: Turn[] = []

function add(kind: 'user' | 'ai' | 'note', text: string): HTMLLIElement {
  const li = document.createElement('li')
  li.className = `msg msg--${kind}`
  li.textContent = text
  log?.append(li)
  log?.scrollTo({ top: log.scrollHeight })
  return li
}

function setBusy(on: boolean) {
  if (!send || !input) return
  send.disabled = on
  send.toggleAttribute('aria-busy', on)
  box?.querySelectorAll<HTMLButtonElement>('[data-ask]').forEach((b) => (b.disabled = on))
}

const errorText: Record<number, string> = {
  401: 'Connectez-vous pour interroger Pocket AI sur votre compte.',
  429: 'Vous avez atteint la limite de questions du jour. Réessayez demain.',
}

async function ask(question: string) {
  const q = question.trim()
  if (!q || !box) return
  add('user', q)
  const endpoint = box.dataset.endpoint
  if (!endpoint) {
    add('note', 'Pocket AI répond avec les chiffres de votre compte : créez un compte gratuit ou connectez-vous pour lui poser vos questions.')
    return
  }
  history.push({ role: 'user', content: q })
  setBusy(true)
  const pending = add('ai', 'Pocket AI regarde vos opérations…')
  pending.classList.add('msg--pending')
  try {
    const r = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify({ message: q, history: history.slice(-10) }),
    })
    if (!r.ok) throw r.status
    const data = (await r.json()) as { reply?: string }
    const reply = data.reply?.trim() || 'Je n’ai pas de réponse à cette question.'
    pending.classList.remove('msg--pending')
    pending.textContent = reply
    history.push({ role: 'assistant', content: reply })
  } catch (status) {
    pending.remove()
    history.pop()
    add('note', errorText[status as number] ?? 'Pocket AI ne répond pas pour le moment. Réessayez dans une minute.')
  } finally {
    setBusy(false)
    input?.focus()
  }
}

form?.addEventListener('submit', (e) => {
  e.preventDefault()
  if (!input?.value.trim()) {
    input?.focus()
    return
  }
  const q = input.value
  input.value = ''
  void ask(q)
})

box?.querySelectorAll<HTMLButtonElement>('[data-ask]').forEach((b) =>
  b.addEventListener('click', () => void ask(b.textContent ?? '')),
)
