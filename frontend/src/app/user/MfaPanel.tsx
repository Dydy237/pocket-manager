// Double authentification : activer (QR code + code de confirmation + codes de secours), ou désactiver.
// Obligatoire pour l'équipe : sans elle, l'espace Admin reste fermé.
import { useState } from 'react'
import { useStore } from '../store'
import { api, ApiError } from '../api'
import { Field, FormError } from '../ui'

type Step = { kind: 'idle' } | { kind: 'scan'; qr: string; secret: string } | { kind: 'codes'; codes: string[] } | { kind: 'disable' }

export function MfaPanel() {
  const { user, reload, say } = useStore()
  const [step, setStep] = useState<Step>({ kind: 'idle' })
  const [code, setCode] = useState('')
  const [pw, setPw] = useState('')
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const on = user.mfa

  const call = async (f: () => Promise<void>) => {
    setBusy(true)
    setErr(null)
    try {
      await f()
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : 'Cela n’a pas abouti.')
    } finally {
      setBusy(false)
    }
  }
  const start = () => call(async () => {
    const r = await api.post<{ qr: string; secret: string }>('/auth/mfa/setup/')
    setCode('')
    setStep({ kind: 'scan', ...r })
  })
  const confirm = (e: React.FormEvent) => {
    e.preventDefault()
    void call(async () => {
      const r = await api.post<{ backupCodes: string[] }>('/auth/mfa/confirm/', { code: code.replace(/\s/g, '') })
      setStep({ kind: 'codes', codes: r.backupCodes })
    })
  }
  const disable = (e: React.FormEvent) => {
    e.preventDefault()
    void call(async () => {
      await api.post('/auth/mfa/disable/', { password: pw, code: code.replace(/\s/g, '') })
      setPw('')
      setCode('')
      setStep({ kind: 'idle' })
      say('Double authentification désactivée.')
      await reload()
    })
  }

  return (
    <section className="panel mfa" aria-labelledby="mfa-title">
      <h2 className="panel__title" id="mfa-title">Double authentification</h2>
      {step.kind === 'idle' && (
        <>
          <p className="muted">
            {on
              ? 'Active : à chaque connexion, un code de votre application d’authentification est demandé en plus du mot de passe.'
              : user.profile.isStaff
                ? 'Obligatoire pour l’équipe : l’espace Admin reste fermé tant qu’elle n’est pas active. Il vous faut une application comme Google Authenticator ou Microsoft Authenticator.'
                : 'Protégez votre compte même si votre mot de passe fuit : un code à 6 chiffres, donné par une application comme Google Authenticator, sera demandé à chaque connexion.'}
          </p>
          <div className="form__actions">
            {on ? <button type="button" className="btn btn--ghost" onClick={() => { setCode(''); setStep({ kind: 'disable' }) }}>Désactiver</button> : <button type="button" className="btn btn--primary" disabled={busy} onClick={() => void start()}>Activer la double authentification</button>}
          </div>
        </>
      )}

      {step.kind === 'scan' && (
        <form className="form mfa__scan" noValidate onSubmit={confirm}>
          <ol className="mfa__steps">
            <li>Ouvrez votre application d’authentification et ajoutez un compte.</li>
            <li>Scannez ce QR code, ou tapez la clé à la main.</li>
            <li>Entrez le code à 6 chiffres qu’elle affiche.</li>
          </ol>
          <img className="mfa__qr" src={step.qr} width={192} height={192} alt="QR code à scanner avec votre application d’authentification" />
          <p className="mfa__secret">Clé : <code>{step.secret}</code></p>
          <Field label="Code à 6 chiffres">{(fid) => <input className="input input--num" id={fid} inputMode="numeric" autoComplete="one-time-code" maxLength={7} value={code} onChange={(e) => setCode(e.target.value)} autoFocus />}</Field>
          <FormError msg={err} />
          <div className="form__actions">
            <button type="button" className="btn btn--ghost" onClick={() => setStep({ kind: 'idle' })}>Annuler</button>
            <button type="submit" className="btn btn--primary" disabled={busy || code.replace(/\s/g, '').length !== 6}>Confirmer</button>
          </div>
        </form>
      )}

      {step.kind === 'codes' && (
        <div className="form">
          <p><strong>Double authentification activée.</strong> Notez ces codes de secours et gardez-les hors du téléphone. Chacun permet une connexion si vous perdez votre téléphone. Ils ne seront plus affichés.</p>
          <ul className="mfa__codes">{step.codes.map((c) => <li key={c}><code>{c}</code></li>)}</ul>
          <div className="form__actions">
            <button type="button" className="btn btn--quiet" onClick={() => void navigator.clipboard?.writeText(step.codes.join('\n')).then(() => say('Codes copiés.'), () => undefined)}>Copier les codes</button>
            <button type="button" className="btn btn--primary" onClick={() => { setStep({ kind: 'idle' }); void reload() }}>J’ai noté mes codes</button>
          </div>
        </div>
      )}

      {step.kind === 'disable' && (
        <form className="form" noValidate onSubmit={disable}>
          <p className="muted">{user.profile.isStaff ? 'Attention : sans double authentification, l’espace Admin se fermera.' : 'Votre compte ne sera plus protégé que par le mot de passe.'}</p>
          <div className="form__row">
            <Field label="Mot de passe actuel">{(fid) => <input className="input" id={fid} type="password" autoComplete="current-password" value={pw} onChange={(e) => setPw(e.target.value)} />}</Field>
            <Field label="Code ou code de secours">{(fid) => <input className="input" id={fid} inputMode="numeric" autoComplete="one-time-code" maxLength={11} value={code} onChange={(e) => setCode(e.target.value)} />}</Field>
          </div>
          <FormError msg={err} />
          <div className="form__actions">
            <button type="button" className="btn btn--ghost" onClick={() => setStep({ kind: 'idle' })}>Annuler</button>
            <button type="submit" className="btn btn--primary" disabled={busy}>Désactiver</button>
          </div>
        </form>
      )}
    </section>
  )
}
