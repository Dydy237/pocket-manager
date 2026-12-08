// Cadrer la photo de profil avant l'envoi : glisser pour déplacer, pincer (ou le curseur) pour zoomer.
// Le rendu final est un carré de 512 px en JPEG ; le serveur le ré-encode de toute façon.
import { useEffect, useRef, useState } from 'react'
import { Dialog } from '../ui'

const OUT = 512
const MAX_ZOOM = 4

export function PhotoCropper({ file, onCancel, onDone }: { file: File | null; onCancel: () => void; onDone: (b: Blob) => void }) {
  const stage = useRef<HTMLDivElement>(null)
  const img = useRef<HTMLImageElement | null>(null)
  const [url, setUrl] = useState<string | null>(null)
  const [nat, setNat] = useState<{ w: number; h: number } | null>(null)
  const [size, setSize] = useState(280)
  const [zoom, setZoom] = useState(1)
  const [pos, setPos] = useState({ x: 0, y: 0 })
  const [err, setErr] = useState<string | null>(null)
  const pointers = useRef(new Map<number, { x: number; y: number }>())
  const pinch = useRef<{ dist: number; zoom: number } | null>(null)

  useEffect(() => {
    if (!file) return
    const u = URL.createObjectURL(file)
    setUrl(u)
    setNat(null)
    setZoom(1)
    setPos({ x: 0, y: 0 })
    setErr(null)
    const i = new Image()
    i.onload = () => {
      img.current = i
      setNat({ w: i.naturalWidth, h: i.naturalHeight })
    }
    i.onerror = () => setErr('Cette photo ne s’ouvre pas. Essayez-en une autre.')
    i.src = u
    return () => URL.revokeObjectURL(u)
  }, [file])

  useEffect(() => {
    const el = stage.current
    if (!el) return
    const ro = new ResizeObserver(() => setSize(el.clientWidth))
    ro.observe(el)
    return () => ro.disconnect()
  }, [url])

  const base = nat ? size / Math.min(nat.w, nat.h) : 1
  const k = base * zoom
  const clamp = (p: { x: number; y: number }, z = zoom) => {
    if (!nat) return p
    const kk = base * z
    const mx = Math.max(0, (nat.w * kk - size) / 2)
    const my = Math.max(0, (nat.h * kk - size) / 2)
    return { x: Math.min(mx, Math.max(-mx, p.x)), y: Math.min(my, Math.max(-my, p.y)) }
  }
  const setZoomTo = (z: number) => {
    const nz = Math.min(MAX_ZOOM, Math.max(1, z))
    setZoom(nz)
    setPos((p) => clamp({ x: (p.x * nz) / zoom, y: (p.y * nz) / zoom }, nz))
  }

  const down = (e: React.PointerEvent) => {
    e.currentTarget.setPointerCapture(e.pointerId)
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
    if (pointers.current.size === 2) {
      const [a, b] = [...pointers.current.values()]
      pinch.current = { dist: Math.hypot(a.x - b.x, a.y - b.y), zoom }
    }
  }
  const move = (e: React.PointerEvent) => {
    const prev = pointers.current.get(e.pointerId)
    if (!prev) return
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
    if (pointers.current.size === 2 && pinch.current) {
      const [a, b] = [...pointers.current.values()]
      setZoomTo((pinch.current.zoom * Math.hypot(a.x - b.x, a.y - b.y)) / pinch.current.dist)
    } else if (pointers.current.size === 1) {
      setPos((p) => clamp({ x: p.x + e.clientX - prev.x, y: p.y + e.clientY - prev.y }))
    }
  }
  const up = (e: React.PointerEvent) => {
    pointers.current.delete(e.pointerId)
    if (pointers.current.size < 2) pinch.current = null
  }
  const key = (e: React.KeyboardEvent) => {
    const step = 12
    const moves: Record<string, [number, number]> = { ArrowLeft: [step, 0], ArrowRight: [-step, 0], ArrowUp: [0, step], ArrowDown: [0, -step] }
    if (moves[e.key]) {
      e.preventDefault()
      setPos((p) => clamp({ x: p.x + moves[e.key][0], y: p.y + moves[e.key][1] }))
    } else if (e.key === '+' || e.key === '=') setZoomTo(zoom + 0.2)
    else if (e.key === '-') setZoomTo(zoom - 0.2)
  }

  const save = () => {
    if (!nat || !img.current) return
    const side = size / k
    const sx = nat.w / 2 - (size / 2 + pos.x) / k
    const sy = nat.h / 2 - (size / 2 + pos.y) / k
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = OUT
    const ctx = canvas.getContext('2d')
    if (!ctx) return setErr('Recadrage impossible sur ce navigateur.')
    ctx.imageSmoothingQuality = 'high'
    ctx.drawImage(img.current, sx, sy, side, side, 0, 0, OUT, OUT)
    canvas.toBlob((b) => (b ? onDone(b) : setErr('Recadrage impossible. Essayez une autre photo.')), 'image/jpeg', 0.9)
  }

  return (
    <Dialog open={!!file} onClose={onCancel} title="Cadrer la photo">
      <div className="crop">
        <div
          ref={stage}
          className="crop__stage"
          tabIndex={0}
          role="application"
          aria-label="Zone de cadrage. Glissez pour déplacer la photo, pincez pour zoomer. Au clavier : flèches pour déplacer, plus et moins pour zoomer."
          onPointerDown={down}
          onPointerMove={move}
          onPointerUp={up}
          onPointerCancel={up}
          onWheel={(e) => setZoomTo(zoom - e.deltaY / 400)}
          onKeyDown={key}
        >
          {url && nat && (
            <img
              src={url}
              alt=""
              draggable={false}
              style={{ width: nat.w, height: nat.h, transform: `translate(-50%, -50%) translate(${pos.x}px, ${pos.y}px) scale(${k})` }}
            />
          )}
          <div className="crop__mask" aria-hidden="true" />
        </div>
        <label className="crop__zoom">
          <span>Zoom</span>
          <input type="range" min={1} max={MAX_ZOOM} step={0.01} value={zoom} onChange={(e) => setZoomTo(Number(e.target.value))} />
        </label>
        <p className="help">Glissez la photo pour la cadrer, pincez ou utilisez le curseur pour zoomer. Le rond montre ce qui s’affichera.</p>
        {err && <p className="form-error" role="alert">{err}</p>}
        <div className="form__actions">
          <button type="button" className="btn btn--ghost" onClick={onCancel}>Annuler</button>
          <button type="button" className="btn btn--primary" disabled={!nat} onClick={save}>Utiliser cette photo</button>
        </div>
      </div>
    </Dialog>
  )
}
