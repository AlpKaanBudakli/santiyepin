import type React from 'react'
import { useRef, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { MARK_COLORS, addMarkLayer, addMarkup, addPin, alive, db, deleteMarkLayer, patch, softDelete, type MarkKind, type MarkLayer, type Markup } from './db'
import { STAMPS } from './shapes'
import { buildPlanPdf, shareOrDownload } from './Report'
import { Viewer, type DrawTool, type PdfLayer, type ViewerHandle } from './Viewer'
import { PinSheet } from './PinSheet'
import { FilterBar, applyFilter, type PinFilter } from './filters'
import { loadPref, savePref } from './data'
import { SyncBadge } from './Account'
import { canEditOwner, useSync } from './sync'
import { ShareBanner, ownerLabel } from './Home'

interface Vis {
  pins: boolean
  layers: Record<string, boolean>
  pdf: Record<string, boolean>
}

const TOOLS: { k: DrawTool['kind']; label: string; icon: React.ReactNode }[] = [
  { k: 'select', label: 'Seç', icon: <path d="M5 3l12 8-5 1 3 7-3 1-3-7-4 4z" /> },
  { k: 'pen', label: 'Kalem', icon: <path d="M4 20l4-1 11-11-3-3L5 16zM14 6l3 3" /> },
  { k: 'line', label: 'Çizgi', icon: <path d="M5 19L19 5" /> },
  { k: 'arrow', label: 'Ok', icon: <path d="M5 19L19 5M10 5h9v9" /> },
  { k: 'rect', label: 'Kutu', icon: <rect x="4" y="6" width="16" height="12" rx="1" /> },
  { k: 'cloud', label: 'Bulut', icon: <path d="M5 9a2 2 0 014-2 2 2 0 014 0 2 2 0 014 0 2 2 0 012 3 2 2 0 01-2 3 2 2 0 01-4 1 2 2 0 01-4 0 2 2 0 01-4-1 2 2 0 01-1-3 2 2 0 011-1z" /> },
  { k: 'ellipse', label: 'Daire', icon: <ellipse cx="12" cy="12" rx="8" ry="6" /> },
  { k: 'area', label: 'Alan', icon: <path d="M4 16l4-10 8 2 4 9-9 3z" fill="currentColor" fillOpacity=".25" /> },
  { k: 'text', label: 'Metin', icon: <path d="M5 6h14M12 6v13M9 19h6" /> },
  { k: 'stamp', label: 'Damga', icon: <path d="M9 4h6v6l3 3v3H6v-3l3-3zM5 20h14" /> },
  { k: 'eraser', label: 'Silgi', icon: <path d="M8 20h12M5 15l8-8 6 6-5 5H9z" /> },
]

export function SheetScreen({ sheetId, pinId }: { sheetId: string; pinId?: string | null }) {
  const sheet = useLiveQuery(() => db.sheets.get(sheetId), [sheetId])
  const unit = useLiveQuery(async () => (sheet ? db.units.get(sheet.unit_id) : undefined), [sheet?.unit_id])
  const pins = useLiveQuery(() => db.pins.where('sheet_id').equals(sheetId).filter(alive).toArray(), [sheetId]) ?? []
  const layers = useLiveQuery(() => db.mlayers.where('sheet_id').equals(sheetId).filter(alive).sortBy('sort_order'), [sheetId]) ?? []
  const markups = useLiveQuery(() => db.markups.where('sheet_id').equals(sheetId).filter(alive).toArray(), [sheetId]) ?? []
  const [addMode, setAddMode] = useState(false)
  const [selId, setSelId] = useState<string | null>(pinId ?? null)
  const [list, setList] = useState(false)
  const [panel, setPanel] = useState(false)
  const [filter, setFilterState] = useState<PinFilter>(() => loadPref<PinFilter>('planFilter', { status: 'hepsi', sub: null }))
  const [vis, setVisState] = useState<Vis>(() => loadPref<Vis>('vis:' + sheetId, { pins: true, layers: {}, pdf: {} }))
  const [pdfLayers, setPdfLayers] = useState<PdfLayer[]>([])
  const [drawing, setDrawing] = useState(false)
  const [tool, setTool] = useState<DrawTool>(() => loadPref<DrawTool>('tool', { kind: 'pen', color: MARK_COLORS[0], width: 3 }))
  const [activeLayer, setActiveLayer] = useState<string | null>(null)
  type Act = { t: 'create'; id: string } | { t: 'update'; id: string; before: Partial<Markup> } | { t: 'delete'; id: string }
  const undo = useRef<Act[]>([])
  const [undoN, setUndoN] = useState(0)
  const pushUndo = (a: Act) => {
    undo.current.push(a)
    if (undo.current.length > 50) undo.current.shift()
    setUndoN(undo.current.length)
  }
  const [selMark, setSelMark] = useState<string | null>(null)
  const [sharing, setSharing] = useState(false)
  const viewer = useRef<ViewerHandle>(null)
  const sync = useSync()

  const setFilter = (f: PinFilter) => (setFilterState(f), savePref('planFilter', f))
  const setVis = (v: Vis) => (setVisState(v), savePref('vis:' + sheetId, v))
  const pickTool = (t: DrawTool) => {
    if (t.kind !== 'select') setSelMark(null)
    setTool(t)
    savePref('tool', t)
  }
  const editMark = async (id: string, changes: Partial<Markup>) => {
    const cur = markups.find((m) => m.id === id)
    if (!cur) return
    const before: Partial<Markup> = {}
    for (const k of Object.keys(changes) as (keyof Markup)[]) (before as Record<string, unknown>)[k] = cur[k]
    pushUndo({ t: 'update', id, before })
    await patch<Markup>('markups', id, changes)
  }
  const doUndo = async () => {
    const a = undo.current.pop()
    setUndoN(undo.current.length)
    if (!a) return
    if (a.t === 'create') await softDelete('markups', a.id)
    else if (a.t === 'delete') await patch<Markup>('markups', a.id, { deleted_at: null })
    else await patch<Markup>('markups', a.id, a.before)
  }

  if (sheet === undefined) return <div className="center-msg">Yükleniyor…</div>
  if (!sheet || sheet.deleted_at) return <div className="center-msg">Pafta bulunamadı.</div>

  const ro = !canEditOwner(sheet.owner_id, sync)
  const sharedBy = ownerLabel(sheet.owner_id, sync)
  const layerOn = (l: MarkLayer) => vis.layers[l.id] !== false
  const shown = vis.pins ? applyFilter(pins, filter) : []
  const sel = pins.find((p) => p.id === selId) ?? null
  const visible = sel && !shown.includes(sel) ? [...shown, sel] : shown
  const visibleMarks = markups.filter((m) => {
    const l = layers.find((x) => x.id === m.layer_id)
    return l && layerOn(l)
  })
  const back = unit ? `#/u/${unit.id}` : '#/'
  const sorted = [...applyFilter(pins, filter)].sort((a, b) => a.pin_no - b.pin_no)
  const active = layers.find((l) => l.id === activeLayer && layerOn(l)) ?? layers.find(layerOn) ?? null

  const startDrawing = async () => {
    setAddMode(false)
    setSelId(null)
    if (!layers.length) {
      const l = await addMarkLayer(sheet.id, 'İşaretlemeler')
      setActiveLayer(l.id)
    } else if (!active) {
      // Hepsi kapalıysa ilkini aç
      setVis({ ...vis, layers: { ...vis.layers, [layers[0].id]: true } })
      setActiveLayer(layers[0].id)
    }
    setDrawing(true)
  }

  return (
    <div className={`sheet-screen${ro ? ' ro' : ''}`}>
      <header className="topbar">
        <a className="icon-btn" href={back} aria-label="Geri">
          ←
        </a>
        <div className="top-title">
          <strong className="ellipsis">{sheet.code}</strong>
          <small>
            {unit?.name} · rev {sheet.revision}
            {!sheet.is_current ? ' (eski revizyon)' : ''}
          </small>
        </div>
        <button
          className="icon-btn share-btn"
          disabled={sharing}
          aria-label="Planı PDF olarak paylaş"
          data-testid="share-plan"
          onClick={async () => {
            setSharing(true)
            try {
              const f = await buildPlanPdf(sheet, `${unit?.name ?? ''} · ${sheet.code}`, applyFilter(pins, filter))
              await shareOrDownload(f)
            } catch (e) {
              alert((e as Error).message)
            } finally {
              setSharing(false)
            }
          }}
        >
          {sharing ? '…' : (
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
              <path d="M12 3v12M7 8l5-5 5 5M5 14v6h14v-6" />
            </svg>
          )}
        </button>
        <button className="layers-btn" onClick={() => setPanel(true)} aria-label="Katmanlar" data-testid="layers-btn">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
            <path d="M12 3l9 5-9 5-9-5zM3 13l9 5 9-5" />
          </svg>
          <span className="wide-only">Katmanlar</span>
        </button>
        <SyncBadge />
      </header>

      {sharedBy && <ShareBanner ro={ro} by={sharedBy} />}
      {vis.pins && !drawing && (
        <div className="sheet-filters">
          <FilterBar value={filter} onChange={setFilter} pins={pins} />
        </div>
      )}

      <div className="viewer-host">
        <Viewer
          ref={viewer}
          sheet={sheet}
          initialFocus={pinId ? (pins.find((p) => p.id === pinId) ?? null) : null}
          pins={visible}
          addMode={addMode}
          selectedId={selId}
          markups={visibleMarks}
          tool={drawing ? tool : null}
          pdfVisibility={vis.pdf}
          onPdfLayers={setPdfLayers}
          onAddPin={async (x, y) => {
            if (drawing || ro) return
            const p = await addPin(sheet.id, x, y)
            if (!vis.pins) setVis({ ...vis, pins: true })
            setAddMode(false)
            setSelId(p.id)
          }}
          onPinTap={(id) => !drawing && setSelId(id)}
          onMarkDone={async (m) => {
            if (!active) return
            const stamp = m.kind === 'stamp' ? STAMPS.find((x) => x.text === m.text) : null
            const row = await addMarkup({ sheet_id: sheet.id, layer_id: active.id, kind: m.kind as MarkKind, pts: m.pts, color: stamp?.color ?? tool.color, width: tool.width, text: m.text ?? null, size: m.size ?? null })
            pushUndo({ t: 'create', id: row.id })
          }}
          onErase={(id) => {
            pushUndo({ t: 'delete', id })
            void softDelete('markups', id)
          }}
          selectedMarkId={selMark}
          onSelectMark={setSelMark}
          onMoveMark={(id, pts) => void editMark(id, { pts })}
        />
        {addMode && <div className="hint">Eksiğin yerine dokun</div>}
        {drawing && (
          <div className="hint">
            {tool.kind === 'eraser'
              ? 'Silmek için çizime dokun'
              : tool.kind === 'select'
                ? selMark
                  ? 'Taşımak için sürükle · alttan düzenle'
                  : 'Düzenlemek için bir çizime dokun'
                : tool.kind === 'text'
                  ? 'Yazının yerine dokun'
                  : tool.kind === 'stamp'
                    ? 'Damganın yerine dokun'
                    : tool.kind === 'area'
                      ? 'Alanın çevresini parmakla çiz'
                      : 'Tek parmakla çiz · iki parmakla kaydır/yakınlaş'}
          </div>
        )}
      </div>

      {drawing ? (
        <div className="draw-bar" data-testid="draw-bar">
          <div className="draw-tools" role="toolbar" aria-label="Çizim araçları">
            {TOOLS.map((t) => (
              <button key={t.k} className={`tool${tool.kind === t.k ? ' on' : ''}`} onClick={() => pickTool({ ...tool, kind: t.k })} aria-pressed={tool.kind === t.k} data-testid={`tool-${t.k}`}>
                <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  {t.icon}
                </svg>
                <small>{t.label}</small>
              </button>
            ))}
          </div>
          {tool.kind === 'select' && selMark ? (
            (() => {
              const m = markups.find((x) => x.id === selMark)
              if (!m) return null
              return (
                <div className="draw-opts sel-bar" data-testid="sel-bar">
                  {MARK_COLORS.map((c) => (
                    <button key={c} className={`swatch${m.color === c ? ' on' : ''}`} style={{ background: c }} onClick={() => void editMark(m.id, { color: c })} aria-label={`Rengi ${c} yap`} />
                  ))}
                  {layers.length > 1 && (
                    <select className="chip chip-select" value={m.layer_id} onChange={(e) => void editMark(m.id, { layer_id: e.target.value })} aria-label="Katmana taşı">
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
                        if (t) void editMark(m.id, { text: t })
                      }}
                    >
                      Metni düzenle
                    </button>
                  )}
                  {m.kind !== 'text' && m.kind !== 'stamp' && (
                    <button className="chip" onClick={() => void editMark(m.id, { width: m.width >= 5 ? 3 : 6 })}>
                      {m.width >= 5 ? 'İnce yap' : 'Kalın yap'}
                    </button>
                  )}
                  <button
                    className="chip warn"
                    onClick={() => {
                      pushUndo({ t: 'delete', id: m.id })
                      void softDelete('markups', m.id)
                      setSelMark(null)
                    }}
                    data-testid="sel-delete"
                  >
                    Sil
                  </button>
                </div>
              )
            })()
          ) : tool.kind === 'stamp' ? (
            <div className="draw-opts">
              {STAMPS.map((st) => (
                <button key={st.text} className={`stamp-chip${tool.stamp === st.text || (!tool.stamp && st === STAMPS[0]) ? ' on' : ''}`} style={{ color: st.color, borderColor: st.color }} onClick={() => pickTool({ ...tool, stamp: st.text })}>
                  {st.text}
                </button>
              ))}
            </div>
          ) : (
            <div className="draw-opts">
              {MARK_COLORS.map((c) => (
                <button key={c} className={`swatch${tool.color === c ? ' on' : ''}`} style={{ background: c }} onClick={() => pickTool({ ...tool, color: c })} aria-label={`Renk ${c}`} />
              ))}
              <button className="chip" onClick={() => pickTool({ ...tool, width: tool.width >= 5 ? 3 : 6 })}>
                {tool.width >= 5 ? 'Kalın' : 'İnce'}
              </button>
            </div>
          )}
          <div className="draw-opts">
            <button className="chip layer-chip" onClick={() => setPanel(true)}>
              <span className="dot" style={{ background: active?.color ?? '#999' }} /> {active?.name ?? 'Katman seç'} ▾
            </button>
            <button className="chip" disabled={!undoN} onClick={() => void doUndo()} data-testid="undo">
              ↶ Geri al
            </button>
            <button className="btn primary small grow" onClick={() => (setDrawing(false), setSelMark(null))} data-testid="draw-done">
              Bitti
            </button>
          </div>
        </div>
      ) : (
        <footer className="bottombar">
          <button className="btn" onClick={() => setList(true)} data-testid="pin-list-btn">
            Liste ({sorted.length})
          </button>
          <button className="btn edit-only" onClick={() => void startDrawing()} data-testid="draw-btn">
            ✎ Çiz
          </button>
          <button className={`btn grow edit-only ${addMode ? 'warn' : 'primary'}`} onClick={() => setAddMode((v) => !v)} data-testid="add-pin">
            {addMode ? 'Vazgeç' : '＋ Eksik'}
          </button>
        </footer>
      )}
      {!ro && !addMode && !drawing && pins.length === 0 && <div className="first-hint">İpucu: plana parmağını basılı tutarak da eksik ekleyebilirsin.</div>}

      {sel && <PinSheet key={sel.id} pin={sel} readOnly={ro} place={`${unit?.name ?? ''} · ${sheet.code}`} onClose={() => setSelId(null)} />}

      {panel && (
        <LayersPanel
          layers={layers}
          markups={markups}
          pdfLayers={pdfLayers}
          vis={vis}
          setVis={setVis}
          pinCount={pins.length}
          activeId={active?.id ?? null}
          setActive={setActiveLayer}
          sheetId={sheet.id}
          readOnly={ro}
          onClose={() => setPanel(false)}
        />
      )}

      {list && (
        <div className="sheet-back" onClick={() => setList(false)}>
          <div className="bottom-sheet" onClick={(e) => e.stopPropagation()}>
            <div className="sheet-head">
              <strong>Bu paftadaki eksikler</strong>
              <button className="icon-btn" onClick={() => setList(false)} aria-label="Kapat">
                ✕
              </button>
            </div>
            {sorted.length === 0 && <p className="muted">Bu süzgeçte eksik yok.</p>}
            <ul className="rows">
              {sorted.map((p) => (
                <li
                  key={p.id}
                  className="row clickable"
                  onClick={() => {
                    setList(false)
                    if (!vis.pins) setVis({ ...vis, pins: true })
                    setSelId(p.id)
                    viewer.current?.focus(p.x, p.y)
                  }}
                >
                  <span className={`pin-badge st-${p.status}`}>{p.pin_no}</span>
                  <span className="grow">{p.title || <em className="muted">başlıksız</em>}</span>
                  {p.photo_ids.length > 0 && <span aria-label="Fotoğraflı">📷</span>}
                </li>
              ))}
            </ul>
          </div>
        </div>
      )}
    </div>
  )
}

