import { createPortal } from 'react-dom'
import { useEffect, useRef, useState } from 'react'
import { loadPref, savePref } from './data'
import { MARK_COLORS } from './db'
import { saveColors, useColors } from './settings'
import { dashArray } from './shapes'

/* ---------- Renk dönüşümleri ---------- */

export interface RGBA {
  r: number
  g: number
  b: number
  a: number
}

export function parseColor(c: string): RGBA {
  let h = (c || '#000000').trim().replace('#', '')
  if (h.length === 3 || h.length === 4) h = [...h].map((x) => x + x).join('')
  const n = (i: number) => parseInt(h.slice(i, i + 2), 16)
  const r = n(0),
    g = n(2),
    b = n(4)
  const a = h.length >= 8 ? n(6) / 255 : 1
  return { r: isNaN(r) ? 0 : r, g: isNaN(g) ? 0 : g, b: isNaN(b) ? 0 : b, a: isNaN(a) ? 1 : a }
}

const hx = (v: number) =>
  Math.round(Math.max(0, Math.min(255, v)))
    .toString(16)
    .padStart(2, '0')
export function toHex({ r, g, b, a }: RGBA): string {
  return `#${hx(r)}${hx(g)}${hx(b)}${a < 0.995 ? hx(a * 255) : ''}`
}
/** Saydamlığı atılmış (opak) renk */
export const solid = (c: string) => toHex({ ...parseColor(c), a: 1 })
export const alphaOf = (c: string) => parseColor(c).a
export const withAlpha = (c: string, a: number) => toHex({ ...parseColor(c), a })

function rgbToHsv({ r, g, b }: RGBA) {
  r /= 255
  g /= 255
  b /= 255
  const max = Math.max(r, g, b),
    min = Math.min(r, g, b),
    d = max - min
  let h = 0
  if (d) {
    if (max === r) h = ((g - b) / d) % 6
    else if (max === g) h = (b - r) / d + 2
    else h = (r - g) / d + 4
    h *= 60
    if (h < 0) h += 360
  }
  return { h, s: max ? d / max : 0, v: max }
}
function hsvToRgb(h: number, s: number, v: number) {
  const c = v * s
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1))
  const m = v - c
  const [r, g, b] = h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x] : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x]
  return { r: (r + m) * 255, g: (g + m) * 255, b: (b + m) * 255 }
}
function hslHex(h: number, s: number, l: number) {
  s /= 100
  l /= 100
  const k = (n: number) => (n + h / 30) % 12
  const a = s * Math.min(l, 1 - l)
  const f = (n: number) => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)))
  return toHex({ r: f(0) * 255, g: f(8) * 255, b: f(4) * 255, a: 1 })
}

/** Geniş hazır renk tablosu: 12 ton × 7 açıklık + griler */
const HUES = [0, 18, 32, 45, 58, 85, 130, 165, 190, 210, 235, 265, 290, 325]
const LIGHTS: [number, number][] = [
  [80, 22],
  [85, 32],
  [85, 42],
  [90, 52],
  [85, 64],
  [80, 76],
  [75, 88],
]
export const PRESETS: string[][] = [
  ...LIGHTS.map(([s, l]) => HUES.map((h) => hslHex(h, s, l))),
  ['#000000', '#1f2a37', '#374151', '#4b5563', '#6b7280', '#9ca3af', '#c4c8ce', '#d1d5db', '#e5e7eb', '#f3f4f6', '#ffffff', '#8b5a2b', '#a16207', '#78350f'],
]

/* ---------- Son kullanılanlar (bu cihaz) ---------- */
export const recentColors = () => loadPref<string[]>('recentColors', [])
export function pushRecentColor(c: string) {
  const s = c.toLowerCase()
  savePref('recentColors', [s, ...recentColors().filter((x) => x !== s)].slice(0, 10))
}

/* ---------- Tam renk seçici ---------- */

