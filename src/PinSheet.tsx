import { createPortal } from 'react-dom'
import { useEffect, useRef, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { fetchPhoto, getSyncState } from './sync'
import {
  addClosePhoto,
  addPinPhoto,
  addSub,
  alive,
  approveSubDone,
  awaitingApproval,
  db,
  deletePin,
  isOverdue,
  patch,
  PURGED_AT,
  rejectSubDone,
  removePinPhoto,
  replacePhoto,
  setPinStatus,
  type Pin,
  type PinStatus,
} from './db'
import { PhotoEditor } from './PhotoEditor'
import { Typeahead } from './Suggest'
import { shrinkImage, todayStr, trCompare, useObjectUrl } from './util'
import { askConfirm, askText, undoToast } from './Ask'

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

function Photo({ id, owner, onRemove, readOnly, onCopy }: { id: string; owner: string; onRemove: () => void; readOnly?: boolean; onCopy?: (b: Blob) => Promise<void> }) {
  const row = useLiveQuery(() => db.files.get(id).then((r) => r ?? null), [id])
  useEffect(() => {
    if (row === null) void fetchPhoto(id, owner)
  }, [row, id, owner])
  const url = useObjectUrl(row?.blob)
  const [big, setBig] = useState(false)
  const [edit, setEdit] = useState(false)
  if (!url) return <div className="thumb loading" aria-label="Fotoğraf yükleniyor" />
  if (edit && row)
    return (
      <PhotoEditor
        blob={row.blob}
        onCancel={() => setEdit(false)}
        onSave={async (b, mode) => {
          if (mode === 'replace') await replacePhoto(id, b)
          else await onCopy?.(b)
          setEdit(false)
          setBig(false)
        }}
      />
    )
  return (
    <>
      <button className="thumb" onClick={() => setBig(true)} aria-label="Fotoğrafı büyüt">
        <img src={url} alt="" />
      </button>
      {big && (
        <div className="lightbox" onClick={() => setBig(false)}>
          <img src={url} alt="Eksik fotoğrafı" />
          {!readOnly && (
            <button
              className="btn primary"
              onClick={(e) => {
                e.stopPropagation()
                setEdit(true)
              }}
              data-testid="photo-draw"
            >
              ✎ Üzerine çiz
            </button>
          )}
          {!readOnly && (
            <button
              className="btn danger"
              onClick={async (e) => {
                e.stopPropagation()
                if (await askConfirm({ title: 'Fotoğraf silinsin mi?', message: 'Bu fotoğraf eksikten kaldırılır.', ok: 'Sil', danger: true })) {
                  setBig(false)
                  onRemove()
                }
              }}
            >
              Fotoğrafı sil
            </button>
          )}
        </div>
      )}
    </>
  )
}

/** Sık kullanılan başlıklar ve taşeronlar: sahada aynı şeyleri tekrar tekrar yazmamak için. */
/** Taşeron listesi pimin sahibine göre: paylaşılan projede o hesabın taşeronları görünür. */
const sameOwner = (a: string, b: string) =>
  (a === 'local' ? 'me' : a) === (b === 'local' ? 'me' : b) || (a === 'local' && b === getSyncState().session?.user.id) || (b === 'local' && a === getSyncState().session?.user.id)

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
    const titles = [...titleCount.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 8)
      .map((x) => x[0])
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
  const [closing, setClosing] = useState(false)
  const closeCam = useRef<HTMLInputElement>(null)
  const closeGal = useRef<HTMLInputElement>(null)
  const closeWithPhotos = async (files: FileList | null) => {
    if (!files?.length) return
    setBusy(true)
    try {
      for (const f of Array.from(files)) await addClosePhoto(pin, await shrinkImage(f))
      const cur = (await db.pins.get(pin.id)) ?? pin
      await setPinStatus(cur, 'yesil')
      setClosing(false)
    } catch {
      setErr('Fotoğraf eklenemedi.')
    } finally {
      setBusy(false)
    }
  }
  const addAfter = async (files: FileList | null) => {
    if (!files?.length) return
    setBusy(true)
    try {
      for (const f of Array.from(files)) await addClosePhoto(pin, await shrinkImage(f))
    } finally {
      setBusy(false)
    }
  }
  const closeIds = pin.close_photo_ids ?? []
  const noteRef = useRef<HTMLTextAreaElement>(null)
  // Kart kapanırken textarea artık yoktur; son yazılan burada tutulur
  const noteVal = useRef<string | null>(null)

  /** Kartı kapat: yazılanları kaydet. Yeni açılmış ve hiçbir şey girilmemiş eksik (yanlışlıkla dokunma) iz bırakmadan silinir. */
  const finish = async () => {
    if (!readOnly) {
      const note = noteRef.current?.value ?? pin.note ?? ''
      const p: Partial<Pin> = {}
      if (title.trim() !== (pin.title ?? '')) p.title = title.trim() || null
      if (note !== (pin.note ?? '')) p.note = note
      if (Object.keys(p).length) await patch<Pin>('pins', pin.id, p)
      const cur = (await db.pins.get(pin.id)) ?? pin
      const blank = !title.trim() && !note.trim() && !cur.photo_ids?.length && !cur.close_photo_ids?.length && !cur.subcontractor_id && !cur.due_date && cur.status === 'kirmizi'
      if (blank && Date.now() - Date.parse(cur.created_at) < 15 * 60_000) await patch<Pin>('pins', pin.id, { deleted_at: PURGED_AT })
    }
    onClose()
  }

  // Geri tuşuyla başka ekrana geçilir ya da uygulama arka plana atılırsa da yazılanlar kaybolmasın
  const latest = useRef({ title, pin, readOnly })
  latest.current = { title, pin, readOnly }
  useEffect(() => {
    const flush = () => {
      const { title: t, pin: pn, readOnly: ro } = latest.current
      if (ro) return
      void db.pins.get(pn.id).then((cur) => {
        if (!cur || cur.deleted_at) return
        const p: Partial<Pin> = {}
        if (t.trim() !== (cur.title ?? '') && (t.trim() || cur.title)) p.title = t.trim() || null
        const n = noteRef.current?.value ?? noteVal.current
        if (n != null && n !== (cur.note ?? '')) p.note = n
        if (Object.keys(p).length) void patch<Pin>('pins', pn.id, p)
      })
    }
    const onHide = () => document.visibilityState === 'hidden' && flush()
    document.addEventListener('visibilitychange', onHide)
    return () => {
      document.removeEventListener('visibilitychange', onHide)
      flush()
    }
  }, [])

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

  return createPortal(
    <div className="sheet-back" onClick={() => void finish()}>
      <div className="bottom-sheet pin-sheet" onClick={(e) => e.stopPropagation()} data-testid="pin-sheet">
        <div className="sheet-head">
          <span className={`pin-badge st-${pin.status}`}>{pin.pin_no}</span>
          <div className="grow">
            <strong>Eksik #{pin.pin_no}</strong>
            <br />
            <small className="muted">{place}</small>
          </div>
          <button className="icon-btn" onClick={() => void finish()} aria-label="Kapat">
            ✕
          </button>
        </div>

        {readOnly && <p className="ro-note">Sadece görüntüleme yetkin var.</p>}
        {awaitingApproval(pin) && (
          <div className="approve-box" data-testid="approve-box">
            <span>
              <b>Taşeron “Yaptım” dedi</b> <small className="muted">{fmtDate(pin.sub_done_at)}</small>
            </span>
            {pin.sub_note && <p className="small-text">“{pin.sub_note}”</p>}
            {closeIds.length > 0 && <p className="small-text">{closeIds.length} kapanış fotoğrafı gönderdi (aşağıda “Sonra”).</p>}
            {!readOnly && (
              <div className="inline-add no-margin">
                <button className="btn small primary grow" onClick={() => void approveSubDone(pin)} data-testid="approve">
                  Onayla ve kapat
                </button>
                <button className="btn small" onClick={() => void rejectSubDone(pin)}>
                  Reddet (açık kalsın)
                </button>
              </div>
            )}
          </div>
        )}
        {closing && (
          <div className="close-box" data-testid="close-box">
            <b>Eksik kapatılıyor</b>
            <p className="small-text muted">İstersen işin bittiğini gösteren bir “sonra” fotoğrafı ekle.</p>
            <div className="inline-add no-margin wrap">
              <button className="btn small primary" disabled={busy} onClick={() => closeCam.current?.click()}>
                📷 Fotoğrafla kapat
              </button>
              <button className="btn small" disabled={busy} onClick={() => closeGal.current?.click()} data-testid="close-gallery">
                Galeriden
              </button>
              <button
                className="btn small"
                onClick={async () => {
                  await setPinStatus(pin, 'yesil')
                  setClosing(false)
                }}
                data-testid="close-nophoto"
              >
                Fotoğrafsız kapat
              </button>
              <button className="btn small" onClick={() => setClosing(false)}>
                Vazgeç
              </button>
            </div>
            <input ref={closeCam} type="file" accept="image/*" capture="environment" hidden onChange={(e) => void closeWithPhotos(e.target.files)} />
            <input ref={closeGal} type="file" accept="image/*" multiple hidden onChange={(e) => void closeWithPhotos(e.target.files)} data-testid="close-photo-input" />
          </div>
        )}
        <fieldset className="plain-fieldset" disabled={readOnly}>
          <div className="seg" role="radiogroup" aria-label="Durum">
            {STATUS.map((s) => (
              <button
                key={s.v}
                role="radio"
                aria-checked={pin.status === s.v}
                className={`seg-btn st-${s.v}${pin.status === s.v ? ' on' : ''}`}
                onClick={() => (s.v === 'yesil' && pin.status !== 'yesil' ? setClosing(true) : void setPinStatus(pin, s.v))}
                data-testid={`status-${s.v}`}
              >
                {s.label}
              </button>
            ))}
          </div>
        </fieldset>
        <div className="field">
          <span>{closeIds.length || pin.status === 'yesil' ? 'Önce (açılış fotoğrafları)' : 'Fotoğraflar'}</span>
          <div className="thumbs">
            {pin.photo_ids.map((id) => (
              <Photo key={id} id={id} owner={pin.owner_id} readOnly={readOnly} onRemove={() => void removePinPhoto(pin, id)} onCopy={(b) => addPinPhoto(pin, b)} />
            ))}
            {!readOnly && (
              <button className="thumb add" disabled={busy} onClick={() => camRef.current?.click()} aria-label="Kamerayla çek">
                {busy ? '…' : <CameraIcon />}
                <small>Kamera</small>
              </button>
            )}
            {!readOnly && (
              <button className="thumb add" disabled={busy} onClick={() => galRef.current?.click()} aria-label="Galeriden seç">
                <GalleryIcon />
                <small>Galeri</small>
              </button>
            )}
            {readOnly && pin.photo_ids.length === 0 && <small className="muted">Fotoğraf yok</small>}
          </div>
          <input ref={camRef} type="file" accept="image/*" capture="environment" hidden onChange={(e) => void addPhotos(e.target.files)} />
          <input ref={galRef} type="file" accept="image/*" multiple hidden onChange={(e) => void addPhotos(e.target.files)} data-testid="photo-input" />
          {err && <div className="err-text">{err}</div>}
        </div>
        {(closeIds.length > 0 || pin.status === 'yesil') && (
          <div className="field">
            <span>Sonra (kapanış fotoğrafları)</span>
            <div className="thumbs">
              {closeIds.map((id) => (
                <Photo key={id} id={id} owner={pin.owner_id} readOnly={readOnly} onRemove={() => void removePinPhoto(pin, id)} onCopy={(b) => addClosePhoto(pin, b)} />
              ))}
              {!readOnly && (
                <label className="thumb add" aria-label="Kapanış fotoğrafı ekle">
                  <CameraIcon />
                  <small>Ekle</small>
                  <input type="file" accept="image/*" multiple hidden onChange={(e) => void addAfter(e.target.files)} />
                </label>
              )}
              {readOnly && closeIds.length === 0 && <small className="muted">Fotoğrafsız kapatıldı</small>}
            </div>
          </div>
        )}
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
          {!readOnly && title.trim() !== (pin.title ?? '').trim() && (
            <Typeahead
              kind="pin"
              value={title}
              onPick={(t) => {
                setTitle(t)
                saveTitle(t)
              }}
            />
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
                  const n = (await askText({ title: 'Yeni taşeron', placeholder: 'ör. Yılmaz Alçı', ok: 'Ekle' }))?.trim()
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
            <span>Termin {overdue && <b className="overdue-tag">Gecikmiş</b>}</span>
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
              ref={noteRef}
              rows={2}
              defaultValue={pin.note ?? ''}
              placeholder="Ayrıntı, ölçü, malzeme…"
              onInput={(e) => (noteVal.current = e.currentTarget.value)}
              onBlur={(e) => e.target.value !== (pin.note ?? '') && void patch<Pin>('pins', pin.id, { note: e.target.value })}
            />
          </label>

          <p className="muted small-text">
            Açıldı: {fmtDate(pin.created_at)}
            {pin.closed_at ? ` · Kapandı: ${fmtDate(pin.closed_at)}` : ''}
            {pin.due_date && !pin.closed_at ? ` · Termin: ${fmtDate(pin.due_date)}${pin.due_date < todayStr() ? ' (geçti)' : ''}` : ''}
          </p>
        </fieldset>
        <div className="pin-foot-wrap">
          <div className="pin-foot">
            {!readOnly && (
              <button
                className="btn danger"
                onClick={async () => {
                  const at = await deletePin(pin.id)
                  onClose()
                  undoToast(`Eksik #${pin.pin_no} silindi`, at)
                }}
              >
                Eksiği sil
              </button>
            )}
            <button className="btn primary grow" onClick={() => void finish()} data-testid="pin-done">
              {readOnly ? 'Kapat' : 'Tamam'}
            </button>
          </div>
          {!readOnly && <p className="muted small-text center-text">Yazdıkların kendiliğinden kaydedilir.</p>}
        </div>
      </div>
    </div>,
    document.body,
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
