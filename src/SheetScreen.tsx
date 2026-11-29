import { useRef, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { addPin, alive, db } from './db'
import { Viewer, type ViewerHandle } from './Viewer'
import { PinSheet } from './PinSheet'

export function SheetScreen({ sheetId, pinId }: { sheetId: string; pinId?: string | null }) {
  const sheet = useLiveQuery(() => db.sheets.get(sheetId), [sheetId])
  const unit = useLiveQuery(async () => (sheet ? db.units.get(sheet.unit_id) : undefined), [sheet?.unit_id])
  const pins = useLiveQuery(() => db.pins.where('sheet_id').equals(sheetId).filter(alive).toArray(), [sheetId]) ?? []
  const [addMode, setAddMode] = useState(false)
  const [selId, setSelId] = useState<string | null>(pinId ?? null)
  const [list, setList] = useState(false)
  const [filter, setFilter] = useState<'hepsi' | 'kirmizi' | 'sari' | 'yesil'>('hepsi')
  const viewer = useRef<ViewerHandle>(null)

  if (sheet === undefined) return <div className="center-msg">Yükleniyor…</div>
  if (!sheet || sheet.deleted_at) return <div className="center-msg">Pafta bulunamadı.</div>

  const shown = filter === 'hepsi' ? pins : pins.filter((p) => p.status === filter)
  const sel = pins.find((p) => p.id === selId) ?? null
  const back = unit ? `#/u/${unit.id}` : '#/'
  const sorted = [...pins].sort((a, b) => a.pin_no - b.pin_no)

  return (
    <div className="sheet-screen">
      <header className="topbar">
        <a className="icon-btn" href={back} aria-label="Geri">
          ←
        </a>
        <div className="top-title">
          <strong>{sheet.code}</strong>
          <small>
            {unit?.name} · rev {sheet.revision}
            {!sheet.is_current ? ' (eski)' : ''}
          </small>
        </div>
        <button className="btn small" onClick={() => setList(true)}>
          Liste ({pins.length})
        </button>
      </header>

      <div className="filters">
        {(['hepsi', 'kirmizi', 'sari', 'yesil'] as const).map((f) => (
          <button key={f} className={`chip st-${f}${filter === f ? ' on' : ''}`} onClick={() => setFilter(f)}>
            {f === 'hepsi' ? 'Hepsi' : f === 'kirmizi' ? 'Açık' : f === 'sari' ? 'Devam' : 'Bitti'}
          </button>
        ))}
      </div>

      <div className="viewer-host">
        <Viewer
          ref={viewer}
          sheet={sheet}
          initialFocus={pinId ? (pins.find((p) => p.id === pinId) ?? null) : null}
          pins={shown}
          addMode={addMode}
          selectedId={selId}
          onAddPin={async (x, y) => {
            const p = await addPin(sheet.id, x, y)
            setAddMode(false)
            setSelId(p.id)
          }}
          onPinTap={(id) => setSelId(id)}
        />
        {addMode && <div className="hint">Pimi koymak istediğin yere dokun</div>}
      </div>

      <footer className="bottombar">
        <button className={`btn ${addMode ? 'warn' : 'primary'}`} onClick={() => setAddMode((v) => !v)} data-testid="add-pin">
          {addMode ? 'Vazgeç' : '＋ Pim ekle'}
        </button>
      </footer>

      {sel && <PinSheet pin={sel} onClose={() => setSelId(null)} />}

      {list && (
        <div className="sheet-back" onClick={() => setList(false)}>
          <div className="bottom-sheet" onClick={(e) => e.stopPropagation()}>
            <div className="sheet-head">
              <strong>Bu paftadaki eksikler</strong>
              <button className="icon-btn" onClick={() => setList(false)}>
                ✕
              </button>
            </div>
            {sorted.length === 0 && <p className="muted">Henüz pim yok.</p>}
            <ul className="rows">
              {sorted.map((p) => (
                <li
                  key={p.id}
                  className="row clickable"
                  onClick={() => {
                    setList(false)
                    setSelId(p.id)
                    viewer.current?.focus(p.x, p.y)
                  }}
                >
                  <span className={`pin-badge st-${p.status}`}>{p.pin_no}</span>
                  <span className="grow">{p.title || <em className="muted">başlıksız</em>}</span>
                  {p.photo_ids.length > 0 && <span>📷</span>}
                </li>
              ))}
            </ul>
          </div>
        </div>
      )}
    </div>
  )
}
