import type React from 'react'
import { useRef, useState } from 'react'
import { MARK_COLORS, type MarkLayer, type Markup } from './db'
import type { DrawTool } from './Viewer'
import { saveColors, saveStamps, useColors, useStamps, type Stamp } from './settings'
import { STAMPS } from './shapes'
import { loadPref, savePref } from './data'

type ToolKind = DrawTool['kind']

const ICON: Record<ToolKind, React.ReactNode> = {
  select: <path d="M5 3l12 8-5 1 3 7-3 1-3-7-4 4z" />,
  pen: <path d="M4 20l4-1 11-11-3-3L5 16zM14 6l3 3" />,
  line: <path d="M5 19L19 5" />,
  arrow: <path d="M5 19L19 5M10 5h9v9" />,
  rect: <rect x="4" y="6" width="16" height="12" rx="1" />,
  ellipse: <ellipse cx="12" cy="12" rx="8" ry="6" />,
  cloud: <path d="M5 9a2 2 0 014-2 2 2 0 014 0 2 2 0 014 0 2 2 0 012 3 2 2 0 01-2 3 2 2 0 01-4 1 2 2 0 01-4 0 2 2 0 01-4-1 2 2 0 01-1-3 2 2 0 011-1z" />,
  area: <path d="M4 16l4-10 8 2 4 9-9 3z" fill="currentColor" fillOpacity=".25" />,
  text: <path d="M5 6h14M12 6v13M9 19h6" />,
  stamp: <path d="M9 4h6v6l3 3v3H6v-3l3-3zM5 20h14" />,
  eraser: <path d="M8 20h12M5 15l8-8 6 6-5 5H9z" />,
}
const LABEL: Record<ToolKind, string> = {
  select: 'Seç',
  pen: 'Kalem',
  line: 'Çizgi',
  arrow: 'Ok',
  rect: 'Kutu',
  ellipse: 'Daire',
  cloud: 'Bulut',
  area: 'Alan',
  text: 'Metin',
  stamp: 'Damga',
  eraser: 'Silgi',
}

type GroupKey = 'select' | 'draw' | 'shape' | 'write' | 'eraser' | 'style'
const GROUPS: { k: GroupKey; label: string; tools: ToolKind[] }[] = [
  { k: 'select', label: 'Seç', tools: ['select'] },
  { k: 'draw', label: 'Çizim', tools: ['pen', 'line', 'arrow'] },
  { k: 'shape', label: 'Şekil', tools: ['rect', 'ellipse', 'cloud', 'area'] },
  { k: 'write', label: 'Yazı', tools: ['text', 'stamp'] },
  { k: 'eraser', label: 'Silgi', tools: ['eraser'] },
  { k: 'style', label: 'Stil', tools: [] },
]

const Svg = ({ children }: { children: React.ReactNode }) => (
  <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {children}
  </svg>
)

interface Props {
  tool: DrawTool
  pickTool: (t: DrawTool) => void
  layers: MarkLayer[]
  active: MarkLayer | null
  onOpenLayers: () => void
  undoN: number
  onUndo: () => void
  onDone: () => void
  selMark: Markup | null
  onEdit: (id: string, changes: Partial<Markup>) => void
  onDeleteSel: (m: Markup) => void
}