function Eye({ on }: { on: boolean }) {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
      <path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12z" />
      {on ? <circle cx="12" cy="12" r="3" /> : <path d="M4 4l16 16" />}
    </svg>
  )
}

function LayersPanel({
  layers,
  markups,
  pdfLayers,
  vis,
  setVis,
  pinCount,
  activeId,
  setActive,
  sheetId,
  readOnly,
  onClose,
}: {
  layers: MarkLayer[]
  markups: { layer_id: string }[]
  pdfLayers: PdfLayer[]
  vis: Vis
  setVis: (v: Vis) => void
  pinCount: number
  activeId: string | null
  setActive: (id: string) => void
  sheetId: string
  readOnly: boolean
  onClose: () => void
}) {
  const [name, setName] = useState('')
  const [menu, setMenu] = useState<string | null>(null)
  const pdfOn = (l: PdfLayer) => vis.pdf[l.id] ?? l.visible
  const allPdf = (v: boolean) => setVis({ ...vis, pdf: Object.fromEntries(pdfLayers.map((l) => [l.id, v])) })
  return (
    <div className="sheet-back" onClick={onClose}>
      <div className="bottom-sheet layers-panel" onClick={(e) => e.stopPropagation()} data-testid="layers-panel">
        <div className="sheet-head">
          <strong>Katmanlar</strong>
          <button className="icon-btn" onClick={onClose} aria-label="Kapat">
            ✕
          </button>
        </div>

        <h4 className="section-label">EKSİKLER</h4>
        <div className="lrow">
          <button className={`eye${vis.pins ? ' on' : ''}`} onClick={() => setVis({ ...vis, pins: !vis.pins })} aria-label={vis.pins ? 'Pimleri gizle' : 'Pimleri göster'} data-testid="eye-pins">
            <Eye on={vis.pins} />
          </button>
          <span className="grow">Pimler</span>
          <small className="muted">{pinCount}</small>
        </div>

        <h4 className="section-label">ÇİZİM KATMANLARI</h4>
        {layers.length === 0 && <p className="muted small-text">Henüz çizim katmanı yok. “Çiz” dediğinde ilki kendiliğinden açılır.</p>}
        {layers.map((l) => {
          const on = vis.layers[l.id] !== false
          const n = markups.filter((m) => m.layer_id === l.id).length
          return (
            <div key={l.id} className="lrow">
              <button className={`eye${on ? ' on' : ''}`} onClick={() => setVis({ ...vis, layers: { ...vis.layers, [l.id]: !on } })} aria-label={on ? 'Katmanı gizle' : 'Katmanı göster'} data-testid={`eye-${l.name}`}>
                <Eye on={on} />
              </button>
              <span className="dot" style={{ background: l.color }} />
              <button className="grow lname" onClick={() => (setActive(l.id), on || setVis({ ...vis, layers: { ...vis.layers, [l.id]: true } }))}>
                {l.name} <small className="muted">· {n} çizim</small>
                {activeId === l.id && <small className="active-tag">çizim buraya</small>}
              </button>
              <button className="icon-btn edit-only" onClick={() => setMenu(menu === l.id ? null : l.id)} aria-label="Katman menüsü">
                ⋯
              </button>
              {menu === l.id && (
                <div className="row-menu">
                  <button
                    onClick={async () => {
                      setMenu(null)
                      const v = prompt('Katman adı?', l.name)?.trim()
                      if (v) await patch<MarkLayer>('mlayers', l.id, { name: v })
                    }}
                  >
                    Adını değiştir
                  </button>
                  <div className="menu-colors">
                    {MARK_COLORS.map((c) => (
                      <button key={c} className="swatch small" style={{ background: c }} aria-label={`Katman rengi ${c}`} onClick={() => (setMenu(null), void patch<MarkLayer>('mlayers', l.id, { color: c }))} />
                    ))}
                  </div>
                  <button
                    className="danger-text"
                    onClick={async () => {
                      setMenu(null)
                      if (confirm(`“${l.name}” katmanı ve içindeki ${n} çizim silinsin mi?`)) await deleteMarkLayer(l.id)
                    }}
                  >
                    Sil
                  </button>
                </div>
              )}
            </div>
          )
        })}
        <div className={`inline-add${readOnly ? ' hidden' : ''}`}>
          <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Yeni katman (örn. Elektrik notları)" aria-label="Yeni katman adı" data-testid="layer-new" />
          <button
            className="btn primary"
            onClick={async () => {
              const l = await addMarkLayer(sheetId, name, MARK_COLORS[layers.length % MARK_COLORS.length])
              setActive(l.id)
              setName('')
            }}
            data-testid="layer-add"
          >
            Ekle
          </button>
        </div>

        <h4 className="section-label">PAFTA KATMANLARI (CAD)</h4>
        {pdfLayers.length === 0 ? (
          <p className="muted small-text">
            Bu PDF’te katman bilgisi yok. AutoCAD’de çıktı alırken “PDF katman bilgisini dahil et” (Include layer information) seçeneğini açarsan katmanlar burada görünür.
          </p>
        ) : (
          <>
            <div className="inline-add no-margin">
              <button className="chip" onClick={() => allPdf(true)}>
                Hepsini aç
              </button>
              <button className="chip" onClick={() => allPdf(false)}>
                Hepsini kapat
              </button>
            </div>
            <div className="pdf-layers">
              {pdfLayers.map((l) => {
                const on = pdfOn(l)
                return (
                  <div key={l.id} className="lrow">
                    <button className={`eye${on ? ' on' : ''}`} onClick={() => setVis({ ...vis, pdf: { ...vis.pdf, [l.id]: !on } })} aria-label={on ? 'Gizle' : 'Göster'} data-testid={`pdf-eye-${l.name}`}>
                      <Eye on={on} />
                    </button>
                    <span className="grow">{l.name}</span>
                  </div>
                )
              })}
            </div>
          </>
        )}
      </div>
    </div>
  )
}