export function ColorPicker({ value, onChange }: { value: string; onChange: (c: string) => void }) {
  const init = parseColor(value)
  const [hsv, setHsv] = useState(() => rgbToHsv(init))
  const [alpha, setAlpha] = useState(init.a)
  const [hex, setHex] = useState(value)
  const sv = useRef<HTMLDivElement>(null)
  const last = useRef(value)

  // Dışarıdan renk değişirse (hazır renge dokunma) iç durumu güncelle
  useEffect(() => {
    if (value.toLowerCase() === last.current.toLowerCase()) return
    last.current = value
    const p = parseColor(value)
    const n = rgbToHsv(p)
    setHsv((o) => ({ h: n.s === 0 || n.v === 0 ? o.h : n.h, s: n.s, v: n.v }))
    setAlpha(p.a)
    setHex(value)
  }, [value])

  const emit = (h: { h: number; s: number; v: number }, a: number) => {
    const c = toHex({ ...hsvToRgb(h.h, h.s, h.v), a })
    last.current = c
    setHex(c)
    onChange(c)
  }
  const fromPoint = (e: React.PointerEvent) => {
    const r = sv.current!.getBoundingClientRect()
    const s = Math.min(1, Math.max(0, (e.clientX - r.left) / r.width))
    const v = 1 - Math.min(1, Math.max(0, (e.clientY - r.top) / r.height))
    const n = { ...hsv, s, v }
    setHsv(n)
    emit(n, alpha)
  }
  const opaque = toHex({ ...hsvToRgb(hsv.h, hsv.s, hsv.v), a: 1 })

  return (
    <div className="cp" data-testid="color-picker">
      <div className="cp-grid" role="listbox" aria-label="Hazır renkler">
        {PRESETS.flat().map((c, i) => (
          <button
            key={i}
            className={`cp-cell${solid(value).toLowerCase() === c ? ' on' : ''}`}
            style={{ background: c }}
            onClick={() => {
              const p = parseColor(c)
              const n = rgbToHsv(p)
              setHsv((o) => ({ h: n.s === 0 ? o.h : n.h, s: n.s, v: n.v }))
              const out = withAlpha(c, alpha)
              last.current = out
              setHex(out)
              onChange(out)
            }}
            aria-label={`Renk ${c}`}
          />
        ))}
      </div>
      <div
        ref={sv}
        className="cp-sv"
        style={{ background: `hsl(${hsv.h} 100% 50%)` }}
        onPointerDown={(e) => {
          sv.current?.setPointerCapture(e.pointerId)
          fromPoint(e)
        }}
        onPointerMove={(e) => e.buttons && fromPoint(e)}
        data-testid="cp-sv"
      >
        <span className="cp-knob" style={{ left: `${hsv.s * 100}%`, top: `${(1 - hsv.v) * 100}%`, background: opaque }} />
      </div>
      <label className="cp-slider">
        <span>Ton</span>
        <input
          type="range"
          min={0}
          max={359}
          value={Math.round(hsv.h)}
          className="cp-hue"
          onChange={(e) => {
            const n = { ...hsv, h: Number(e.target.value), s: hsv.s || 0.85, v: hsv.v || 0.85 }
            setHsv(n)
            emit(n, alpha)
          }}
          aria-label="Renk tonu"
        />
      </label>
      <label className="cp-slider">
        <span>Saydamlık</span>
        <input
          type="range"
          min={10}
          max={100}
          value={Math.round(alpha * 100)}
          className="cp-alpha"
          style={{ ['--c' as string]: opaque }}
          onChange={(e) => {
            const a = Number(e.target.value) / 100
            setAlpha(a)
            emit(hsv, a)
          }}
          aria-label="Opaklık"
          data-testid="cp-alpha"
        />
        <b>%{Math.round(alpha * 100)}</b>
      </label>
      <div className="cp-hexrow">
        <span className="cp-preview" style={{ ['--c' as string]: hex }} />
        <input
          value={hex}
          onChange={(e) => {
            const v = e.target.value.trim()
            setHex(v)
            if (/^#?([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(v)) {
              const c = toHex(parseColor(v.startsWith('#') ? v : `#${v}`))
              const p = parseColor(c)
              setHsv(rgbToHsv(p))
              setAlpha(p.a)
              last.current = c
              onChange(c)
            }
          }}
          aria-label="Renk kodu"
          spellCheck={false}
          data-testid="cp-hex"
        />
      </div>
    </div>
  )
}

/* ---------- Palet satırı + "diğer renk" ---------- */

/**
 * Kullanıcının kendi paleti (hesabına kaydedilir) + son kullanılanlar.
 * Paleti düzenle: renk çıkar; + ile o anki rengi ekle; "Tüm renkler" tam seçiciyi açar.
 */
