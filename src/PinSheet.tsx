import { useEffect, useRef, useState } from 'react'
import { fetchPhoto } from './sync'
import { useLiveQuery } from 'dexie-react-hooks'
import { addPinPhoto, addSub, alive, db, deletePin, patch, removePinPhoto, type Pin, type PinStatus } from './db'
import { shrinkImage, trCompare, useObjectUrl } from './util'

const STATUS: { v: PinStatus; label: string }[] = [
  { v: 'kirmizi', label: 'Açık' },
  { v: 'sari', label: 'Devam' },
  { v: 'yesil', label: 'Bitti' },
]

function Photo({ id, owner, onRemove }: { id: string; owner: string; onRemove: () => void }) {
  const row = useLiveQuery(() => db.files.get(id).then((r) => r ?? null), [id])
  useEffect(() => {
    if (row === null) void fetchPhoto(id, owner)
  }, [row, id, owner])
  const url = useObjectUrl(row?.blob)
  const [big, setBig] = useState(false)
  if (!url) return <div className="thumb" />
  return (
    <>
      <div className="thumb" onClick={() => setBig(true)}>
        <img src={url} alt="Fotoğraf" />
      </div>
      {big && (
        <div className="lightbox" onClick={() => setBig(false)}>
          <img src={url} alt="Fotoğraf" />
          <button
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
          </button>
        </div>
      )}
    </>
  )
}

export function PinSheet({ pin, onClose }: { pin: Pin; onClose: () => void }) {
  const subs = useLiveQuery(() => db.subs.filter(alive).toArray(), []) ?? []
  const fileRef = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')

  const addPhotos = async (files: FileList | null) => {
    if (!files?.length) return
    setBusy(true)
    setErr('')
    try {
      let cur = pin
      for (const f of Array.from(files)) {
        const blob = await shrinkImage(f)
        await addPinPhoto(cur, blob)
        cur = (await db.pins.get(pin.id)) ?? cur
      }
    } catch {
      setErr('Fotoğraf eklenemedi.')
    } finally {
      setBusy(false)
      if (fileRef.current) fileRef.current.value = ''
    }
  }

  return (
    <div className="sheet-back" onClick={onClose}>
      <div className="bottom-sheet" onClick={(e) => e.stopPropagation()} data-testid="pin-sheet">
        <div className="sheet-head">
          <span className={`pin-badge st-${pin.status}`}>{pin.pin_no}</span>
          <strong>Eksik #{pin.pin_no}</strong>
          <button className="icon-btn" onClick={onClose} aria-label="Kapat">
            ✕
          </button>
        </div>

        <div className="seg">
          {STATUS.map((s) => (
            <button
              key={s.v}
              className={`seg-btn st-${s.v}${pin.status === s.v ? ' on' : ''}`}
              onClick={() => patch<Pin>('pins', pin.id, { status: s.v })}
            >
              {s.label}
            </button>
          ))}
        </div>

        <label className="field">
          Başlık
          <input
            defaultValue={pin.title ?? ''}
            placeholder="Örn. Duvar çatlağı"
            onBlur={(e) => e.target.value !== (pin.title ?? '') && patch<Pin>('pins', pin.id, { title: e.target.value })}
          />
        </label>

        <label className="field">
          Taşeron
          <select
            value={pin.subcontractor_id ?? ''}
            onChange={async (e) => {
              if (e.target.value === '__new') {
                const n = prompt('Taşeron adı?')?.trim()
                if (n) {
                  const s = await addSub(n)
                  await patch<Pin>('pins', pin.id, { subcontractor_id: s.id })
                }
              } else await patch<Pin>('pins', pin.id, { subcontractor_id: e.target.value || null })
            }}
          >
            <option value="">— seçilmedi —</option>
            {[...subs]
              .sort((a, b) => trCompare(a.name, b.name))
              .map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            <option value="__new">+ Yeni taşeron ekle…</option>
          </select>
        </label>

        <label className="field">
          Not
          <textarea
            rows={3}
            defaultValue={pin.note ?? ''}
            placeholder="Açıklama"
            onBlur={(e) => e.target.value !== (pin.note ?? '') && patch<Pin>('pins', pin.id, { note: e.target.value })}
          />
        </label>

        <div className="field">
          Fotoğraflar
          <div className="thumbs">
            {pin.photo_ids.map((id) => (
              <Photo key={id} id={id} owner={pin.owner_id} onRemove={() => removePinPhoto(pin, id)} />
            ))}
            <button className="thumb add" disabled={busy} onClick={() => fileRef.current?.click()}>
              {busy ? '…' : '＋'}
            </button>
          </div>
          <input
            ref={fileRef}
            type="file"
            accept="image/*"
            multiple
            hidden
            onChange={(e) => void addPhotos(e.target.files)}
          />
          {err && <div className="err-text">{err}</div>}
        </div>

        <button
          className="btn danger"
          onClick={async () => {
            if (confirm(`Eksik #${pin.pin_no} silinsin mi?`)) {
              await deletePin(pin.id)
              onClose()
            }
          }}
        >
          Pimi sil
        </button>
      </div>
    </div>
  )
}
