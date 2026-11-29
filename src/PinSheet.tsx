import { useEffect, useRef, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { fetchPhoto, getSyncState } from './sync'
import { addPinPhoto, addSub, alive, db, deletePin, isOverdue, patch, removePinPhoto, setPinStatus, type Pin, type PinStatus } from './db'
import { shrinkImage, todayStr, trCompare, useObjectUrl } from './util'

const STATUS: { v: PinStatus; label: string }[] = [
  { v: 'kirmizi', label: 'Açık' },
  { v: 'sari', label: 'Devam' },
  { v: 'yesil', label: 'Bitti' },
]

export const fmtDate = (iso: string | null | undefined) => {
  if (!iso) return ''
  const [y, m, d] = iso.slice(0, 10).split('-')
  return `${d}.${m}.${y}`
}
const plusDays = (n: number) => {
  const d = new Date()
  d.setDate(d.getDate() + n)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

function Photo({ id, owner, onRemove, readOnly }: { id: string; owner: string; onRemove: () => void; readOnly?: boolean }) {
  const row = useLiveQuery(() => db.files.get(id).then((r) => r ?? null), [id])
  useEffect(() => {
    if (row === null) void fetchPhoto(id, owner)
  }, [row, id, owner])
  const url = useObjectUrl(row?.blob)
  const [big, setBig] = useState(false)
  if (!url) return <div className="thumb loading" aria-label="Fotoğraf yükleniyor" />
  return (
    <>
      <button className="thumb" onClick={() => setBig(true)} aria-label="Fotoğrafı büyüt">
        <img src={url} alt="" />
      </button>
      {big && (
        <div className="lightbox" onClick={() => setBig(false)}>
          <img src={url} alt="Eksik fotoğrafı" />
          {!readOnly && <button
            className="btn danger"
            onClick={(e) => {
              e.stopPropagation()
              if (confirm('Fotoğraf silinsin mi?')) {
                setBig(false)
                onRemove()
              }
            }}
          >
            Fotoğrafı sil
          </button>}
        </div>
      )}
    </>
  )
}

/** Sık kullanılan başlıklar ve taşeronlar: sahada aynı şeyleri tekrar tekrar yazmamak için. */
/** Taşeron listesi pimin sahibine göre: paylaşılan projede o hesabın taşeronları görünür. */
const sameOwner = (a: string, b: string) => (a === 'local' ? 'me' : a) === (b === 'local' ? 'me' : b) || (a === 'local' && b === getSyncState().session?.user.id) || (b === 'local' && a === getSyncState().session?.user.id)

function useSuggestions(owner: string) {
  return useLiveQuery(async () => {
    const pins = await db.pins.filter(alive).toArray()
    const subs = (await db.subs.filter(alive).toArray()).filter((x) => sameOwner(x.owner_id, owner))
    const titleCount = new Map<string, number>()
    const subCount = new Map<string, number>()
    for (const p of pins) {
      const t = p.title?.trim()
      if (t) titleCount.set(t, (titleCount.get(t) ?? 0) + 1)
      if (p.subcontractor_id) subCount.set(p.subcontractor_id, (subCount.get(p.subcontractor_id) ?? 0) + 1)
    }
    const titles = [...titleCount.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8).map((x) => x[0])
    const subsSorted = [...subs].sort((a, b) => (subCount.get(b.id) ?? 0) - (subCount.get(a.id) ?? 0) || trCompare(a.name, b.name))
    return { titles, subs: subsSorted }
  }, [owner])
}

export function PinSheet({ pin, place, onClose, readOnly = false }: { pin: Pin; place: string; onClose: () => void; readOnly?: boolean }) {
  const sug = useSuggestions(pin.owner_id)
  const camRef = useRef<HTMLInputElement>(null)
  const galRef = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const [title, setTitle] = useState(pin.title ?? '')
  const [allSubs, setAllSubs] = useState(false)

  const saveTitle = (t: string) => {
    if (t.trim() !== (pin.title ?? '')) void patch<Pin>('pins', pin.id, { title: t.trim() || null })
  }

  const addPhotos = async (files: FileList | null) => {
    if (!files?.length) return
    setBusy(true)
    setErr('')
    try {
      for (const f of Array.from(files)) {
        const blob = await shrinkImage(f)
        const cur = (await db.pins.get(pin.id)) ?? pin
        await addPinPhoto(cur, blob)
      }
    } catch {
      setErr('Fotoğraf eklenemedi. Cihazda yer kalmamış olabilir.')
    } finally {
      setBusy(false)
      if (camRef.current) camRef.current.value = ''
      if (galRef.current) galRef.current.value = ''
    }
  }

  const subs = sug?.subs ?? []
  const shownSubs = allSubs ? subs : subs.slice(0, 6)
  const overdue = isOverdue(pin)
  const titleChips = (sug?.titles ?? []).filter((t) => t !== title.trim()).slice(0, 6)

  return (
    <div className="sheet-back" onClick={onClose}>
      <div className="bottom-sheet pin-sheet" onClick={(e) => e.stopPropagation()} data-testid="pin-sheet">
        <div className="sheet-head">
          <span className={`pin-badge st-${pin.status}`}>{pin.pin_no}</span>
          <div className="grow">
            <strong>Eksik #{pin.pin_no}</strong>
            <br />
            <small className="muted">{place}</small>
          </div>
          <button className="icon-btn" onClick={onClose} aria-label="Kapat">
            ✕
          </button>
        </div>

        {readOnly && <p className="ro-note">Sadece görüntüleme yetkin var.</p>}
        <fieldset className="plain-fieldset" disabled={readOnly}>
        <div className="seg" role="radiogroup" aria-label="Durum">
          {STATUS.map((s) => (
            <button
              key={s.v}
              role="radio"
              aria-checked={pin.status === s.v}
              className={`seg-btn st-${s.v}${pin.status === s.v ? ' on' : ''}`}
              onClick={() => void setPinStatus(pin, s.v)}
              data-testid={`status-${s.v}`}
            >
              {s.label}
            </button>
          ))}
        </div>

        </fieldset>
        <div className="field">
          <span>Fotoğraflar</span>
          <div className="thumbs">
            {pin.photo_ids.map((id) => (
              <Photo key={id} id={id} owner={pin.owner_id} readOnly={readOnly} onRemove={() => void removePinPhoto(pin, id)} />
            ))}
            {!readOnly && <button className="thumb add" disabled={busy} onClick={() => camRef.current?.click()} aria-label="Kamerayla çek">
              {busy ? '…' : <CameraIcon />}
              <small>Kamera</small>
            </button>}
            {!readOnly && <button className="thumb add" disabled={busy} onClick={() => galRef.current?.click()} aria-label="Galeriden seç">
              <GalleryIcon />
              <small>Galeri</small>
            </button>}
            {readOnly && pin.photo_ids.length === 0 && <small className="muted">Fotoğraf yok</small>}
          </div>
          <input ref={camRef} type="file" accept="image/*" capture="environment" hidden onChange={(e) => void addPhotos(e.target.files)} />
          <input ref={galRef} type="file" accept="image/*" multiple hidden onChange={(e) => void addPhotos(e.target.files)} data-testid="photo-input" />
          {err && <div className="err-text">{err}</div>}
        </div>
        <fieldset className="plain-fieldset" disabled={readOnly}>

        <label className="field">
          <span>Ne eksik?</span>
          <input
            value={title}
            placeholder="Örn. Duvar çatlağı"
            onChange={(e) => setTitle(e.target.value)}
            onBlur={() => saveTitle(title)}
            onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
            data-testid="pin-title"
          />
        </label>
        {titleChips.length > 0 && (
          <div className="chip-row">
            {titleChips.map((t) => (
              <button
                key={t}
                className="chip"
                onClick={() => {
                  setTitle(t)
                  saveTitle(t)
                }}
              >
                {t}
              </button>
            ))}
          </div>
        )}

        <div className="field">
          <span>Taşeron</span>
          <div className="chip-row">
            {shownSubs.map((s) => (
              <button
                key={s.id}
                className={`chip${pin.subcontractor_id === s.id ? ' on' : ''}`}
                onClick={() => void patch<Pin>('pins', pin.id, { subcontractor_id: pin.subcontractor_id === s.id ? null : s.id })}
              >
                {s.name}
              </button>
            ))}
            {subs.length > 6 && !allSubs && (
              <button className="chip" onClick={() => setAllSubs(true)}>
                +{subs.length - 6} daha
              </button>
            )}
            <button
              className="chip dashed"
              onClick={async () => {
                const n = prompt('Taşeron adı? (örn. Yılmaz Alçı)')?.trim()
                if (!n) return
                const s = await addSub(n)
                await patch<Pin>('pins', pin.id, { subcontractor_id: s.id })
              }}
            >
              + Yeni taşeron
            </button>
          </div>
        </div>

        <div className="field">
          <span>
            Termin {overdue && <b className="overdue-tag">Gecikmiş</b>}
          </span>
          <div className="chip-row">
            <input
              type="date"
              className="date-input"
              value={pin.due_date ?? ''}
              onChange={(e) => void patch<Pin>('pins', pin.id, { due_date: e.target.value || null })}
              aria-label="Termin tarihi"
              data-testid="pin-due"
            />
            <button className="chip" onClick={() => void patch<Pin>('pins', pin.id, { due_date: plusDays(3) })}>
              3 gün
            </button>
            <button className="chip" onClick={() => void patch<Pin>('pins', pin.id, { due_date: plusDays(7) })}>
              1 hafta
            </button>
            {pin.due_date && (
              <button className="chip" onClick={() => void patch<Pin>('pins', pin.id, { due_date: null })}>
                Kaldır
              </button>
            )}
          </div>
        </div>

        <label className="field">
          <span>Not</span>
          <textarea
            rows={2}
            defaultValue={pin.note ?? ''}
            placeholder="Ayrıntı, ölçü, malzeme…"
            onBlur={(e) => e.target.value !== (pin.note ?? '') && void patch<Pin>('pins', pin.id, { note: e.target.value })}
          />
        </label>

        <p className="muted small-text">
          Açıldı: {fmtDate(pin.created_at)}
          {pin.closed_at ? ` · Kapandı: ${fmtDate(pin.closed_at)}` : ''}
          {pin.due_date && !pin.closed_at ? ` · Termin: ${fmtDate(pin.due_date)}${pin.due_date < todayStr() ? ' (geçti)' : ''}` : ''}
        </p>

        </fieldset>
        {!readOnly && <button
          className="btn danger"
          onClick={async () => {
            if (confirm(`Eksik #${pin.pin_no} silinsin mi?`)) {
              await deletePin(pin.id)
              onClose()
            }
          }}
        >
          Pimi sil
        </button>}
      </div>
    </div>
  )
}

function CameraIcon() {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
      <path d="M4 8h3l2-3h6l2 3h3v11H4z" />
      <circle cx="12" cy="13" r="3.5" />
    </svg>
  )
}
function GalleryIcon() {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
      <rect x="3" y="4" width="18" height="16" rx="2" />
      <path d="M3 16l5-5 4 4 3-3 6 6" />
    </svg>
  )
}
