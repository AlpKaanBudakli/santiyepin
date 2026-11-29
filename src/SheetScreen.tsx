import { useRef, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { addPin, alive, db } from './db'
import { Viewer, type ViewerHandle } from './Viewer'
import { PinSheet } from './PinSheet'
import { FilterBar, applyFilter, type PinFilter } from './filters'
import { loadPref, savePref } from './data'
import { SyncBadge } from './Account'

export function SheetScreen({ sheetId, pinId }: { sheetId: string; pinId?: string | null }) {
  const sheet = useLiveQuery(() => db.sheets.get(sheetId), [sheetId])
  const unit = useLiveQuery(async () => (sheet ? db.units.get(sheet.unit_id) : undefined), [sheet?.unit_id])
  const pins = useLiveQuery(() => db.pins.where('sheet_id').equals(sheetId).filter(alive).toArray(), [sheetId]) ?? []
  const [addMode, setAddMode] = useState(false)
  const [selId, setSelId] = useState<string | null>(pinId ?? null)
  const [list, setList] = useState(false)
  const [filter, setFilterState] = useState<PinFilter>(() => loadPref<PinFilter>('planFilter', { status: 'hepsi', sub: null }))
  const setFilter = (f: PinFilter) => {
    setFilterState(f)
    savePref('planFilter', f)
  }
  const viewer = useRef<ViewerHandle>(null)

  if (sheet === undefined) return <div className="center-msg">Yükleniyor…</div>
  if (!sheet || sheet.deleted_at) return <div className="center-msg">Pafta bulunamadı.</div>

  const shown = applyFilter(pins, filter)
  // Seçili pim süzgeçte gizli olsa da görünür kalsın
  const sel = pins.find((p) => p.id === selId) ?? null
  const visible = sel && !shown.includes(sel) ? [...shown, sel] : shown
  const back = unit ? `#/u/${unit.id}` : '#/'
  const sorted = [...shown].sort((a, b) => a.pin_no - b.pin_no)

  return (
    <div className="sheet-screen">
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
        <SyncBadge />
      </header>

      <div className="sheet-filters">
        <FilterBar value={filter} onChange={setFilter} pins={pins} />
      </div>

      <div className="viewer-host">
        <Viewer
          ref={viewer}
          sheet={sheet}
          initialFocus={pinId ? (pins.find((p) => p.id === pinId) ?? null) : null}
          pins={visible}
          addMode={addMode}
          selectedId={selId}
          onAddPin={async (x, y) => {
            const p = await addPin(sheet.id, x, y)
            setAddMode(false)
            setSelId(p.id)
          }}
          onPinTap={(id) => setSelId(id)}
        />
        {addMode && <div className="hint">Eksiğin yerine dokun</div>}
      </div>

      <footer className="bottombar">
        <button className="btn" onClick={() => setList(true)} data-testid="pin-list-btn">
          Liste ({shown.length})
        </button>
        <button className={`btn grow ${addMode ? 'warn' : 'primary'}`} onClick={() => setAddMode((v) => !v)} data-testid="add-pin">
          {addMode ? 'Vazgeç' : '＋ Eksik ekle'}
        </button>
      </footer>
      {!addMode && pins.length === 0 && <div className="first-hint">İpucu: plana parmağını basılı tutarak da eksik ekleyebilirsin.</div>}

      {sel && <PinSheet key={sel.id} pin={sel} place={`${unit?.name ?? ''} · ${sheet.code}`} onClose={() => setSelId(null)} />}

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