export function DrawBar(p: Props) {
  const colors = useColors()
  const stamps = useStamps()
  const [open, setOpen] = useState<GroupKey | null>(() => groupOf(p.tool.kind))
  const [stampEdit, setStampEdit] = useState(false)
  const lastInGroup = useRef<Record<string, ToolKind>>(loadPref('lastTools', {}))

  const choose = (k: ToolKind) => {
    const g = groupOf(k)
    if (g) {
      lastInGroup.current = { ...lastInGroup.current, [g]: k }
      savePref('lastTools', lastInGroup.current)
    }
    p.pickTool({ ...p.tool, kind: k, stamp: k === 'stamp' ? (p.tool.stamp ?? stamps[0]?.text) : p.tool.stamp })
  }
  const tapGroup = (g: (typeof GROUPS)[number]) => {
    if (g.k === 'style') return setOpen(open === 'style' ? null : 'style')
    if (g.tools.length === 1) {
      choose(g.tools[0])
      return setOpen(g.k === 'select' ? 'select' : null)
    }
    const cur = groupOf(p.tool.kind) === g.k ? p.tool.kind : (lastInGroup.current[g.k] ?? g.tools[0])
    choose(cur)
    setOpen(open === g.k ? null : g.k)
  }

  const sel = p.tool.kind === 'select' ? p.selMark : null
  const curGroup = groupOf(p.tool.kind)
  const family = open && open !== 'style' && open !== 'select' && open !== 'eraser' ? GROUPS.find((g) => g.k === open)! : null

  return (
    <div className="draw-bar" data-testid="draw-bar">
      <div className="draw-groups" role="toolbar" aria-label="Çizim araçları">
        {GROUPS.map((g) => {
          const isCur = g.k === 'style' ? open === 'style' : curGroup === g.k
          const shown: ToolKind | null = g.k === 'style' ? null : isCur ? p.tool.kind : (lastInGroup.current[g.k] ?? g.tools[0])
          return (
            <button key={g.k} className={`tool${isCur ? ' on' : ''}${g.k === 'style' ? ' style-tool' : ''}`} onClick={() => tapGroup(g)} aria-expanded={g.tools.length > 1 || g.k === 'style' ? open === g.k : undefined} data-testid={`grp-tool-${g.k}`}>
              {g.k === 'style' ? (
                <span className="style-dot" style={{ background: p.tool.color, height: Math.max(4, Math.min(16, p.tool.width * 1.6)) }} />
              ) : (
                <Svg>{ICON[shown!]}</Svg>
              )}
              <small>
                {g.k === 'style' ? 'Stil' : g.tools.length > 1 && isCur ? LABEL[p.tool.kind] : g.label}
                {(g.tools.length > 1 || g.k === 'style') && ' ▾'}
              </small>
            </button>
          )
        })}
      </div>

      {sel ? (
        <SelBar m={sel} colors={colors} layers={p.layers} onEdit={p.onEdit} onDelete={p.onDeleteSel} />
      ) : (
        <>
          {family && (
            <div className="draw-opts family" data-testid={`family-${family.k}`}>
              {family.tools.map((k) => (
                <button key={k} className={`ftool${p.tool.kind === k ? ' on' : ''}`} onClick={() => choose(k)} data-testid={`tool-${k}`}>
                  <Svg>{ICON[k]}</Svg>
                  {LABEL[k]}
                </button>
              ))}
            </div>
          )}
          {p.tool.kind === 'stamp' && open === 'write' && (
            <div className="draw-opts">
              {stamps.map((st) => (
                <button key={st.text} className={`stamp-chip${p.tool.stamp === st.text ? ' on' : ''}`} style={{ color: st.color, borderColor: st.color }} onClick={() => p.pickTool({ ...p.tool, stamp: st.text })}>
                  {st.text}
                </button>
              ))}
              <button className="chip dashed" onClick={() => setStampEdit(true)} data-testid="stamps-edit">
                ⚙ Damgaları düzenle
              </button>
            </div>
          )}
          {open === 'style' && <StylePanel tool={p.tool} pickTool={p.pickTool} colors={colors} />}
        </>
      )}

      <div className="draw-opts">
        <button className="chip layer-chip" onClick={p.onOpenLayers}>
          <span className="dot" style={{ background: p.active?.color ?? '#999' }} /> {p.active?.name ?? 'Katman seç'} ▾
        </button>
        <button className="chip" disabled={!p.undoN} onClick={p.onUndo} data-testid="undo">
          ↶ Geri al
        </button>
        <button className="btn primary small grow" onClick={p.onDone} data-testid="draw-done">
          Bitti
        </button>
      </div>
      {stampEdit && <StampManager stamps={stamps} colors={colors} onClose={() => setStampEdit(false)} />}
    </div>
  )
}

