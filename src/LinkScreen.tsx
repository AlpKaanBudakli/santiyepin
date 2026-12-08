import { createPortal } from 'react-dom'
import { useCallback, useEffect, useRef, useState } from 'react'
import { supabase } from './sync'
import { openPdfBlob } from './pdf'
import { shrinkImage, uid } from './util'
import { fmtDate } from './PinSheet'
import { b2Download, b2Upload, type Kind } from './b2'

interface LPin {
  id: string
  pin_no: number
  x: number
  y: number
  status: 'kirmizi' | 'sari' | 'yesil'
  title: string | null
  note: string | null
  due_date: string | null
  photo_ids: string[]
  close_photo_ids: string[]
  sub_done_at: string | null
  sub_note: string | null
  closed_at: string | null
  sheet_id: string
  code: string
  revision: number
  unit_path: string
  unit_name: string
}
interface LData {
  owner_id: string
  allow_done: boolean
  project: string
  sub: string
  pins: LPin[]
}

const COL: Record<string, string> = { kirmizi: '#b42318', sari: '#f2c14e', yesil: '#237a36' }
const blobCache = new Map<string, Promise<Blob | null>>()
function download(bucket: string, path: string) {
  const k = bucket + '/' + path
  if (!blobCache.has(k))
    blobCache.set(
      k,
      b2Download(bucket as Kind, path)
        .then(async (b) => b ?? (await supabase.storage.from(bucket).download(path)).data ?? null)
        .catch(() => null),
    )
  return blobCache.get(k)!
}

function Thumb({ owner, id }: { owner: string; id: string }) {
  const [url, setUrl] = useState<string | null>(null)
  const [big, setBig] = useState(false)
  useEffect(() => {
    let u: string | null = null
    void download('photos', `${owner}/${id}.jpg`).then((b) => {
      if (b) setUrl((u = URL.createObjectURL(b)))
    })
    return () => {
      if (u) URL.revokeObjectURL(u)
    }
  }, [owner, id])
  if (!url) return <div className="thumb loading" />
  return (
    <>
      <button className="thumb" onClick={() => setBig(true)} aria-label="Fotoğrafı büyüt">
        <img src={url} alt="" />
      </button>
      {big && (
        <div className="lightbox" onClick={() => setBig(false)}>
          <img src={url} alt="Eksik fotoğrafı" />
        </div>
      )}
    </>
  )
}

/** Paftayı bu eksik işaretli olarak resim yapar */
async function planPicture(owner: string, p: LPin, others: LPin[]): Promise<string | null> {
  const blob = await download('sheets', `${owner}/${p.sheet_id}.pdf`)
  if (!blob) return null
  const doc = await openPdfBlob(blob)
  try {
    const page = await doc.getPage(1)
    const v1 = page.getViewport({ scale: 1 })
    const k = Math.min(2000 / v1.width, 2000 / v1.height)
    const vp = page.getViewport({ scale: k })
    const cv = document.createElement('canvas')
    cv.width = Math.round(vp.width)
    cv.height = Math.round(vp.height)
    const c = cv.getContext('2d')!
    await page.render({ canvasContext: c, viewport: vp, background: '#fff' }).promise
    const r = Math.max(14, cv.width / 90)
    for (const o of [...others.filter((q) => q.id !== p.id), p]) {
      const me = o.id === p.id
      const x = o.x * cv.width
      const y = o.y * cv.height
      if (me) {
        c.beginPath()
        c.arc(x, y, r * 2.4, 0, Math.PI * 2)
        c.strokeStyle = '#1d4ed8'
        c.lineWidth = r / 3
        c.stroke()
      }
      c.globalAlpha = me ? 1 : 0.55
      c.beginPath()
      c.arc(x, y, r, 0, Math.PI * 2)
      c.fillStyle = COL[o.status]
      c.fill()
      c.lineWidth = r / 6
      c.strokeStyle = '#fff'
      c.stroke()
      c.fillStyle = o.status === 'sari' ? '#1f2a37' : '#fff'
      c.font = `700 ${Math.round(r)}px system-ui, sans-serif`
      c.textAlign = 'center'
      c.textBaseline = 'middle'
      c.fillText(String(o.pin_no), x, y + 1)
      c.globalAlpha = 1
    }
    return await new Promise((res) => cv.toBlob((b) => res(b ? URL.createObjectURL(b) : null), 'image/jpeg', 0.85))
  } finally {
    void doc.destroy()
  }
}

