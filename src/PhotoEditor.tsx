import { useEffect, useRef, useState } from 'react'
import { drawOnCanvas, type ShapeData } from './shapes'
import { useColors } from './settings'

type PKind = 'pen' | 'arrow' | 'rect' | 'ellipse' | 'text'
const TOOLS: { k: PKind; label: string; icon: string }[] = [
  { k: 'pen', label: 'Kalem', icon: 'M4 20l4-1 11-11-3-3L5 16zM14 6l3 3' },
  { k: 'arrow', label: 'Ok', icon: 'M5 19L19 5M10 5h9v9' },
  { k: 'rect', label: 'Kutu', icon: 'M4 6h16v12H4z' },
  { k: 'ellipse', label: 'Daire', icon: 'M12 6c4.4 0 8 2.7 8 6s-3.6 6-8 6-8-2.7-8-6 3.6-6 8-6z' },
  { k: 'text', label: 'Yazı', icon: 'M5 6h14M12 6v13M9 19h6' },
]

/**
 * Fotoğraf üzerine çizim. Şekiller fotoğrafa oransal (0–1) tutulur; kaydederken
 * fotoğrafın kendi çözünürlüğünde çizilip JPEG yapılır.
 */
export function PhotoEditor({ blob, onCancel, onSave }: { blob: Blob; onCancel: () => void; onSave: (out: Blob, mode: 'replace' | 'copy') => Promise<void> }) {
  const colors = useColors()
  const cv = useRef<HTMLCanvasElement>(null)
  const [img, setImg] = useState<ImageBitmap | null>(null)
  const [shapes, setShapes] = useState<ShapeData[]>([])
  const [draft, setDraft] = useState<ShapeData | null>(null)
  const [tool, setTool] = useState<PKind>('arrow')
  const [color, setColor] = useState(colors[0] ?? '#d92d20')
  const [width, setWidth] = useState(5)
  const [busy, setBusy] = useState(false)
  const [ask, setAsk] = useState(false)

  useEffect(() => {
    let alive = true
    void createImageBitmap(blob).then((b) => alive && setImg(b))
    return () => {
      alive = false
    }
  }, [blob])

  // Ekrana sığdır ve çiz
  useEffect(() => {
    const c = cv.current
    if (!c || !img) return
    const box = c.parentElement!.getBoundingClientRect()
    const k = Math.min(box.width / img.width, box.height / img.height)
    const dpr = Math.min(window.devicePixelRatio || 1, 2)
    c.style.width = `${img.width * k}px`
    c.style.height = `${img.height * k}px`
    c.width = Math.round(img.width * k * dpr)
    c.height = Math.round(img.height * k * dpr)
    const ctx = c.getContext('2d')!
    ctx.drawImage(img, 0, 0, c.width, c.height)
    for (const s of draft ? [...shapes, draft] : shapes) drawOnCanvas(ctx, s, c.width, c.height, c.width / 400)
  }, [img, shapes, draft])

  const pos = (e: React.PointerEvent) => {
    const r = cv.current!.getBoundingClientRect()
    return [Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)), Math.min(1, Math.max(0, (e.clientY - r.top) / r.height))]
  }
  const base = (pts: number[]): ShapeData => ({ kind: tool, pts, color, width, size: tool === 'arrow' ? 0.035 : 0.05 })

  const down = (e: React.PointerEvent) => {
    if (tool === 'text') return
    cv.current?.setPointerCapture(e.pointerId)
    const [x, y] = pos(e)
    setDraft(base(tool === 'pen' ? [x, y] : [x, y, x, y]))
  }
  const move = (e: React.PointerEvent) => {
    if (!draft) return
    const [x, y] = pos(e)
    setDraft(tool === 'pen' ? { ...draft, pts: [...draft.pts, x, y] } : { ...draft, pts: [draft.pts[0], draft.pts[1], x, y] })
  }
  const up = (e: React.PointerEvent) => {
    if (tool === 'text') {
      const [x, y] = pos(e)
      const t = prompt('Yazı?')?.trim()
      if (t) setShapes((s) => [...s, { ...base([x, y]), text: t }])
      return
    }
    if (!draft) return
    const ok = draft.kind === 'pen' ? draft.pts.length >= 4 : Math.hypot(draft.pts[2] - draft.pts[0], draft.pts[3] - draft.pts[1]) > 0.01
    if (ok) setShapes((s) => [...s, draft])
    setDraft(null)
  }

  const save = async (mode: 'replace' | 'copy') => {
    if (!img) return
    setBusy(true)
    try {
      const out = document.createElement('canvas')
      out.width = img.width
      out.height = img.height
      const ctx = out.getContext('2d')!
      ctx.drawImage(img, 0, 0)
      for (const s of shapes) drawOnCanvas(ctx, s, out.width, out.height, out.width / 400)
      const b = await new Promise<Blob | null>((res) => out.toBlob(res, 'image/jpeg', 0.85))
      if (!b) throw new Error('Kaydedilemedi')
      await onSave(b, mode)
    } catch (e) {
      alert((e as Error).message)
      setBusy(false)
    }
  }

  return (
    <div className="photo-editor" data-testid="photo-editor">
      <div className="pe-top">
        <button className="btn small" onClick={onCancel}>
          Vazgeç
        </button>
        <strong>Fotoğrafa çiz</strong>
        <button className="btn small primary" disabled={!shapes.length || busy} onClick={() => setAsk(true)} data-testid="pe-save">
          {busy ? '…' : 'Kaydet'}
        </button>
      </div>
      <div className="pe-stage">
        <canvas ref={cv} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={() => setDraft(null)} data-testid="pe-canvas" />
        {!img && <p className="muted">Yükleniyor…</p>}
      </div>
      <div className="pe-bar">
        <div className="draw-opts">
          {TOOLS.map((t) => (
            <button key={t.k} className={`ftool${tool === t.k ? ' on' : ''}`} onClick={() => setTool(t.k)} data-testid={`pe-${t.k}`}>
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d={t.icon} />
              </svg>
              {t.label}
            </button>
          ))}
        </div>
        <div className="draw-opts">
          {colors.map((c) => (
            <button key={c} className={`swatch${color === c ? ' on' : ''}`} style={{ background: c }} onClick={() => setColor(c)} aria-label={`Renk ${c}`} />
          ))}
        </div>
        <div className="draw-opts">
          <label className="width-row grow">
            <span>Kalınlık</span>
            <input type="range" min={2} max={16} value={width} onChange={(e) => setWidth(Number(e.target.value))} aria-label="Kalınlık" />
          </label>
          <button className="chip" disabled={!shapes.length} onClick={() => setShapes((s) => s.slice(0, -1))}>
            ↶ Geri al
          </button>
        </div>
      </div>
      {ask && (
        <div className="sheet-back" onClick={() => setAsk(false)}>
          <div className="bottom-sheet" onClick={(e) => e.stopPropagation()}>
            <strong>Nasıl kaydedilsin?</strong>
            <div className="add-form" style={{ marginTop: 10 }}>
              <button className="btn primary" onClick={() => void save('replace')} data-testid="pe-replace">
                Bu fotoğrafın yerine kaydet
              </button>
              <button className="btn" onClick={() => void save('copy')} data-testid="pe-copy">
                Yeni fotoğraf olarak ekle (orijinal kalsın)
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
