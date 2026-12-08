// Parrainage : un lien à partager ; chaque filleul qui confirme son e-mail rapporte le bonus fixé par l'équipe.
import { useState } from 'react'
import { useStore } from '../store'
import { dateShort, fmt } from '../money'
import { Empty, PageHead } from '../ui'

/** Offre de Noël affichée jusqu'au 6 janvier inclus. */
export const christmasPromo = () => Date.now() < Date.parse('2027-01-07T00:00:00+01:00')

export function Referral() {
  const { user, say } = useStore()
  const r = user.referral
  const [copied, setCopied] = useState(false)
  const text = `Je gère mon argent avec PocketManager : budgets, épargne, dettes, tout au même endroit. Inscris-toi avec mon lien : ${r.link}`

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(r.link)
      setCopied(true)
      say('Lien copié.')
      setTimeout(() => setCopied(false), 2500)
    } catch {
      say('Copie impossible : sélectionnez le lien et copiez-le.')
    }
  }
  const share = async () => {
    if (navigator.share) {
      try {
        await navigator.share({ title: 'PocketManager', text, url: r.link })
      } catch {
        /* partage annulé */
      }
    } else void copy()
  }

  return (
    <>
      <PageHead title="Parrainage" lead={`${fmt(r.bonus)} FCFA de bonus pour chaque ami qui crée son compte et confirme son e-mail.`} />

      {christmasPromo() && (
        <aside className="xmas-card" aria-label="Offre de Noël">
          <p className="xmas-card__kicker">Offre de Noël, jusqu’au 6 janvier</p>
          <p className="xmas-card__title">Invitez vos proches pour les fêtes : {fmt(r.bonus)} FCFA par ami inscrit, sans limite.</p>
        </aside>
      )}

      <dl className="stats stats--3">
        <div><dt>Bonus gagné</dt><dd className="num">{fmt(r.total)} FCFA</dd></div>
        <div><dt>Amis inscrits et confirmés</dt><dd className="num">{r.confirmed}</dd></div>
        <div><dt>En attente</dt><dd className="num">{r.pending}</dd></div>
      </dl>

      <section className="panel ref">
        <h2 className="panel__title">Mon lien de parrainage</h2>
        <div className="ref__link">
          <input className="input" readOnly value={r.link} aria-label="Lien de parrainage" onFocus={(e) => e.target.select()} />
          <button type="button" className="btn btn--quiet" onClick={() => void copy()}>{copied ? 'Copié' : 'Copier'}</button>
        </div>
        <p className="muted">Votre code : <strong className="ref__code">{r.code}</strong></p>
        <div className="ref__share">
          <a className="btn btn--primary" href={`https://wa.me/?text=${encodeURIComponent(text)}`} target="_blank" rel="noopener noreferrer">Partager sur WhatsApp</a>
          <button type="button" className="btn btn--ghost" onClick={() => void share()}>Autres applications</button>
        </div>
        <ol className="ref__steps">
          <li><strong>Partagez</strong> votre lien avec un ami.</li>
          <li><strong>Il s’inscrit</strong> et confirme son adresse e-mail.</li>
          <li><strong>Vous gagnez {fmt(r.bonus)} FCFA</strong>, cumulés sur votre compte.</li>
        </ol>
        <p className="note muted">Le bonus se cumule dès maintenant. Il pourra être retiré vers Orange Money ou MTN MoMo dès l’ouverture des paiements, bientôt disponible.</p>
      </section>

      <section className="panel">
        <h2 className="panel__title">Mes filleuls</h2>
        {r.recent.length === 0 ? (
          <Empty title="Pas encore de filleul" text="Partagez votre lien : vos amis apparaîtront ici dès leur inscription." />
        ) : (
          <ul className="ref__list">
            {r.recent.map((f, i) => (
              <li key={i}>
                <span>{f.name}</span>
                <span className="muted">{dateShort(f.date)}</span>
                {f.status === 'earned' ? <span className="tag tag--green">+{fmt(f.bonus)} FCFA</span> : <span className="tag tag--grey">{{ pending: 'E-mail à confirmer', flagged: 'En vérification', cancelled: 'Non retenu' }[f.status]}</span>}
              </li>
            ))}
          </ul>
        )}
      </section>
    </>
  )
}