export function LinkScreen({ token }: { token: string }) {
  const [data, setData] = useState<LData | null | undefined>(undefined)
  const [err, setErr] = useState('')
  const [plan, setPlan] = useState<{ url: string | null; title: string } | null>(null)
  const [doneFor, setDoneFor] = useState<LPin | null>(null)

  const load = useCallback(async () => {
    setErr('')
    const { data: d, error } = await supabase.rpc('link_get', { p_token: token })
    if (error) {
      setErr(/fetch|network/i.test(error.message) ? 'İnternet bağlantısı gerekiyor.' : 'Liste açılamadı.')
      setData(null)
      return
    }
    setData((d as LData) ?? null)
  }, [token])
  useEffect(() => {
    void load()
  }, [load])

  if (data === undefined) return <div className="center-msg">Eksik listesi açılıyor…</div>
  if (!data)
    return (
      <div className="center-msg">
        <h2>Link geçersiz</h2>
        <p className="muted">{err || 'Bu link iptal edilmiş ya da süresi dolmuş olabilir. Seni yönlendiren kişiden yeni link iste.'}</p>
      </div>
    )

  const open = data.pins.filter((p) => p.status !== 'yesil' && !p.sub_done_at)
  const waiting = data.pins.filter((p) => p.status !== 'yesil' && p.sub_done_at)
  const done = data.pins.filter((p) => p.status === 'yesil')
  const today = new Date().toISOString().slice(0, 10)

  const card = (p: LPin) => {
    const late = p.status !== 'yesil' && p.due_date && p.due_date < today
    return (
      <article key={p.id} className="lcard" data-testid="link-pin">
        <div className="lcard-head">
          <span className={`pin-badge st-${p.status}`}>{p.pin_no}</span>
          <div className="grow">
            <b>{p.title || 'Eksik'}</b>
            <br />
            <small className="muted">
              {p.unit_path || p.unit_name} · Pafta {p.code}
            </small>
          </div>
        </div>
        {p.note && <p className="small-text">{p.note}</p>}
        {p.due_date && p.status !== 'yesil' && (
          <span className={`due${late ? ' late' : ''}`}>
            {late ? 'Termin geçti · ' : 'Termin '}
            {fmtDate(p.due_date)}
          </span>
        )}
        {p.photo_ids.length > 0 && (
          <div className="thumbs">
            {p.photo_ids.map((id) => (
              <Thumb key={id} owner={data.owner_id} id={id} />
            ))}
          </div>
        )}
        {p.close_photo_ids.length > 0 && (
          <>
            <small className="muted">Gönderilen fotoğraflar</small>
            <div className="thumbs">
              {p.close_photo_ids.map((id) => (
                <Thumb key={id} owner={data.owner_id} id={id} />
              ))}
            </div>
          </>
        )}
        <div className="inline-add no-margin wrap">
          <button
            className="btn small"
            onClick={async () => {
              setPlan({ url: null, title: `${p.unit_name} · ${p.code} · #${p.pin_no}` })
              const u = await planPicture(
                data.owner_id,
                p,
                data.pins.filter((q) => q.sheet_id === p.sheet_id),
              ).catch(() => null)
              setPlan({ url: u ?? '', title: `${p.unit_name} · ${p.code} · #${p.pin_no}` })
            }}
            data-testid="link-plan"
          >
            Planda göster
          </button>
          {p.status === 'yesil' ? (
            <span className="ok-text">Kapandı ✓</span>
          ) : p.sub_done_at ? (
            <span className="muted small-text">Bildirildi · onay bekleniyor</span>
          ) : (
            data.allow_done && (
              <button className="btn small primary" onClick={() => setDoneFor(p)} data-testid="link-done">
                Yaptım
              </button>
            )
          )}
        </div>
      </article>
    )
  }

  return (
    <div className="page link-page">
      <header className="topbar">
        <div className="top-title">
          <small>{data.project}</small>
          <strong>{data.sub} · eksik listesi</strong>
        </div>
      </header>
      <main>
        <div className="summary">
          <div className="sum red">
            <b>{open.length}</b>
            <small>Yapılacak</small>
          </div>
          <div className="sum yellow">
            <b>{waiting.length}</b>
            <small>Onayda</small>
          </div>
          <div className="sum green">
            <b>{done.length}</b>
            <small>Kapandı</small>
          </div>
        </div>
        {open.length > 0 && <h4 className="section-label">YAPILACAKLAR</h4>}
        {open.map(card)}
        {waiting.length > 0 && <h4 className="section-label">ONAY BEKLEYENLER</h4>}
        {waiting.map(card)}
        {done.length > 0 && <h4 className="section-label">SON KAPANANLAR</h4>}
        {done.map(card)}
        {data.pins.length === 0 && <p className="muted">Şu an sana atanmış eksik yok.</p>}
        <p className="muted small-text link-foot">Bu sayfa ŞantiyePin ile paylaşıldı. Uygulama kurmana ya da hesap açmana gerek yok.</p>
      </main>

      {plan && (
        <div className="lightbox plan-box" onClick={() => plan.url !== null && setPlan(null)}>
          <strong className="plan-title">{plan.title}</strong>
          {plan.url === null ? <p>Pafta hazırlanıyor…</p> : plan.url ? <img src={plan.url} alt="Pafta" /> : <p>Pafta açılamadı.</p>}
          <small>Kapatmak için dokun · yakınlaştırmak için iki parmak</small>
        </div>
      )}
      {doneFor && <DoneSheet token={token} owner={data.owner_id} pin={doneFor} onClose={() => setDoneFor(null)} onSent={() => (setDoneFor(null), void load())} />}
    </div>
  )
}

