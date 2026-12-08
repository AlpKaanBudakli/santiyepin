import { createPortal } from 'react-dom'
import { useState } from 'react'
import { ColorSheet } from './ColorPicker'
import { Icon } from './Icon'
import { ACCENTS, DEFAULT_THEME, SCALES, useTheme, type ThemeMode } from './theme'

const MODES: { k: ThemeMode; label: string; prev: [string, string, string, string] }[] = [
  { k: 'sistem', label: 'Sistem', prev: ['#1f2a37', '#f4f1ea', '#fffdf8', '#10151c'] },
  { k: 'acik', label: 'Açık', prev: ['#1f2a37', '#f4f1ea', '#fffdf8', '#f4f1ea'] },
  { k: 'koyu', label: 'Koyu', prev: ['#0b1017', '#10151c', '#1f2835', '#10151c'] },
  { k: 'gunes', label: 'Güneş', prev: ['#000000', '#ffffff', '#ffffff', '#ffffff'] },
]

/** Görünüm ayarları: tema, vurgu rengi, yazı boyutu */
export function ThemeSheet({ onClose }: { onClose: () => void }) {
  const [t, set] = useTheme()
  const [picker, setPicker] = useState(false)
  const custom = !ACCENTS.includes(t.accent.toLowerCase())
  return createPortal(
    <div className="sheet-back" onClick={onClose}>
      <div className="bottom-sheet tall" onClick={(e) => e.stopPropagation()} data-testid="theme-sheet">
        <div className="sheet-head">
          <strong>Görünüm</strong>
          <button className="icon-btn" onClick={onClose} aria-label="Kapat">
            ✕
          </button>
        </div>

        <h4 className="section-label">TEMA</h4>
        <div className="theme-modes" role="radiogroup" aria-label="Tema">
          {MODES.map((m) => (
            <button key={m.k} role="radio" aria-checked={t.mode === m.k} className={`theme-mode${t.mode === m.k ? ' on' : ''}`} onClick={() => set({ mode: m.k })} data-testid={`theme-${m.k}`}>
              <span className="tm-prev" style={{ background: m.k === 'sistem' ? `linear-gradient(135deg, ${m.prev[1]} 50%, ${m.prev[3]} 50%)` : m.prev[1] }}>
                <i style={{ background: m.prev[0] }} />
                <b>
                  <span style={{ background: m.prev[2], boxShadow: '0 0 0 1px #0002' }} />
                  <span style={{ background: t.accent, flex: 0.5 }} />
                </b>
              </span>
              {m.label}
            </button>
          ))}
        </div>
        <p className="muted small-text">
          {t.mode === 'sistem'
            ? 'Telefonun ya da bilgisayarın ayarına göre açık veya koyu olur.'
            : t.mode === 'gunes'
              ? 'Siyah-beyaz, kalın çizgili, yüksek kontrast: güneş altında okunsun diye.'
              : t.mode === 'koyu'
                ? 'Gece ve kapalı alanlarda gözü yormaz, pil tasarrufu sağlar.'
                : 'Varsayılan açık tema.'}
        </p>

        <h4 className="section-label">VURGU RENGİ</h4>
        <div className="accent-row">
          {ACCENTS.map((c) => (
            <button
              key={c}
              className={`accent-dot${t.accent.toLowerCase() === c ? ' on' : ''}`}
              style={{ background: c }}
              onClick={() => set({ accent: c })}
              aria-label={`Vurgu rengi ${c}`}
              data-testid="accent"
            >
              {t.accent.toLowerCase() === c && <Icon name="check" size={16} />}
            </button>
          ))}
          <button className={`accent-dot swatch rainbow${custom ? ' on' : ''}`} onClick={() => setPicker(true)} aria-label="Başka renk seç" title="Başka renk" data-testid="accent-custom" />
        </div>

        <h4 className="section-label">YAZI BOYUTU</h4>
        <div className="scale-row" role="radiogroup" aria-label="Yazı boyutu">
          {SCALES.map((s) => (
            <button key={s.v} role="radio" aria-checked={t.scale === s.v} className={`scale-btn${t.scale === s.v ? ' on' : ''}`} onClick={() => set({ scale: s.v })} data-testid={`scale-${s.v}`}>
              <span style={{ fontSize: `${s.v * 1.1}rem` }}>Aa</span>
              <small>{s.label}</small>
            </button>
          ))}
        </div>

        <h4 className="section-label">ÖNİZLEME</h4>
        <div className="theme-sample">
          <span className="pin-badge st-kirmizi">3</span>
          <span className="grow">
            <b className="block">Banyo gider eğimi ters</b>
            <small className="muted">Zemin Kat · Demir Mekanik</small>
          </span>
          <button className="btn small primary">Kaydet</button>
        </div>

        <div className="seg" style={{ marginTop: 14 }}>
          <button className="btn grow" onClick={() => set(DEFAULT_THEME)} data-testid="theme-reset">
            Varsayılana dön
          </button>
          <button className="btn primary grow" onClick={onClose}>
            Tamam
          </button>
        </div>
        <p className="muted small-text">Görünüm ayarları bu cihaza kaydedilir; telefonda ve bilgisayarda farklı seçebilirsin.</p>
      </div>
      {picker && <ColorSheet value={t.accent} onPick={(c) => set({ accent: c.slice(0, 7) })} onClose={() => setPicker(false)} />}
    </div>,
    document.body,
  )
}
