// Pocket AI dans l'application. Le backend recevra la question et calculera lui-même les
// indicateurs depuis PostgreSQL ; l'IA ne reçoit que ces indicateurs, jamais un accès SQL.
// Contrat de l'endpoint : voir src/pages/chat.ts (POST { message, history } -> { reply }).
import { useEffect, useRef, useState } from 'react'
import { useStore } from '../store'
import { budgetUsage, byCategory, periodOf, sums } from '../engine'
import { fmt, thisMonth } from '../money'
import { PageHead } from '../ui'

const ENDPOINT = '' // à renseigner : '/api/v1/ai/chat/'

type Msg = { role: 'user' | 'assistant' | 'note'; content: string }

const SUGGESTIONS = ['Combien ai-je dépensé ce mois-ci ?', 'Quelle est ma plus grosse catégorie de dépenses ?', 'Combien puis-je économiser ce mois-ci ?', 'Aide-moi à construire un budget de 100 000 FCFA']

export function Assistant() {
  const { user, admin } = useStore()
  const [msgs, setMsgs] = useState<Msg[]>([])
  const [q, setQ] = useState('')
  const [busy, setBusy] = useState(false)
  const end = useRef<HTMLLIElement>(null)
  useEffect(() => {
    end.current?.scrollIntoView({ block: 'nearest' })
  }, [msgs])

  // Ce que le serveur enverra à l'IA : des indicateurs calculés, pas les opérations brutes.
  const p = periodOf('month')
  const s = sums(user, p)
  const top = byCategory(user, p)[0]
  const usage = budgetUsage(user, thisMonth())

  const ask = async (text: string) => {
    const question = text.trim()
    if (!question || busy) return
    setQ('')
    setMsgs((m) => [...m, { role: 'user', content: question }])
    if (!ENDPOINT) {
      setMsgs((m) => [...m, { role: 'note', content: 'Pocket AI n’est pas encore relié à son modèle : votre question n’a pas été envoyée.' }])
      return
    }
    setBusy(true)
    try {
      const history = msgs.filter((x) => x.role !== 'note').slice(-10)
      const r = await fetch(ENDPOINT, { method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'include', body: JSON.stringify({ message: question, history }) })
      if (!r.ok) throw r.status
      const data = (await r.json()) as { reply?: string }
      setMsgs((m) => [...m, { role: 'assistant', content: data.reply?.trim() || 'Je n’ai pas de réponse à cette question.' }])
    } catch (status) {
      setMsgs((m) => [...m, { role: 'note', content: status === 429 ? 'Limite de questions du jour atteinte. Réessayez demain.' : 'Pocket AI ne répond pas pour le moment. Réessayez dans une minute.' }])
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <PageHead title="Pocket AI" lead={`Jusqu’à ${admin.config.aiDailyQuota} questions par jour. Il répond avec vos chiffres et ne remplace pas un conseiller financier.`} />
      <div className="assistant">
        <section className="chat panel" aria-label="Conversation">
          <ol className="chatlog" role="log" aria-live="polite">
            {msgs.length === 0 && <li className="msg msg--note">Posez une question sur votre argent, en français. Pocket AI distingue ce qu’il sait de ce qu’il estime.</li>}
            {msgs.map((m, i) => <li key={i} className={`msg msg--${m.role === 'assistant' ? 'ai' : m.role}`}>{m.content}</li>)}
            {busy && <li className="msg msg--ai msg--pending">Pocket AI regarde vos opérations…</li>}
            <li ref={end} aria-hidden="true" />
          </ol>
          <form className="composer" onSubmit={(e) => { e.preventDefault(); void ask(q) }}>
            <div className="chips">
              {SUGGESTIONS.map((x) => <button key={x} type="button" className="chip chip--btn" disabled={busy} onClick={() => void ask(x)}>{x}</button>)}
            </div>
            <div className="composer__row">
              <label className="visually-hidden" htmlFor="ai-q">Votre question</label>
              <input id="ai-q" className="input" value={q} maxLength={500} placeholder="Posez votre question" onChange={(e) => setQ(e.target.value)} />
              <button className="btn btn--primary" type="submit" disabled={busy} aria-busy={busy}>Envoyer</button>
            </div>
          </form>
        </section>
        <aside className="panel">
          <h2 className="panel__title">Ce que Pocket AI verra</h2>
          <p className="muted">Des chiffres calculés sur votre compte, rien d’autre.</p>
          <ul className="mini">
            <li><span>Revenus du mois</span><span className="num">{fmt(s.income)}</span></li>
            <li><span>Dépenses du mois</span><span className="num">{fmt(s.expense)}</span></li>
            {top && <li><span>Première catégorie</span><span>{top.name}</span></li>}
            {usage && <li><span>Budget utilisé</span><span className="num">{usage.pct}&nbsp;%</span></li>}
          </ul>
        </aside>
      </div>
    </>
  )
}