function groupOf(k: ToolKind): GroupKey | null {
  return GROUPS.find((g) => g.tools.includes(k))?.k ?? null
}

/* ---------- Stil: renk paleti (eklenir/silinir) ve serbest kalınlık ---------- */
function StylePanel({ tool, pickTool, colors }: { tool: DrawTool; pickTool: (t: DrawTool) => void; colors: string[] }) {
  const [edit, setEdit] = useState(false)
  const pick = useRef<HTMLInputElement>(null)
  return (
    <div className="style-panel" data-testid="style-panel">
      <div className="draw-opts wrap-opts">
        {colors.map((c) => (
          <span key={c} className="swatch-wrap">
            <button className={`swatch${tool.color === c ? ' on' : ''}`} style={{ background: c }} onClick={() => pickTool({ ...tool, color: c })} aria-label={`Renk ${c}`} />
            {edit && colors.length > 1 && (
              <button className="swatch-x" aria-label={`${c} rengini paletten çıkar`} onClick={() => void saveColors(colors.filter((x) => x !== c))}>
                ×
              </button>
            )}
          </span>
        ))}
        <button className="swatch add-swatch" aria-label="Palete renk ekle" onClick={() => pick.current?.click()} data-testid="color-add">
          +
        </button>
        <input
          ref={pick}
          type="color"
          className="visually-hidden"
          defaultValue={tool.color}
          onChange={(e) => {
            const c = e.target.value
            if (!colors.includes(c)) void saveColors([...colors, c])
            pickTool({ ...tool, color: c })
          }}
          data-testid="color-input"
        />
        <button className="chip" onClick={() => setEdit((v) => !v)}>
          {edit ? 'Tamam' : 'Paleti düzenle'}
        </button>
        {edit && (
          <button className="chip" onClick={() => void saveColors(MARK_COLORS)}>
            Varsayılan
          </button>
        )}
      </div>
      <label className="width-row">
        <span>Kalınlık</span>
        <input type="range" min={1} max={14} step={1} value={tool.width} onChange={(e) => pickTool({ ...tool, width: Number(e.target.value) })} aria-label="Çizgi kalınlığı" data-testid="width" />
        <svg width="46" height="20" aria-hidden="true">
          <line x1="4" y1="10" x2="42" y2="10" stroke={tool.color} strokeWidth={tool.width} strokeLinecap="round" />
        </svg>
      </label>
    </div>
  )
}

/* ---------- Seçili çizimi düzenleme ---------- */
function SelBar({ m, colors, layers, onEdit, onDelete }: { m: Markup; colors: string[]; layers: MarkLayer[]; onEdit: Props['onEdit']; onDelete: Props['onDeleteSel'] }) {
  return (
    <div className="draw-opts sel-bar wrap-opts" data-testid="sel-bar">
      {colors.map((c) => (
        <button key={c} className={`swatch${m.color === c ? ' on' : ''}`} style={{ background: c }} onClick={() => onEdit(m.id, { color: c })} aria-label={`Rengi ${c} yap`} />
      ))}
      {layers.length > 1 && (
        <select className="chip chip-select" value={m.layer_id} onChange={(e) => onEdit(m.id, { layer_id: e.target.value })} aria-label="Katmana taşı">
          {layers.map((l) => (
            <option key={l.id} value={l.id}>
              {l.name}
            </option>
          ))}
        </select>
      )}
      {(m.kind === 'text' || m.kind === 'stamp') && (
        <button
          className="chip"
          onClick={() => {
            const t = prompt('Metin?', m.text ?? '')?.trim()
            if (t) onEdit(m.id, { text: t })
          }}
        >
          Metni düzenle
        </button>
      )}
      {(m.kind === 'text' || m.kind === 'stamp') && (
        <>
          <button className="chip" aria-label="Küçült" onClick={() => onEdit(m.id, { size: (m.size ?? 0.01) / 1.25 })}>
            A−
          </button>
          <button className="chip" aria-label="Büyüt" onClick={() => onEdit(m.id, { size: (m.size ?? 0.01) * 1.25 })}>
            A+
          </button>
        </>
      )}
      {m.kind !== 'text' && m.kind !== 'stamp' && (
        <label className="width-row inline">
          <input type="range" min={1} max={14} value={m.width} onChange={(e) => onEdit(m.id, { width: Number(e.target.value) })} aria-label="Kalınlık" />
        </label>
      )}
      <button className="chip warn" onClick={() => onDelete(m)} data-testid="sel-delete">
        Sil
      </button>
    </div>
  )
}

