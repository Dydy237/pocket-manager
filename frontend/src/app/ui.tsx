// Composants communs de l'application.
import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { fmt } from './money'

export function PageHead({ title, lead, actions, icon }: { title: string; lead?: ReactNode; actions?: ReactNode; icon?: ReactNode }) {
  return (
    <header className="phead">
      <div>
        <h1 className={icon ? 'phead__title' : undefined}>{icon}{title}</h1>
        {lead && <p className="phead__lead">{lead}</p>}
      </div>
      {actions && <div className="phead__actions">{actions}</div>}
    </header>
  )
}

export function Amount({ n, kind, unit }: { n: number; kind?: 'income' | 'expense'; unit?: string }) {
  const sign = kind === 'income' ? '+' : kind === 'expense' ? '−' : ''
  return (
    <span className={`amt${kind ? ` amt--${kind}` : ''}`}>
      {sign}
      {fmt(n)}
      {unit && <span className="amt__unit">{' '}{unit}</span>}
    </span>
  )
}

export function Meter({ value, label, muted }: { value: number; label: string; muted?: boolean }) {
  const v = Math.max(0, Math.min(1, value))
  return (
    <div className={`meter${muted ? ' meter--muted' : ''}`} role="meter" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(value * 100)} aria-label={label}>
      <span style={{ transform: `scaleX(${v})` }} />
    </div>
  )
}

export function Empty({ title, text, action, art }: { title: string; text: string; action?: ReactNode; art?: 'empty' | 'savings' | 'budget' | 'hero' | 'debt' | 'debtfree' }) {
  return (
    <div className="empty">
      {art && <img className="empty__art" src={`/illus/${art}.svg`} alt="" width="320" height="270" loading="lazy" decoding="async" />}
      <p className="empty__title">{title}</p>
      <p>{text}</p>
      {action}
    </div>
  )
}

export function Field({ label, help, error, children, id }: { label: string; help?: string; error?: string | null; children: (id: string, describedBy: string) => ReactNode; id?: string }) {
  const auto = useId()
  const fid = id ?? auto
  const hid = `${fid}-help`
  return (
    <div className="field">
      <label htmlFor={fid}>{label}</label>
      {children(fid, hid)}
      <p className={`help${error ? ' is-error' : ''}`} id={hid}>
        {error ?? help ?? ''}
      </p>
    </div>
  )
}

/** Boîte de dialogue native : piège du focus, Échap et fond fournis par le navigateur. */
export function Dialog({ open, onClose, title, children, wide }: { open: boolean; onClose: () => void; title: string; children: ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null)
  const tid = useId()
  useEffect(() => {
    const d = ref.current
    if (!d) return
    if (open && !d.open) d.showModal()
    if (!open && d.open) d.close()
  }, [open])
  return (
    <dialog
      ref={ref}
      className={`dialog${wide ? ' dialog--wide' : ''}`}
      aria-labelledby={tid}
      onClose={onClose}
      onClick={(e) => {
        if (e.target === ref.current) onClose()
      }}
    >
      {open && (
        <div className="dialog__in">
          <div className="dialog__head">
            <h2 id={tid}>{title}</h2>
            <button type="button" className="btn btn--ghost btn--sm" onClick={onClose}>
              Fermer
            </button>
          </div>
          {children}
        </div>
      )}
    </dialog>
  )
}

export function FormError({ msg }: { msg: string | null }) {
  return (
    <p className="form-error" role="alert">
      {msg ?? ''}
    </p>
  )
}

export function Seg<T extends string>({ value, options, onChange, label }: { value: T; options: [T, string][]; onChange: (v: T) => void; label: string }) {
  return (
    <div className="seg" role="radiogroup" aria-label={label}>
      {options.map(([v, l]) => (
        <button key={v} type="button" role="radio" aria-checked={value === v} onClick={() => onChange(v)}>
          {l}
        </button>
      ))}
    </div>
  )
}

export function Demo() {
  return <p className="demo-note">Données de démonstration, enregistrées seulement sur cet appareil.</p>
}

/** Bloc repliable : son contenu n'est rendu qu'une fois ouvert. */
export function Disclose({ summary, children }: { summary: string; children: ReactNode }) {
  const [open, setOpen] = useState(false)
  return (
    <details className="disclose" onToggle={(e) => setOpen((e.target as HTMLDetailsElement).open)}>
      <summary>{summary}</summary>
      {open && children}
    </details>
  )
}
