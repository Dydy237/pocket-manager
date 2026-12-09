// Tontine : bientôt disponible. L'accès passera par la vérification d'identité (KYC), ouverte dès maintenant.
import { useEffect, useState } from 'react'
import { useStore } from '../store'
import { api } from '../api'
import { shrinkPhoto } from '../image'
import { dateLong } from '../money'
import { Field, FormError, PageHead } from '../ui'

type DocKind = 'id_front' | 'id_back' | 'selfie'
const DOCS: { kind: DocKind; label: string; help: string }[] = [
  { kind: 'id_front', label: 'CNI, recto', help: 'Le côté avec votre photo. Toute la carte visible, sans reflet.' },
  { kind: 'id_back', label: 'CNI, verso', help: 'L’autre côté de la même carte.' },
  { kind: 'selfie', label: 'Votre photo', help: 'Votre visage de face, bien éclairé, en tenant votre CNI à côté.' },
]

export function Tontine() {
  const { user } = useStore()
  const k = user.kyc
  return (
    <>
      <PageHead title="Tontine" lead="Épargnez seul ou à plusieurs, avec des tours clairs et des cotisations suivies." actions={<img className="phead__art" src="/illus/tontine.svg" alt="" width="360" height="330" decoding="async" />} />

      <div className="soon-grid">
        <article className="soon-card">
          <span className="soon-badge">Bientôt disponible</span>
          <h2>Ma tontine</h2>
          <p>Mettez de côté un montant fixe chaque jour, semaine ou mois. Rappels automatiques, progression visible, argent bloqué jusqu’à la date choisie.</p>
          <ul className="soon-list"><li>Cotisation automatique par Orange Money ou MTN MoMo</li><li>Objectif et date de déblocage</li><li>Historique de chaque versement</li></ul>
        </article>
        <article className="soon-card">
          <span className="soon-badge">Bientôt disponible</span>
          <h2>Tontine de groupe</h2>
          <p>Créez un groupe, invitez vos proches, fixez la cotisation et l’ordre des tours. Chacun voit qui a payé et à qui revient la cagnotte.</p>
          <ul className="soon-list"><li>Membres vérifiés uniquement</li><li>Tours et bénéficiaires à l’avance</li><li>Relances des retardataires</li></ul>
        </article>
      </div>

      <section className="panel kyc" aria-labelledby="kyc-title">
        <h2 className="panel__title" id="kyc-title">Vérifier mon identité</h2>
        {k.status === 'approved' ? (
          <p className="kyc__state kyc__state--ok"><strong>Identité vérifiée.</strong> Vous ferez partie des premiers à accéder à la tontine dès son ouverture.</p>
        ) : k.status === 'pending' ? (
          <p className="kyc__state"><strong>Dossier en cours d’examen</strong>, envoyé le {dateLong(k.submittedAt!)}. Nous vous répondons par e-mail, en général sous 48 heures.</p>
        ) : (
          <>
            <p className="note">La tontine manipule de l’argent entre membres : chaque participant doit être une personne réelle et identifiée. Vos documents sont chiffrés, et seule l’équipe de vérification peut les voir.</p>
            {k.status === 'rejected' && <p className="kyc__state kyc__state--warn"><strong>Dossier à compléter :</strong> {k.reason}</p>}
            <KycForm />
          </>
        )}
      </section>
    </>
  )
}

function KycForm() {
  const { user, act } = useStore()
  const [city, setCity] = useState(user.kyc.city ?? '')
  const [phone, setPhone] = useState(user.kyc.phone ?? '')
  const [phone2, setPhone2] = useState(user.kyc.phone2 ?? '')
  const [files, setFiles] = useState<Partial<Record<DocKind, Blob>>>({})
  const [previews, setPreviews] = useState<Partial<Record<DocKind, string>>>({})
  const [err, setErr] = useState<string | null>(null)
  const [sending, setSending] = useState(false)

  useEffect(() => () => Object.values(previews).forEach((u) => u && URL.revokeObjectURL(u)), [previews])

  const pick = async (kind: DocKind, f: File | undefined) => {
    if (!f) return
    try {
      const blob = await shrinkPhoto(f)
      setFiles((x) => ({ ...x, [kind]: blob }))
      setPreviews((x) => ({ ...x, [kind]: URL.createObjectURL(blob) }))
      setErr(null)
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Photo illisible.')
    }
  }

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!city.trim() || !phone.trim()) return setErr('Indiquez votre ville et votre numéro de téléphone.')
    const missing = DOCS.find((d) => !files[d.kind])
    if (missing) return setErr(`Ajoutez la photo : ${missing.label}.`)
    const form = new FormData()
    form.set('city', city.trim())
    form.set('phone', phone.trim())
    form.set('phone_2', phone2.trim())
    for (const d of DOCS) form.set(d.kind, files[d.kind]!, `${d.kind}.jpg`)
    setSending(true)
    const msg = await act(() => api.upload('/auth/kyc/', form), 'Dossier envoyé. Nous vous répondons par e-mail.')
    setSending(false)
    setErr(msg)
  }

  return (
    <form className="form kyc__form" noValidate onSubmit={submit}>
      <div className="form__row form__row--3">
        <Field label="Ville">{(fid) => <input className="input" id={fid} autoComplete="address-level2" maxLength={80} value={city} onChange={(e) => setCity(e.target.value)} placeholder="Douala" />}</Field>
        <Field label="Téléphone (Mobile Money)" help="Le numéro qui recevra et enverra l’argent.">{(fid, d) => <input className="input" id={fid} aria-describedby={d} type="tel" inputMode="tel" autoComplete="tel" maxLength={20} value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="+237 6 90 00 00 00" />}</Field>
        <Field label="Second numéro (facultatif)">{(fid) => <input className="input" id={fid} type="tel" inputMode="tel" maxLength={20} value={phone2} onChange={(e) => setPhone2(e.target.value)} />}</Field>
      </div>
      <div className="kyc__docs">
        {DOCS.map((d) => (
          <label key={d.kind} className={`kyc__doc${previews[d.kind] ? ' has-photo' : ''}`}>
            <span className="kyc__doc-label">{d.label}</span>
            {previews[d.kind] ? <img src={previews[d.kind]} alt={`Aperçu : ${d.label}`} /> : <span className="kyc__doc-empty" aria-hidden="true">+</span>}
            <span className="kyc__doc-help">{previews[d.kind] ? 'Toucher pour changer' : d.help}</span>
            <input type="file" accept="image/jpeg,image/png,image/webp" capture={d.kind === 'selfie' ? 'user' : 'environment'} onChange={(e) => void pick(d.kind, e.target.files?.[0])} />
          </label>
        ))}
      </div>
      <FormError msg={err} />
      <div className="form__actions">
        <button className="btn btn--primary" type="submit" disabled={sending} aria-busy={sending}>{sending ? 'Envoi…' : 'Envoyer mon dossier'}</button>
      </div>
    </form>
  )
}
