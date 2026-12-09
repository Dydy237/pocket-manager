// Aide et contact : écrire à l'équipe depuis l'application, suivre ses demandes et les réponses.
import { useCallback, useEffect, useState } from 'react'
import { useStore } from '../store'
import { api, ApiError, id } from '../api'
import type { SupportTicket } from '../types'
import { dateShort, time } from '../money'
import { Empty, Field, FormError, PageHead, PhoneIcon } from '../ui'

const TOPICS: [string, string][] = [
  ['money', 'Portefeuilles et opérations'],
  ['account', 'Mon compte'],
  ['kyc', 'Vérification d’identité'],
  ['referral', 'Parrainage'],
  ['bug', 'Un problème dans l’application'],
  ['idea', 'Une idée'],
  ['other', 'Autre'],
]
const STATUS = { open: 'En attente de l’équipe', answered: 'Répondu', closed: 'Clos' } as const

export function Help() {
  const [tickets, setTickets] = useState<SupportTicket[] | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const load = useCallback(async () => {
    try {
      setTickets(await api.get<SupportTicket[]>('/support/'))
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : 'Chargement impossible.')
    }
  }, [])
  useEffect(() => {
    void load()
  }, [load])

  return (
    <>
      <PageHead title="Aide et contact" icon={<PhoneIcon />} lead="Une question, un souci, une idée ? Écrivez-nous : l’équipe répond ici et par e-mail, en général dans la journée." />
      <section className="panel help-quick">
        <h2 className="panel__title">Réponses rapides</h2>
        <ul className="help-links">
          <li><a href="/questions.html">Questions fréquentes</a></li>
          <li><a href="#/parametres">Mot de passe, notifications, appareils connectés</a></li>
          <li><a href="#/tontine">Vérification d’identité et tontine</a></li>
          <li><a href="#/parrainage">Parrainage et bonus</a></li>
        </ul>
      </section>
      <NewTicket onSent={load} />
      <section className="panel">
        <h2 className="panel__title">Mes demandes</h2>
        <FormError msg={err} />
        {!tickets ? <p className="muted">Chargement…</p> : tickets.length === 0 ? <Empty title="Aucune demande" text="Vos messages à l’équipe et ses réponses apparaîtront ici." /> : (
          <ul className="tickets">{tickets.map((t) => <TicketItem key={t.id} t={t} onChange={load} />)}</ul>
        )}
      </section>
    </>
  )
}

function NewTicket({ onSent }: { onSent: () => void }) {
  const { say } = useStore()
  const [topic, setTopic] = useState('money')
  const [subject, setSubject] = useState('')
  const [body, setBody] = useState('')
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const send = async (e: React.FormEvent) => {
    e.preventDefault()
    setBusy(true)
    try {
      await api.post('/support/', { topic, subject, body })
      setSubject('')
      setBody('')
      setErr(null)
      say('Message envoyé. L’équipe vous répond ici et par e-mail.')
      onSent()
    } catch (er) {
      setErr(er instanceof ApiError ? er.message : 'L’envoi n’a pas abouti.')
    } finally {
      setBusy(false)
    }
  }
  return (
    <section className="panel">
      <h2 className="panel__title">Écrire à l’équipe</h2>
      <form className="form" noValidate onSubmit={send}>
        <div className="form__row">
          <Field label="Sujet">{(fid) => <select className="input" id={fid} value={topic} onChange={(e) => setTopic(e.target.value)}>{TOPICS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>}</Field>
          <Field label="Objet">{(fid) => <input className="input" id={fid} maxLength={120} value={subject} onChange={(e) => setSubject(e.target.value)} placeholder="Mon solde Orange Money ne correspond pas" />}</Field>
        </div>
        <Field label="Message" help="Décrivez ce qui se passe. Ne donnez jamais votre mot de passe ni un code reçu par SMS.">{(fid, d) => <textarea className="input" id={fid} aria-describedby={d} rows={5} maxLength={3000} value={body} onChange={(e) => setBody(e.target.value)} />}</Field>
        <FormError msg={err} />
        <div className="form__actions"><button className="btn btn--primary" type="submit" disabled={busy} aria-busy={busy}>{busy ? 'Envoi…' : 'Envoyer'}</button></div>
      </form>
    </section>
  )
}

function TicketItem({ t, onChange }: { t: SupportTicket; onChange: () => void }) {
  const [reply, setReply] = useState('')
  const [err, setErr] = useState<string | null>(null)
  const send = async (e: React.FormEvent) => {
    e.preventDefault()
    try {
      await api.post(`/support/${id(t.id)}/`, { body: reply })
      setReply('')
      setErr(null)
      onChange()
    } catch (er) {
      setErr(er instanceof ApiError ? er.message : 'L’envoi n’a pas abouti.')
    }
  }
  return (
    <li className="ticket">
      <details open={t.status === 'answered'}>
        <summary>
          <span className="ticket__subject">{t.subject}</span>
          <span className={`tag${t.status === 'answered' ? ' tag--green' : ' tag--grey'}`}>{STATUS[t.status]}</span>
          <span className="muted ticket__date">{dateShort(t.updatedAt)}</span>
        </summary>
        <ol className="thread">
          {t.messages.map((m, i) => (
            <li key={i} className={`thread__msg${m.fromStaff ? ' is-staff' : ''}`}>
              <p className="thread__who">{m.fromStaff ? 'Équipe PocketManager' : 'Vous'} · {dateShort(m.at)} à {time(m.at)}</p>
              <p className="thread__body">{m.body}</p>
            </li>
          ))}
        </ol>
        {t.status !== 'closed' && (
          <form className="inline-form thread__reply" noValidate onSubmit={send}>
            <label className="visually-hidden" htmlFor={`r-${t.id}`}>Répondre</label>
            <textarea className="input" id={`r-${t.id}`} rows={2} maxLength={3000} value={reply} onChange={(e) => setReply(e.target.value)} placeholder="Répondre…" />
            <button className="btn btn--quiet" type="submit" disabled={reply.trim().length < 2}>Envoyer</button>
          </form>
        )}
        <FormError msg={err} />
      </details>
    </li>
  )
}
