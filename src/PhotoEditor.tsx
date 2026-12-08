import { useEffect, useRef, useState } from 'react'
import { drawOnCanvas, type ShapeData } from './shapes'
import { PaletteRow, WidthPicker, type Dash } from './ColorPicker'
import { loadPref, savePref } from './data'
import { MARK_COLORS } from './db'
import { askText } from './Ask'

type PKind = 'pen' | 'line' | 'arrow' | 'rect' | 'ellipse' | 'cloud' | 'text'
const TOOLS: { k: PKind; label: string; icon: string }[] = [
  { k: 'pen', label: 'Kalem', icon: 'M4 20l4-1 11-11-3-3L5 16zM14 6l3 3' },
  { k: 'line', label: 'Çizgi', icon: 'M5 19L19 5' },
  { k: 'arrow', label: 'Ok', icon: 'M5 19L19 5M10 5h9v9' },
  { k: 'rect', label: 'Kutu', icon: 'M4 6h16v12H4z' },
  { k: 'ellipse', label: 'Daire', icon: 'M12 6c4.4 0 8 2.7 8 6s-3.6 6-8 6-8-2.7-8-6 3.6-6 8-6z' },
  { k: 'cloud', label: 'Bulut', icon: 'M5 9a2 2 0 014-2 2 2 0 014 0 2 2 0 014 0 2 2 0 012 3 2 2 0 01-2 3 2 2 0 01-4 1 2 2 0 01-4 0 2 2 0 01-4-1 2 2 0 01-1-3 2 2 0 011-1z' },
  { k: 'text', label: 'Yazı', icon: 'M5 6h14M12 6v13M9 19h6' },
]

interface PStyle {
  tool: PKind
  color: string
  width: number
  dash: Dash
  text: number
}

/**
 * Fotoğraf üzerine çizim. Şekiller fotoğrafa oransal (0–1) tutulur; kaydederken
 * fotoğrafın kendi çözünürlüğünde çizilip JPEG yapılır.
 */