export function PaletteRow({ value, onPick, testid }: { value: string; onPick: (c: string) => void; testid?: string }) {
  const colors = useColors()
  const [edit, setEdit] = useState(false)
  const [full, setFull] = useState(false)
  const recent = recentColors().filter((c) => !colors.some((x) => x.toLowerCase() === c))
  const pick = (c: string) => {
    pushRecentColor(c)
    onPick(c)
  }
  const inPalette = colors.some((c) => c.toLowerCase() === value.toLowerCase())
  return (
    <>
      <div className="draw-opts wrap-opts palette-row" data-testid={testid}>
        {colors.map((c) => (
          <span key={c} className="swatch-wrap">
            <button className={`swatch${value.toLowerCase() === c.toLowerCase() ? ' on' : ''}`} style={{ ['--c' as string]: c }} onClick={() => pick(c)} aria-label={`Renk ${c}`} />
            {edit && colors.length > 1 && (
              <button className="swatch-x" aria-label={`${c} rengini paletten çıkar`} onClick={() => void saveColors(colors.filter((x) => x !== c))}>
                ×
              </button>
            )}
          </span>
        ))}
        {!edit &&
          recent
            .slice(0, 4)
            .map((c) => (
              <button
                key={'r' + c}
                className={`swatch recent${value.toLowerCase() === c ? ' on' : ''}`}
                style={{ ['--c' as string]: c }}
                onClick={() => pick(c)}
                aria-label={`Son kullanılan renk ${c}`}
                title="Son kullanılan"
              />
            ))}
        <button className="swatch rainbow" onClick={() => setFull(true)} aria-label="Tüm renkler" title="Tüm renkler" data-testid="color-more" />
        <button className="chip" onClick={() => setEdit((v) => !v)} data-testid="palette-edit">
          {edit ? 'Tamam' : 'Paleti düzenle'}
        </button>
        {edit && (
          <>
            {!inPalette && (
              <button className="chip" onClick={() => void saveColors([...colors, value])}>
                + Bu rengi ekle <span className="mini-swatch" style={{ ['--c' as string]: value }} />
              </button>
            )}
            <button className="chip" onClick={() => void saveColors(MARK_COLORS)}>
              Varsayılan
            </button>
          </>
        )}
      </div>
      {full && <ColorSheet value={value} onPick={onPick} onClose={() => setFull(false)} />}
    </>
  )
}

export function ColorSheet({ value, onPick, onClose }: { value: string; onPick: (c: string) => void; onClose: () => void }) {
  const colors = useColors()
  const [c, setC] = useState(value)
  const inPalette = colors.some((x) => x.toLowerCase() === c.toLowerCase())
  return createPortal(
    <div className="sheet-back" onClick={onClose}>
      <div className="bottom-sheet" onClick={(e) => e.stopPropagation()} data-testid="color-sheet">
        <div className="sheet-head">
          <strong>Renk seç</strong>
          <span className="mini-swatch big" style={{ ['--c' as string]: c }} />
          <button className="icon-btn" onClick={onClose} aria-label="Kapat">
            ✕
          </button>
        </div>
        <ColorPicker
          value={c}
          onChange={(n) => {
            setC(n)
            onPick(n)
          }}
        />
        <div className="seg" style={{ marginTop: 10 }}>
          <button className="btn grow" disabled={inPalette} onClick={() => void saveColors([...colors, c])} data-testid="color-save-palette">
            {inPalette ? 'Palette var' : 'Palete ekle'}
          </button>
          <button
            className="btn primary grow"
            onClick={() => {
              pushRecentColor(c)
              onClose()
            }}
            data-testid="color-done"
          >
            Tamam
          </button>
        </div>
      </div>
    </div>,
    document.body,
  )
}

/* ---------- Kalınlık ve çizgi tipi ---------- */

export type Dash = 'solid' | 'dash' | 'dot'
export const DASHES: { k: Dash; label: string }[] = [
  { k: 'solid', label: 'Düz' },
  { k: 'dash', label: 'Kesikli' },
  { k: 'dot', label: 'Noktalı' },
]

export function WidthPicker({
  width,
  color,
  dash,
  max = 30,
  onWidth,
  onDash,
}: {
  width: number
  color: string
  dash?: Dash | null
  max?: number
  onWidth: (w: number) => void
  onDash?: (d: Dash) => void
}) {
  const presets = [1, 2, 4, 7, 12, 20].filter((x) => x <= max)
  return (
    <div className="width-picker">
      <label className="width-row">
        <span>Kalınlık</span>
        <input type="range" min={1} max={max} step={1} value={width} onChange={(e) => onWidth(Number(e.target.value))} aria-label="Çizgi kalınlığı" data-testid="width" />
        <b className="width-num">{width}</b>
      </label>
      <div className="draw-opts">
        {presets.map((w) => (
          <button key={w} className={`width-chip${width === w ? ' on' : ''}`} onClick={() => onWidth(w)} aria-label={`Kalınlık ${w}`}>
            <svg width="34" height="22" aria-hidden="true">
              <line x1="5" y1="11" x2="29" y2="11" stroke={solid(color)} strokeWidth={Math.min(18, w)} strokeLinecap="round" />
            </svg>
          </button>
        ))}
        {onDash && <span className="chip-sep" />}
        {onDash &&
          DASHES.map((d) => (
            <button
              key={d.k}
              className={`width-chip dash${(dash ?? 'solid') === d.k ? ' on' : ''}`}
              onClick={() => onDash(d.k)}
              aria-label={`${d.label} çizgi`}
              title={d.label}
              data-testid={`dash-${d.k}`}
            >
              <svg width="40" height="22" aria-hidden="true">
                <line x1="5" y1="11" x2="35" y2="11" stroke={solid(color)} strokeWidth={3} strokeLinecap="round" strokeDasharray={dashArray(d.k, 3)?.join(' ')} />
              </svg>
            </button>
          ))}
      </div>
    </div>
  )
}
