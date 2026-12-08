import { useEffect, useRef, useState } from 'react'
import { useStore } from '../store'
import { cmd } from '../commands'
import { api, ApiError } from '../api'
import type { Profile } from '../types'
import { Dialog, Field, FormError, PageHead, Seg } from '../ui'
import { Avatar } from '../Shell'
import { dateLong, dateShort, time } from '../money'
import { canInstall, install, onInstallChange } from '../../pwa'
import { PushPanel } from './PushPanel'
import { PhotoCropper } from './PhotoCropper'
import { MfaPanel } from './MfaPanel'

const MAX_PHOTO = 20 * 1024 * 1024 // photo d'origine ; après cadrage elle ne pèse que quelques centaines de Ko
const PHOTO_TYPES = ['image/jpeg', 'image/png', 'image/webp']

export function Settings() {
  const { user, act, say } = useStore()
  const [p, setP] = useState<Profile>(user.profile)
  const [perr, setPerr] = useState<string | null>(null)
  const [catName, setCatName] = useState('')
  const [catKind, setCatKind] = useState<'income' | 'expense'>('expense')
  const [cerr, setCerr] = useState<string | null>(null)
  const [del, setDel] = useState(false)
  const [delPw, setDelPw] = useState('')
  const [delErr, setDelErr] = useState<string | null>(null)
  const custom = user.categories.filter((c) => !c.system)

  const saveProfile = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!p.name.trim()) return setPerr('Indiquez votre nom.')
    setPerr(await act(() => cmd.updateProfile({ name: p.name.trim(), currency: p.currency, remind_entry: p.remindEntry }), 'Profil enregistré.'))
  }

  const exportJSON = () => {
    const { profile, ...data } = user
    const out = { exportéLe: new Date().toISOString(), profil: { nom: profile.name, email: profile.email, devise: profile.currency }, ...data }
    const url = URL.createObjectURL(new Blob([JSON.stringify(out, null, 2)], { type: 'application/json' }))
    Object.assign(document.createElement('a'), { href: url, download: `pocketmanager-mes-donnees-${new Date().toISOString().slice(0, 10)}.json` }).click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
    say('Toutes vos données ont été exportées.')
  }

  const deleteAccount = async (e: React.FormEvent) => {
    e.preventDefault()
    try {
      await cmd.deleteAccount(delPw)
      location.assign('/')
    } catch (err) {
      setDelErr(err instanceof ApiError ? err.message : 'La suppression n’a pas abouti.')
    }
  }

  return (
    <>
      <PageHead title="Paramètres" />
      <div className="settings">
        <PushPanel />

        <section className="panel">
          <h2 className="panel__title">Photo de profil</h2>
          <PhotoForm />
        </section>

        <section className="panel">
          <h2 className="panel__title">Profil</h2>
          <form className="form" noValidate onSubmit={saveProfile}>
            <div className="form__row">
              <Field label="Nom">{(id) => <input className="input" id={id} autoComplete="name" maxLength={120} value={p.name} onChange={(e) => setP({ ...p, name: e.target.value })} />}</Field>
              <Field label="Adresse e-mail" help="L’adresse de connexion ne se change pas ici.">{(id, d) => <input className="input" id={id} aria-describedby={d} type="email" value={p.email} readOnly disabled />}</Field>
            </div>
            <div className="form__row">
              <Field label="Devise principale">
                {(id) => (
                  <select className="input" id={id} value={p.currency} onChange={(e) => setP({ ...p, currency: e.target.value as Profile['currency'] })}>
                    <option value="XAF">Franc CFA d’Afrique centrale (XAF)</option>
                    <option value="XOF">Franc CFA d’Afrique de l’Ouest (XOF)</option>
                    <option value="EUR">Euro (EUR)</option>
                    <option value="USD">Dollar américain (USD)</option>
                  </select>
                )}
              </Field>
              <Field label="Langue" help="L’application et vos e-mails passent dans cette langue.">{(id, d) => <select className="input" id={id} aria-describedby={d} value={user.profile.language} onChange={(e) => void act(() => cmd.updateProfile({ language: e.target.value as 'fr' | 'en' }))}><option value="fr">Français</option><option value="en">English</option></select>}</Field>
            </div>
            <div className="field">
              <span className="label-like">Thème</span>
              <Seg label="Thème" value={user.profile.theme} onChange={(theme) => void act(() => cmd.updateProfile({ theme }))} options={[['system', 'Comme le téléphone'], ['light', 'Clair'], ['dark', 'Sombre']]} />
            </div>
            <label className="check"><input type="checkbox" checked={p.remindEntry} onChange={(e) => setP({ ...p, remindEntry: e.target.checked })} /> Rappels : me prévenir quand je n’ai rien noté, ni épargné, ni ouvert l’application depuis quelques jours</label>
            <FormError msg={perr} />
            <div className="form__actions"><button className="btn btn--primary" type="submit">Enregistrer le profil</button></div>
          </form>
        </section>

        <MfaPanel />

        <section className="panel">
          <h2 className="panel__title">Mot de passe</h2>
          <PasswordForm />
        </section>

        <DevicesPanel />

        <section className="panel">
          <h2 className="panel__title">Mes catégories</h2>
          <p className="muted">Les catégories par défaut sont gérées par PocketManager. Ajoutez les vôtres.</p>
          <form className="inline-form" noValidate onSubmit={async (e) => { e.preventDefault(); const m = await act(() => cmd.addCategory({ name: catName, kind: catKind }), 'Catégorie ajoutée.'); setCerr(m); if (!m) setCatName('') }}>
            <label className="visually-hidden" htmlFor="cat-name">Nom de la catégorie</label>
            <input id="cat-name" className="input" value={catName} maxLength={60} placeholder="Nom de la catégorie" onChange={(e) => setCatName(e.target.value)} />
            <label className="visually-hidden" htmlFor="cat-kind">Type</label>
            <select id="cat-kind" className="input" value={catKind} onChange={(e) => setCatKind(e.target.value as 'income' | 'expense')}>
              <option value="expense">Dépense</option>
              <option value="income">Revenu</option>
            </select>
            <button className="btn btn--quiet" type="submit">Ajouter</button>
          </form>
          <FormError msg={cerr} />
          {custom.length > 0 && (
            <ul className="mini">
              {custom.map((c) => (
                <li key={c.id}>
                  <span>{c.name} <span className="muted">({c.kind === 'income' ? 'revenu' : 'dépense'})</span></span>
                  <button type="button" className="btn btn--ghost btn--sm" onClick={async () => setCerr(await act(() => cmd.deleteCategory(c.id), 'Catégorie supprimée.'))}>Supprimer</button>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="panel">
          <h2 className="panel__title">Mes données</h2>
          <div className="stack">
            <div className="panel__row"><p>Télécharger toutes mes données (portefeuilles, opérations, budgets, objectifs, dettes).</p><button type="button" className="btn btn--quiet" onClick={exportJSON}>Exporter</button></div>
            <div className="panel__row"><p>Me déconnecter de cet appareil.</p><button type="button" className="btn btn--quiet" onClick={() => void api.logout()}>Se déconnecter</button></div>
            <div className="panel__row"><p>Me déconnecter de tous mes appareils (téléphone perdu, ordinateur partagé).</p><button type="button" className="btn btn--quiet" onClick={async () => { await api.post('/auth/logout-all/').catch(() => undefined); location.assign('/connexion.html') }}>Déconnecter partout</button></div>
            <div className="panel__row"><p>Supprimer mon compte et toutes mes données. C’est définitif.</p><button type="button" className="btn btn--danger" onClick={() => setDel(true)}>Supprimer mon compte</button></div>
          </div>
        </section>
      </div>

      <Dialog open={del} onClose={() => { setDel(false); setDelPw(''); setDelErr(null) }} title="Supprimer votre compte ?">
        <form className="form" noValidate onSubmit={deleteAccount}>
          <p>Portefeuilles, opérations, budgets, objectifs, dettes et photo seront effacés. Cette action ne peut pas être annulée. Pensez à exporter vos données avant.</p>
          <Field label="Votre mot de passe, pour confirmer">{(id) => <input className="input" id={id} type="password" autoComplete="current-password" value={delPw} onChange={(e) => setDelPw(e.target.value)} />}</Field>
          <FormError msg={delErr} />
          <div className="form__actions">
            <button className="btn btn--danger" type="submit" disabled={!delPw}>Supprimer définitivement</button>
            <button className="btn btn--quiet" type="button" onClick={() => { setDel(false); setDelPw(''); setDelErr(null) }}>Garder mon compte</button>
          </div>
        </form>
      </Dialog>
    </>
  )
}

function PhotoForm() {
  const { user, act } = useStore()
  const input = useRef<HTMLInputElement>(null)
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const [cropping, setCropping] = useState<File | null>(null)

  const pick = (file: File | undefined) => {
    if (input.current) input.current.value = ''
    if (!file) return
    // Contrôles rapides dans le navigateur ; le serveur revérifie et ré-encode de toute façon.
    if (!PHOTO_TYPES.includes(file.type)) return setErr('Choisissez une photo JPEG, PNG ou WebP.')
    if (file.size > MAX_PHOTO) return setErr('Photo trop lourde : 20 Mo au maximum.')
    setErr(null)
    setCropping(file)
  }
  const upload = async (blob: Blob) => {
    setCropping(null)
    setBusy(true)
    setErr(await act(() => cmd.uploadAvatar(blob), 'Photo de profil mise à jour.'))
    setBusy(false)
  }

  return (
    <div className="photo-row">
      <label htmlFor="photo" className="photo-row__pic" title="Changer la photo">
        <Avatar size={96} />
        <span className="photo-row__edit" aria-hidden="true">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M14.5 4h-5L7 7H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3l-2.5-3z" /><circle cx="12" cy="13" r="3" /></svg>
        </span>
        <span className="visually-hidden">Changer la photo de profil</span>
      </label>
      <div className="photo-row__actions">
        <input ref={input} id="photo" className="visually-hidden" type="file" accept="image/jpeg,image/png,image/webp" onChange={(e) => pick(e.target.files?.[0])} />
        <label htmlFor="photo" className={`btn btn--quiet${busy ? ' is-busy' : ''}`} aria-disabled={busy}>
          {busy ? 'Envoi…' : user.profile.avatar ? 'Changer la photo' : 'Ajouter une photo'}
        </label>
        {user.profile.avatar && <button type="button" className="btn btn--ghost btn--sm" disabled={busy} onClick={async () => setErr(await act(() => cmd.deleteAvatar(), 'Photo retirée.'))}>Retirer</button>}
        <p className="help">Touchez la photo pour en choisir une autre, puis cadrez-la du doigt.</p>
        <FormError msg={err} />
      </div>
      <PhotoCropper file={cropping} onCancel={() => setCropping(null)} onDone={(b) => void upload(b)} />
    </div>
  )
}

function PasswordForm() {
  const [cur, setCur] = useState('')
  const [next, setNext] = useState('')
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const [busy, setBusy] = useState(false)
  return (
    <form
      className="form"
      noValidate
      onSubmit={async (e) => {
        e.preventDefault()
        if (!cur) return setMsg({ ok: false, text: 'Saisissez votre mot de passe actuel.' })
        if (next.length < 8) return setMsg({ ok: false, text: 'Le nouveau mot de passe doit faire 8 caractères au minimum.' })
        setBusy(true)
        try {
          const r = await api.post<{ detail: string }>('/auth/password/', { current_password: cur, new_password: next })
          setMsg({ ok: true, text: r.detail })
          setCur('')
          setNext('')
        } catch (err) {
          setMsg({ ok: false, text: err instanceof ApiError ? err.message : 'Le changement n’a pas abouti.' })
        } finally {
          setBusy(false)
        }
      }}
    >
      <div className="form__row">
        <Field label="Mot de passe actuel">{(id) => <input className="input" id={id} type="password" autoComplete="current-password" value={cur} onChange={(e) => setCur(e.target.value)} />}</Field>
        <Field label="Nouveau mot de passe" help="8 caractères au minimum.">{(id, d) => <input className="input" id={id} aria-describedby={d} type="password" autoComplete="new-password" value={next} onChange={(e) => setNext(e.target.value)} />}</Field>
      </div>
      <p className={msg?.ok ? 'form-ok' : 'form-error'} role="status">{msg?.text ?? ''}</p>
      <div className="form__actions"><button className="btn btn--quiet" type="submit" disabled={busy} aria-busy={busy}>Changer le mot de passe</button></div>
    </form>
  )
}

interface Device {
  id: string
  label: string
  createdAt: string
  lastSeen: string
  current: boolean
}

function DevicesPanel() {
  const { say } = useStore()
  const [rows, setRows] = useState<Device[] | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [installable, setInstallable] = useState(canInstall())

  const load = () => api.get<Device[]>('/auth/devices/').then(setRows, (e) => setErr(e instanceof ApiError ? e.message : 'Liste indisponible.'))
  useEffect(() => {
    void load()
    return onInstallChange(() => setInstallable(canInstall()))
  }, [])

  const out = async (d: Device) => {
    try {
      await api.del(`/auth/devices/${d.id}/`)
      say(`${d.label} est déconnecté.`)
      void load()
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : 'La déconnexion n’a pas abouti.')
    }
  }

  return (
    <section className="panel">
      <h2 className="panel__title">Appareils connectés</h2>
      <p className="muted">Un appareil inconnu ? Déconnectez-le, puis changez votre mot de passe. Vous recevez un e-mail à chaque connexion depuis un nouvel appareil.</p>
      {rows === null && !err && <p className="muted">Chargement…</p>}
      {rows && (
        <ul className="mini">
          {rows.map((d) => (
            <li key={d.id}>
              <span>
                {d.label} {d.current && <span className="tag">Cet appareil</span>}
                <br />
                <span className="muted">Connecté le {dateLong(d.createdAt)}, vu à {time(d.lastSeen)} le {dateShort(d.lastSeen)}</span>
              </span>
              {!d.current && <button type="button" className="btn btn--ghost btn--sm" onClick={() => void out(d)}>Déconnecter</button>}
            </li>
          ))}
        </ul>
      )}
      <FormError msg={err} />
      {installable && (
        <div className="panel__row">
          <p>Installer PocketManager sur cet appareil : il s’ouvre comme une application, depuis l’écran d’accueil.</p>
          <button type="button" className="btn btn--quiet" onClick={() => void install()}>Installer</button>
        </div>
      )}
    </section>
  )
}
