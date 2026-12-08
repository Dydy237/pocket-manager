// Pocket AI sur le site public : un visiteur, avec ou sans compte, peut poser une question.
// Endpoint : POST /api/v1/ai/public-chat/ { message, history } -> { reply }
// Le serveur ne voit aucun compte ici ; il limite à 5 questions par heure et par adresse,
// avec un plafond global par jour. Les messages d'erreur viennent du serveur, en français.

type Turn = { role: 'user' | 'assistant'; content: string }

const EN = document.documentElement.lang === 'en'
const box = document.querySelector<HTMLElement>('[data-chat]')
const log = box?.querySelector<HTMLOListElement>('[data-chatlog]')
const form = box?.querySelector<HTMLFormElement>('[data-composer]')
const input = form?.querySelector<HTMLInputElement>('input[name="question"]')
const send = form?.querySelector<HTMLButtonElement>('button[type="submit"]')
const history: Turn[] = []

/** Ajoute un message. Le texte passe toujours par textContent : jamais interprété comme du HTML. */
function add(kind: 'user' | 'ai' | 'note', text: string): HTMLElement {
  const li = document.createElement('li')
  let bubble: HTMLElement = li
  if (kind === 'ai') {
    li.className = 'msg-row'
    const mark = Object.assign(document.createElement('img'), { src: '/pocket-ai.png', width: 28, height: 28, alt: '', className: 'ai-badge ai-badge--sm' })
    bubble = Object.assign(document.createElement('span'), { className: 'msg msg--ai' })
    li.append(mark, bubble)
  } else {
    li.className = `msg msg--${kind}`
  }
  bubble.textContent = text
  log?.append(li)
  log?.scrollTo({ top: log.scrollHeight })
  return bubble
}

function setBusy(on: boolean) {
  if (!send || !input) return
  send.disabled = on
  send.toggleAttribute('aria-busy', on)
  box?.querySelectorAll<HTMLButtonElement>('[data-ask]').forEach((b) => (b.disabled = on))
}

async function ask(question: string) {
  const q = question.trim()
  const endpoint = box?.dataset.endpoint
  if (!q || !box || !endpoint) return
  add('user', q)
  setBusy(true)
  const pending = add('ai', EN ? 'Pocket AI is thinking…' : 'Pocket AI réfléchit…')
  pending.classList.add('msg--pending')
  try {
    const r = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'PocketManager' },
      credentials: 'omit', // aucune session n'est envoyée : le site public ne touche à aucun compte
      body: JSON.stringify({ message: q, history: history.slice(-4) }),
    })
    const data = (await r.json().catch(() => ({}))) as { reply?: string; detail?: string }
    if (!r.ok) throw new Error((EN ? '' : data.detail) || (EN ? 'Pocket AI is not responding right now. Please try again in a minute.' : 'Pocket AI ne répond pas pour le moment. Réessayez dans une minute.'))
    const reply = data.reply?.trim() || (EN ? 'I do not have an answer to that question.' : 'Je n’ai pas de réponse à cette question.')
    pending.classList.remove('msg--pending')
    pending.textContent = reply
    history.push({ role: 'user', content: q }, { role: 'assistant', content: reply })
  } catch (e) {
    pending.closest('li')?.remove()
    add('note', e instanceof Error && !(e instanceof TypeError) ? e.message : EN ? 'The server is not responding. Check your connection, then try again.' : 'Le serveur ne répond pas. Vérifiez votre connexion, puis réessayez.')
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

box?.querySelectorAll<HTMLButtonElement>('[data-ask]').forEach((b) => b.addEventListener('click', () => void ask(b.textContent ?? '')))