/* ---------- Damga yöneticisi ---------- */
function StampManager({ stamps, colors, onClose }: { stamps: Stamp[]; colors: string[]; onClose: () => void }) {
  const [list, setList] = useState<Stamp[]>(stamps)
  const [text, setText] = useState('')
  const [color, setColor] = useState(colors[0] ?? '#d92d20')
  const save = (l: Stamp[]) => {
    setList(l)
    void saveStamps(l)
  }
  const move = (i: number, d: number) => {
    const j = i + d
    if (j < 0 || j >= list.length) return
    const l = [...list]
    ;[l[i], l[j]] = [l[j], l[i]]
    save(l)
  }
  return (
    <div className="sheet-back" onClick={onClose}>
      <div className="bottom-sheet" onClick={(e) => e.stopPropagation()} data-testid="stamp-manager">
        <div className="sheet-head">
          <strong>Damgalar</strong>
          <button className="icon-btn" onClick={onClose} aria-label="Kapat">
            ✕
          </button>
        </div>
        <p className="muted small-text">Damgalar hesabına kaydedilir; bütün paftalarda ve diğer cihazlarında kullanılır. Daha önce plana konmuş damgalar değişmez.</p>
        {list.map((st, i) => (
          <div key={i} className="stamp-row">
            <input
              value={st.text}
              onChange={(e) => setList(list.map((x, j) => (j === i ? { ...x, text: e.target.value } : x)))}
              onBlur={() => save(list.map((x) => ({ ...x, text: x.text.trim() || 'DAMGA' })))}
              style={{ color: st.color, borderColor: st.color }}
              className="stamp-input"
              aria-label="Damga yazısı"
            />
            <input type="color" value={st.color} onChange={(e) => save(list.map((x, j) => (j === i ? { ...x, color: e.target.value } : x)))} aria-label="Damga rengi" className="color-input" />
            <button className="icon-btn" aria-label="Yukarı" onClick={() => move(i, -1)}>
              ↑
            </button>
            <button className="icon-btn" aria-label="Aşağı" onClick={() => move(i, 1)}>
              ↓
            </button>
            <button className="icon-btn danger-text" aria-label="Damgayı sil" onClick={() => list.length > 1 && save(list.filter((_, j) => j !== i))}>
              🗑
            </button>
          </div>
        ))}
        <div className="stamp-row new">
          <input value={text} onChange={(e) => setText(e.target.value)} placeholder="Yeni damga (örn. ⚡ ELEKTRİK)" aria-label="Yeni damga yazısı" className="stamp-input" style={{ color, borderColor: color }} data-testid="stamp-new" />
          <input type="color" value={color} onChange={(e) => setColor(e.target.value)} aria-label="Yeni damga rengi" className="color-input" />
          <button
            className="btn primary small"
            onClick={() => {
              const t = text.trim()
              if (!t) return
              save([...list, { text: t.toLocaleUpperCase('tr'), color }])
              setText('')
            }}
            data-testid="stamp-add"
          >
            Ekle
          </button>
        </div>
        <div className="chip-row">
          {colors.map((c) => (
            <button key={c} className={`swatch small${color === c ? ' on' : ''}`} style={{ background: c }} onClick={() => setColor(c)} aria-label={`Yeni damga rengi ${c}`} />
          ))}
        </div>
        <button className="link-btn" onClick={() => confirm('Damgalar varsayılan dörtlüye dönsün mü?') && save(STAMPS)}>
          Varsayılanlara dön
        </button>
      </div>
    </div>
  )
}
