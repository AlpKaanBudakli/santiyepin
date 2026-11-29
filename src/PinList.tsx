import { useState } from 'react'
import type { Pin, PinStatus } from './db'
import { useAll, type AllData } from './data'
import { SyncBadge } from './Account'

export function PinRows({ pins, data, empty }: { pins: Pin[]; data: AllData; empty: string }) {
  if (!pins.length) return <p className="muted">{empty}</p>
  const sorted = [...pins].sort((a, b) => (a.status === b.status ? a.pin_no - b.pin_no : a.status.localeCompare(b.status)))
  return (
    <ul className="rows">
      {sorted.slice(0, 300).map((p) => {
        const uid = data.pinUnit(p)
        const u = uid ? data.byId.get(uid) : undefined
        const sheet = data.sheetsById.get(p.sheet_id)
        return (
          <li key={p.id}>
            <a className="row clickable" href={`#/s/${p.sheet_id}/${p.id}`}>
              <span className={`pin-badge st-${p.status}`}>{p.pin_no}</span>
              <span className="grow">
                {p.title || <em className="muted">başlıksız</em>}
                <br />
                <small className="muted">
                  {u ? `${data.path(u.id) ? data.path(u.id) + ' › ' : ''}${u.name}` : ''}
                  {sheet ? ` · ${sheet.code}` : ''}
                </small>
              </span>
              {p.photo_ids.length > 0 && <span aria-label="Fotoğraflı">📷</span>}
            </a>
          </li>
        )
      })}
      {sorted.length > 300 && <li className="muted">İlk 300 eksik gösteriliyor.</li>}
    </ul>
  )
}

const FILTERS: { v: PinStatus | 'hepsi'; label: string }[] = [
  { v: 'kirmizi', label: 'Açık' },
  { v: 'sari', label: 'Devam' },
  { v: 'yesil', label: 'Bitti' },
  { v: 'hepsi', label: 'Hepsi' },
]

/** Projedeki bütün eksikler, duruma göre süzülmüş. */
export function PinListScreen({ projectId, filter }: { projectId: string; filter: string }) {
  const data = useAll()
  const [f, setF] = useState(filter)
  if (!data) return <div className="center-msg">Yükleniyor…</div>
  const project = data.byId.get(projectId)
  const ids = data.descendants(projectId)
  const pins = data.pins.filter((p) => {
    const u = data.pinUnit(p)
    return u && ids.has(u) && (f === 'hepsi' || p.status === f)
  })
  return (
    <div className="page">
      <header className="topbar">
        <a className="icon-btn" href="#/" aria-label="Geri">
          ←
        </a>
        <div className="top-title">
          <small>{project?.name}</small>
          <strong>Eksikler</strong>
        </div>
        <SyncBadge />
      </header>
      <main>
        <div className="filters flush">
          {FILTERS.map((x) => (
            <button key={x.v} className={`chip${f === x.v ? ' on' : ''}`} onClick={() => setF(x.v)}>
              {x.label}
            </button>
          ))}
        </div>
        <section className="card">
          <PinRows pins={pins} data={data} empty="Bu filtrede eksik yok." />
        </section>
      </main>
    </div>
  )
}
