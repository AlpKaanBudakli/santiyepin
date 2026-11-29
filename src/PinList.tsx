import { useState } from 'react'
import { awaitingApproval, isOverdue, type Pin } from './db'
import { loadPref, savePref, useAll, type AllData } from './data'
import { SyncBadge } from './Account'
import { FilterBar, applyFilter, filterLabel, type PinFilter, type StatusFilter } from './filters'
import { fmtDate } from './PinSheet'
import { ReportButton } from './Report'

const ORDER: Record<string, number> = { kirmizi: 0, sari: 1, yesil: 2 }

export function PinRows({ pins, data, empty }: { pins: Pin[]; data: AllData; empty: string }) {
  if (!pins.length) return <p className="muted">{empty}</p>
  const sorted = [...pins].sort(
    (a, b) =>
      Number(isOverdue(b)) - Number(isOverdue(a)) ||
      ORDER[a.status] - ORDER[b.status] ||
      (a.due_date ?? '9999').localeCompare(b.due_date ?? '9999') ||
      b.created_at.localeCompare(a.created_at),
  )
  return (
    <ul className="rows">
      {sorted.slice(0, 300).map((p) => {
        const uid = data.pinUnit(p)
        const u = uid ? data.byId.get(uid) : undefined
        const sheet = data.sheetsById.get(p.sheet_id)
        const sub = p.subcontractor_id ? data.subs.get(p.subcontractor_id) : undefined
        const late = isOverdue(p)
        return (
          <li key={p.id}>
            <a className="row clickable" href={`#/s/${p.sheet_id}/${p.id}`}>
              <span className={`pin-badge st-${p.status}`}>{p.pin_no}</span>
              <span className="grow">
                <span className="row-title">{p.title || <em className="muted">başlıksız</em>}</span>
                <small className="muted row-sub">
                  {u ? u.name : ''}
                  {sheet ? ` · ${sheet.code}` : ''}
                  {sub ? ` · ${sub.name}` : ''}
                </small>
                {awaitingApproval(p) && <small className="due info">Taşeron bitirdi · onay bekliyor</small>}
                {(p.due_date || late) && p.status !== 'yesil' && (
                  <small className={late ? 'due late' : 'due'}>
                    {late ? 'Gecikmiş · ' : 'Termin '}
                    {fmtDate(p.due_date)}
                  </small>
                )}
              </span>
              {p.photo_ids.length > 0 && <CamMini />}
            </a>
          </li>
        )
      })}
      {sorted.length > 300 && <li className="muted">İlk 300 eksik gösteriliyor; süzgeçle daralt.</li>}
    </ul>
  )
}

function CamMini() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#6b7280" strokeWidth="2" role="img" aria-label="Fotoğraflı">
      <path d="M4 8h3l2-3h6l2 3h3v11H4z" />
      <circle cx="12" cy="13" r="3.5" />
    </svg>
  )
}

/** Bir katmanın (ve altının) eksikleri: süzgeç + rapor. Katman sayfasında ve proje listesinde ortak. */
export function PinPanel({ data, rootId, initial, initialSub, title }: { data: AllData; rootId: string; initial?: StatusFilter; initialSub?: string | null; title: string }) {
  const [f, setFState] = useState<PinFilter>(() =>
    initial ? { status: initial, sub: initialSub ?? null } : loadPref<PinFilter>('listFilter', { status: 'acik', sub: null }),
  )
  const setF = (x: PinFilter) => {
    setFState(x)
    savePref('listFilter', x)
  }
  const ids = data.descendants(rootId)
  const all = data.pins.filter((p) => ids.has(data.pinUnit(p) ?? ''))
  const pins = applyFilter(all, f)
  const subName = f.sub && f.sub !== 'yok' ? data.subs.get(f.sub)?.name : undefined
  return (
    <>
      <FilterBar value={f} onChange={setF} pins={all} />
      <section className="card">
        <div className="card-head">
          <h3>
            {pins.length} eksik <small className="muted">{filterLabel(f, subName)}</small>
          </h3>
          <ReportButton data={data} rootId={rootId} filter={f} title={title} disabled={!pins.length} />
        </div>
        <PinRows pins={pins} data={data} empty="Bu süzgeçte eksik yok." />
      </section>
    </>
  )
}

/** Projedeki bütün eksikler. */
export function PinListScreen({ projectId, filter, sub }: { projectId: string; filter: string; sub?: string | null }) {
  const data = useAll()
  if (!data) return <div className="center-msg">Yükleniyor…</div>
  const project = data.byId.get(projectId)
  if (!project) return <div className="center-msg">Proje bulunamadı. <a href="#/">Ana ekran</a></div>
  return (
    <div className="page">
      <header className="topbar">
        <a className="icon-btn" href="#/" aria-label="Geri">
          ←
        </a>
        <div className="top-title">
          <small className="ellipsis">{project.name}</small>
          <strong>Tüm eksikler</strong>
        </div>
        <SyncBadge />
      </header>
      <main>
        <PinPanel key={filter + (sub ?? '')} data={data} rootId={projectId} initial={filter as StatusFilter} initialSub={sub} title={project.name} />
      </main>
    </div>
  )
}
