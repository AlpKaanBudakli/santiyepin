import { useEffect, useRef } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { alive, awaitingApproval, db, isOverdue, type Pin } from './db'
import { trCompare, todayStr } from './util'

export type StatusFilter = 'acik' | 'kirmizi' | 'sari' | 'yesil' | 'gecikmis' | 'onay' | 'hepsi'
export interface PinFilter {
  status: StatusFilter
  /** taşeron id, 'yok' = atanmamış, null = hepsi */
  sub: string | null
}

export const STATUS_FILTERS: { v: StatusFilter; label: string; dot?: string }[] = [
  { v: 'hepsi', label: 'Hepsi' },
  { v: 'acik', label: 'Bitmeyen' },
  { v: 'kirmizi', label: 'Açık', dot: 'st-kirmizi' },
  { v: 'sari', label: 'Devam', dot: 'st-sari' },
  { v: 'yesil', label: 'Bitti', dot: 'st-yesil' },
  { v: 'gecikmis', label: 'Gecikmiş' },
  { v: 'onay', label: 'Onay bekleyen' },
]

export function applyFilter(pins: Pin[], f: PinFilter): Pin[] {
  const today = todayStr()
  return pins.filter((p) => {
    if (f.sub === 'yok' ? !!p.subcontractor_id : f.sub && p.subcontractor_id !== f.sub) return false
    switch (f.status) {
      case 'acik':
        return p.status !== 'yesil'
      case 'gecikmis':
        return isOverdue(p, today)
      case 'onay':
        return awaitingApproval(p)
      case 'hepsi':
        return true
      default:
        return p.status === f.status
    }
  })
}

export const filterLabel = (f: PinFilter, subName?: string) =>
  [STATUS_FILTERS.find((x) => x.v === f.status)?.label, f.sub === 'yok' ? 'Taşeronsuz' : subName].filter(Boolean).join(' · ')

export function FilterBar({ value, onChange, pins }: { value: PinFilter; onChange: (f: PinFilter) => void; pins: Pin[] }) {
  const subs = useLiveQuery(() => db.subs.filter(alive).toArray(), []) ?? []
  const used = new Set(pins.map((p) => p.subcontractor_id))
  const list = subs.filter((s) => used.has(s.id) || s.id === value.sub).sort((a, b) => trCompare(a.name, b.name))
  const count = (v: StatusFilter) => applyFilter(pins, { ...value, status: v }).length
  const showSubs = list.length > 0 || used.has(null)
  const row = useRef<HTMLDivElement>(null)
  // Seçili çip kaydırma alanının dışında kalmasın: neyin gösterildiği hep görünsün
  useEffect(() => {
    const id = requestAnimationFrame(() => {
      const el = row.current
      const on = el?.querySelector<HTMLElement>('.chip.on:not(select)')
      if (!el || !on) return
      const r = el.getBoundingClientRect()
      const c = on.getBoundingClientRect()
      if (c.left < r.left || c.right > r.right) el.scrollLeft += c.left - r.left - (r.width - c.width) / 2
    })
    return () => cancelAnimationFrame(id)
  }, [value.status, pins.length])
  return (
    <div className="filterbar">
      <div className="filters flush" ref={row}>
        {showSubs && (
          <select
            className={`chip chip-select${value.sub ? ' on' : ''}`}
            value={value.sub ?? ''}
            onChange={(e) => onChange({ ...value, sub: e.target.value || null })}
            aria-label="Taşerona göre süz"
            data-testid="sub-filter"
          >
            <option value="">Tüm taşeronlar</option>
            {list.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
            <option value="yok">Taşeron atanmamış</option>
          </select>
        )}
        {STATUS_FILTERS.map((x) => {
          const n = count(x.v)
          if ((x.v === 'gecikmis' || x.v === 'onay') && n === 0 && value.status !== x.v) return null
          return (
            <button key={x.v} className={`chip${value.status === x.v ? ' on' : ''}${x.v === 'gecikmis' ? ' warn' : x.v === 'onay' ? ' info' : ''}`} onClick={() => onChange({ ...value, status: x.v })}>
              {x.dot && <span className={`dot ${x.dot}`} />} {x.label} <small>{n}</small>
            </button>
          )
        })}
      </div>
    </div>
  )
}
