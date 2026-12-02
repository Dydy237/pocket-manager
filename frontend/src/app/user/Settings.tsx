import { useState } from 'react'
import { useStore } from '../store'
import { addCategory, deleteCategory, isLocked } from '../engine'
import type { Profile } from '../types'
import { Dialog, Field, FormError, PageHead, Seg } from '../ui'

export function Settings() {
  const { user, run, resetDemo, wipe, say } = useStore()
  const [p, setP] = useState<Profile>(user.profile)
  const [perr, setPerr] = useState<string | null>(null)
  const [catName, setCatName] = useState('')
  const [catKind, setCatKind] = useState<'income' | 'expense'>('expense')
  const [cerr, setCerr] = useState<string | null>(null)
  const [del, setDel] = useState(false)
  const [confirm, setConfirm] = useState('')
  const custom = user.categories.filter((c) => !c.system)

  const saveProfile = (e: React.FormEvent) => {
    e.preventDefault()
    if (!p.name.trim()) return setPerr('Indiquez votre nom.')
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(p.email)) return setPerr('Cette adresse e-mail semble incomplète. Écrivez-la comme nom@exemple.com.')
    setPerr(run((s) => ({ ...s, profile: { ...p, name: p.name.trim() } }), 'Profil enregistré.'))
  }

  const exportJSON = () => {
    const url = URL.createObjectURL(new Blob([JSON.stringify(user, null, 2)], { type: 'application/json' }))
    Object.assign(document.createElement('a'), { href: url, download: `pocketmanager-mes-donnees-${new Date().toISOString().slice(0, 10)}.json` }).click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
    say('Toutes vos données ont été exportées.')
  }

  return (
    <>
      <PageHead title="Paramètres" />
      <div className="settings">
        <section className="panel">
          <h2 className="panel__title">Profil</h2>
          <form className="form" noValidate onSubmit={saveProfile}>
            <div className="form__row">
              <Field label="Nom">{(id) => <input className="input" id={id} autoComplete="name" value={p.name} onChange={(e) => setP({ ...p, name: e.target.value })} />}</Field>
              <Field label="Adresse e-mail">{(id) => <input className="input" id={id} type="email" autoComplete="email" value={p.email} onChange={(e) => setP({ ...p, email: e.target.value })} />}</Field>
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
              <Field label="Langue" help="D’autres langues viendront plus tard.">{(id, d) => <select className="input" id={id} aria-describedby={d} value="fr" disabled><option value="fr">Français</option></select>}</Field>
            </div>
            <div className="field">
              <span className="label-like">Thème</span>
              <Seg label="Thème" value={p.theme} onChange={(theme) => { setP({ ...p, theme }); run((s) => ({ ...s, profile: { ...s.profile, theme } })) }} options={[['system', 'Comme le téléphone'], ['light', 'Clair'], ['dark', 'Sombre']]} />
            </div>
            <label className="check"><input type="checkbox" checked={p.remindEntry} onChange={(e) => setP({ ...p, remindEntry: e.target.checked })} /> Me rappeler de noter mes dépenses le soir</label>
            <FormError msg={perr} />
            <div className="form__actions"><button className="btn btn--primary" type="submit">Enregistrer le profil</button></div>
          </form>
        </section>

        <section className="panel">
          <h2 className="panel__title">Mot de passe</h2>
          <PasswordForm />
        </section>

        <section className="panel">
          <h2 className="panel__title">Mes catégories</h2>
          <p className="muted">Les catégories par défaut sont gérées par PocketManager. Ajoutez les vôtres.</p>
          <form className="inline-form" noValidate onSubmit={(e) => { e.preventDefault(); const m = run((s) => addCategory(s, { name: catName, kind: catKind }), 'Catégorie ajoutée.'); setCerr(m); if (!m) setCatName('') }}>
            <label className="visually-hidden" htmlFor="cat-name">Nom de la catégorie</label>
            <input id="cat-name" className="input" value={catName} maxLength={40} placeholder="Nom de la catégorie" onChange={(e) => setCatName(e.target.value)} />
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
                  {!isLocked(c.id) && <button type="button" className="btn btn--ghost btn--sm" onClick={() => setCerr(run((s) => deleteCategory(s, c.id), 'Catégorie supprimée.'))}>Supprimer</button>}
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="panel">
          <h2 className="panel__title">Mes données</h2>
          <div className="stack">
            <div className="panel__row"><p>Télécharger toutes mes données (portefeuilles, opérations, budgets, objectifs, dettes).</p><button type="button" className="btn btn--quiet" onClick={exportJSON}>Exporter</button></div>
            <div className="panel__row"><p>Remettre l’exemple de démonstration à zéro.</p><button type="button" className="btn btn--quiet" onClick={resetDemo}>Réinitialiser la démo</button></div>
            <div className="panel__row"><p>Me déconnecter de cet appareil.</p><a className="btn btn--quiet" href="/connexion.html">Se déconnecter</a></div>
            <div className="panel__row"><p>Supprimer mon compte et toutes mes données. C’est définitif.</p><button type="button" className="btn btn--danger" onClick={() => setDel(true)}>Supprimer mon compte</button></div>
          </div>
        </section>
      </div>

      <Dialog open={del} onClose={() => { setDel(false); setConfirm('') }} title="Supprimer votre compte ?">
        <form className="form" onSubmit={(e) => { e.preventDefault(); if (confirm === 'SUPPRIMER') wipe() }}>
          <p>Portefeuilles, opérations, budgets, objectifs et dettes seront effacés. Cette action ne peut pas être annulée. Pensez à exporter vos données avant.</p>
          <Field label="Tapez SUPPRIMER pour confirmer">{(id) => <input className="input" id={id} autoComplete="off" value={confirm} onChange={(e) => setConfirm(e.target.value)} />}</Field>
          <div className="form__actions">
            <button className="btn btn--danger" type="submit" disabled={confirm !== 'SUPPRIMER'}>Supprimer définitivement</button>
            <button className="btn btn--quiet" type="button" onClick={() => { setDel(false); setConfirm('') }}>Garder mon compte</button>
          </div>
        </form>
      </Dialog>
    </>
  )
}

function PasswordForm() {
  const [cur, setCur] = useState('')
  const [next, setNext] = useState('')
  const [msg, setMsg] = useState<string | null>(null)
  return (
    <form
      className="form"
      noValidate
      onSubmit={(e) => {
        e.preventDefault()
        if (!cur) return setMsg('Saisissez votre mot de passe actuel.')
        if (next.length < 8) return setMsg('Le nouveau mot de passe doit faire 8 caractères au minimum.')
        setMsg('Rien n’a été modifié : le changement de mot de passe n’est pas encore relié au serveur.')
      }}
    >
      <div className="form__row">
        <Field label="Mot de passe actuel">{(id) => <input className="input" id={id} type="password" autoComplete="current-password" value={cur} onChange={(e) => setCur(e.target.value)} />}</Field>
        <Field label="Nouveau mot de passe" help="8 caractères au minimum.">{(id, d) => <input className="input" id={id} aria-describedby={d} type="password" autoComplete="new-password" value={next} onChange={(e) => setNext(e.target.value)} />}</Field>
      </div>
      <p className="form-error" role="status">{msg ?? ''}</p>
      <div className="form__actions"><button className="btn btn--quiet" type="submit">Changer le mot de passe</button></div>
    </form>
  )
}