function DoneSheet({ token, owner, pin, onClose, onSent }: { token: string; owner: string; pin: LPin; onClose: () => void; onSent: () => void }) {
  const [note, setNote] = useState('')
  const [files, setFiles] = useState<Blob[]>([])
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const cam = useRef<HTMLInputElement>(null)
  const gal = useRef<HTMLInputElement>(null)
  const add = async (fl: FileList | null) => {
    if (!fl) return
    const out: Blob[] = []
    for (const f of Array.from(fl)) out.push(await shrinkImage(f))
    setFiles((x) => [...x, ...out].slice(0, 6))
  }
  const send = async () => {
    setBusy(true)
    setErr('')
    try {
      const ids: string[] = []
      for (const b of files) {
        const id = `lnk-${token}-${uid()}`
        const path = `${owner}/${id}.jpg`
        const r2 = await b2Upload('photos', path, b, 'image/jpeg')
        if (r2 !== 'ok') {
          const { error } = await supabase.storage.from('photos').upload(path, b, { contentType: 'image/jpeg', upsert: false })
          if (error) throw new Error('Fotoğraf yüklenemedi: ' + error.message)
        }
        ids.push(id)
      }
      const { data, error } = await supabase.rpc('link_done', { p_token: token, p_pin: pin.id, p_note: note, p_photos: ids })
      if (error) throw new Error(error.message)
      if (!data) throw new Error('Gönderilemedi; link iptal edilmiş olabilir.')
      onSent()
    } catch (e) {
      const m = (e as Error).message
      setErr(/fetch|network/i.test(m) ? 'İnternet bağlantısı gerekiyor.' : m)
    } finally {
      setBusy(false)
    }
  }
  return createPortal(
    <div className="sheet-back" onClick={onClose}>
      <div className="bottom-sheet" onClick={(e) => e.stopPropagation()} data-testid="done-sheet">
        <div className="sheet-head">
          <span className={`pin-badge st-${pin.status}`}>{pin.pin_no}</span>
          <strong className="grow">{pin.title || 'Eksik'} · Yaptım</strong>
          <button className="icon-btn" onClick={onClose} aria-label="Kapat">
            ✕
          </button>
        </div>
        <p className="small-text muted">İstersen işin bittiğini gösteren fotoğraf ve not ekle. Fotoğrafsız da gönderebilirsin.</p>
        <div className="thumbs">
          {files.map((b, i) => (
            <PreviewThumb key={i} blob={b} onRemove={() => setFiles((x) => x.filter((_, j) => j !== i))} />
          ))}
          <button className="thumb add" onClick={() => cam.current?.click()}>
            📷<small>Kamera</small>
          </button>
          <button className="thumb add" onClick={() => gal.current?.click()}>
            🖼<small>Galeri</small>
          </button>
        </div>
        <input ref={cam} type="file" accept="image/*" capture="environment" hidden onChange={(e) => void add(e.target.files)} />
        <input ref={gal} type="file" accept="image/*" multiple hidden onChange={(e) => void add(e.target.files)} data-testid="done-photo" />
        <textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Not (isteğe bağlı)" aria-label="Not" />
        {err && <p className="err-text">{err}</p>}
        <button className="btn primary" disabled={busy} onClick={() => void send()} data-testid="done-send">
          {busy ? 'Gönderiliyor…' : files.length ? `Fotoğrafla gönder (${files.length})` : 'Fotoğrafsız gönder'}
        </button>
      </div>
    </div>,
    document.body,
  )
}

function PreviewThumb({ blob, onRemove }: { blob: Blob; onRemove: () => void }) {
  const [url, setUrl] = useState<string | null>(null)
  useEffect(() => {
    const u = URL.createObjectURL(blob)
    setUrl(u)
    return () => URL.revokeObjectURL(u)
  }, [blob])
  return (
    <button className="thumb" onClick={onRemove} aria-label="Fotoğrafı çıkar">
      {url && <img src={url} alt="" />}
    </button>
  )
}