export function PhotoEditor({ blob, onCancel, onSave }: { blob: Blob; onCancel: () => void; onSave: (out: Blob, mode: 'replace' | 'copy') => Promise<void> }) {
  const cv = useRef<HTMLCanvasElement>(null)
  const [img, setImg] = useState<ImageBitmap | null>(null)
  const [shapes, setShapes] = useState<ShapeData[]>([])
  const [err, setErr] = useState('')
  const [draft, setDraft] = useState<ShapeData | null>(null)
  const [st, setSt] = useState<PStyle>(() => ({ tool: 'arrow', color: MARK_COLORS[0], width: 5, dash: 'solid', text: 0.05, ...loadPref<Partial<PStyle>>('photoStyle', {}) }))
  const [panel, setPanel] = useState<'tools' | 'style' | null>(() => (loadPref('photoBarMin', false) ? null : 'tools'))
  const [busy, setBusy] = useState(false)
  const [ask, setAsk] = useState(false)
  const set = (p: Partial<PStyle>) =>
    setSt((o) => {
      const n = { ...o, ...p }
      savePref('photoStyle', n)
      return n
    })
  const showPanel = (v: 'tools' | 'style' | null) => {
    setPanel(v)
    savePref('photoBarMin', v === null)
  }

  useEffect(() => {
    let alive = true
    void createImageBitmap(blob).then((b) => alive && setImg(b))
    return () => {
      alive = false
    }
  }, [blob])

  // Ekrana sığdır ve çiz (panel açılıp kapanınca alan değişir)
  useEffect(() => {
    const c = cv.current
    if (!c || !img) return
    const paint = () => {
      const box = c.parentElement!.getBoundingClientRect()
      const k = Math.min((box.width - 12) / img.width, (box.height - 12) / img.height)
      const dpr = Math.min(window.devicePixelRatio || 1, 2)
      c.style.width = `${img.width * k}px`
      c.style.height = `${img.height * k}px`
      c.width = Math.round(img.width * k * dpr)
      c.height = Math.round(img.height * k * dpr)
      const ctx = c.getContext('2d')!
      ctx.drawImage(img, 0, 0, c.width, c.height)
      for (const s of draft ? [...shapes, draft] : shapes) drawOnCanvas(ctx, s, c.width, c.height, c.width / 400)
    }
    paint()
    const ro = new ResizeObserver(paint)
    ro.observe(c.parentElement!)
    return () => ro.disconnect()
  }, [img, shapes, draft, panel])

  const pos = (e: React.PointerEvent) => {
    const r = cv.current!.getBoundingClientRect()
    return [Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)), Math.min(1, Math.max(0, (e.clientY - r.top) / r.height))]
  }
  const base = (pts: number[]): ShapeData => ({
    kind: st.tool,
    pts,
    color: st.color,
    width: st.width,
    dash: st.tool === 'text' || st.dash === 'solid' ? null : st.dash,
    size: st.tool === 'text' ? st.text : 0.035,
  })

  const down = (e: React.PointerEvent) => {
    if (st.tool === 'text') return
    cv.current?.setPointerCapture(e.pointerId)
    const [x, y] = pos(e)
    setDraft(base(st.tool === 'pen' ? [x, y] : [x, y, x, y]))
  }
  const move = (e: React.PointerEvent) => {
    if (!draft) return
    const [x, y] = pos(e)
    setDraft(st.tool === 'pen' ? { ...draft, pts: [...draft.pts, x, y] } : { ...draft, pts: [draft.pts[0], draft.pts[1], x, y] })
  }
  const up = (e: React.PointerEvent) => {
    if (st.tool === 'text') {
      const [x, y] = pos(e)
      const b = base([x, y])
      void askText({ title: 'Yazı', ok: 'Ekle' }).then((t) => {
        if (t?.trim()) setShapes((s) => [...s, { ...b, text: t.trim() }])
      })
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
      setErr(`Fotoğraf kaydedilemedi: ${(e as Error).message}. Cihazda yer kalmamış olabilir.`)
      setBusy(false)
    }
  }

  const cur = TOOLS.find((t) => t.k === st.tool)!
  const Icon = ({ d }: { d: string }) => (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={d} />
    </svg>
  )
  const undo = (
    <button className="chip" disabled={!shapes.length} onClick={() => setShapes((s) => s.slice(0, -1))} data-testid="pe-undo">
      ↶ Geri al
    </button>
  )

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
      {err && <p className="err-text pe-err">{err}</p>}
      <div className="pe-stage">
        <canvas ref={cv} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={() => setDraft(null)} data-testid="pe-canvas" />
        {!img && <p className="muted">Yükleniyor…</p>}
      </div>
      {panel === null ? (
        <div className="pe-bar min" data-testid="pe-bar-min">
          <div className="draw-opts">
            <button className="ftool on" onClick={() => showPanel('tools')} aria-label="Araçları aç">
              <Icon d={cur.icon} />
              {cur.label}
            </button>
            <button className="style-mini" onClick={() => showPanel('style')} aria-label="Renk ve kalınlık">
              <span className="style-dot" style={{ ['--c' as string]: st.color, height: Math.max(4, Math.min(16, st.width * 1.2)) }} />
            </button>
            {undo}
            <button className="chip grow" onClick={() => showPanel('tools')} data-testid="pe-expand">
              ▴ Panel
            </button>
          </div>
        </div>
      ) : (
        <div className="pe-bar" data-testid="pe-bar">
          <div className="draw-opts">
            {TOOLS.map((t) => (
              <button key={t.k} className={`ftool${st.tool === t.k ? ' on' : ''}`} onClick={() => set({ tool: t.k })} data-testid={`pe-${t.k}`}>
                <Icon d={t.icon} />
                {t.label}
              </button>
            ))}
          </div>
          {panel === 'style' ? (
            <div className="style-panel">
              <PaletteRow value={st.color} onPick={(c) => set({ color: c })} testid="pe-palette" />
              {st.tool === 'text' ? (
                <label className="width-row">
                  <span>Yazı boyu</span>
                  <input type="range" min={2} max={14} value={Math.round(st.text * 100)} onChange={(e) => set({ text: Number(e.target.value) / 100 })} aria-label="Yazı boyu" />
                  <b className="width-num">{Math.round(st.text * 100)}</b>
                </label>
              ) : (
                <WidthPicker width={st.width} color={st.color} dash={st.dash} max={40} onWidth={(w) => set({ width: w })} onDash={(d) => set({ dash: d })} />
              )}
            </div>
          ) : null}
          <div className="draw-opts">
            <button className={`chip style-chip${panel === 'style' ? ' on' : ''}`} onClick={() => showPanel(panel === 'style' ? 'tools' : 'style')} data-testid="pe-style">
              <span className="mini-swatch" style={{ ['--c' as string]: st.color }} /> Renk · kalınlık {panel === 'style' ? '▾' : '▴'}
            </button>
            {undo}
            <button className="chip" onClick={() => showPanel(null)} aria-label="Paneli gizle" data-testid="pe-hide">
              ▾ Gizle
            </button>
          </div>
        </div>
      )}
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
