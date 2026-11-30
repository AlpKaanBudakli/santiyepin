import { useEffect, useState } from 'react'
import { alive, db, patch, type Markup, type Pin, type Sheet } from './db'
import { loadPref, savePref } from './data'
import { Viewer } from './Viewer'

/*
 * Revizyon hizalama: eski paftada iki nokta, yeni paftada aynı iki nokta seçilir.
 * Bu iki çiftten ölçek + dönüş + kayma (CAD'deki ALIGN gibi) hesaplanır ve
 * eski revizyondan taşınan eksikler ile çizimler yeni yerlerine konur.
 */

type C = [number, number] // karmaşık sayı / sayfa birimi nokta
type F = { x: number; y: number } // sayfaya oranla nokta (0..1)
interface T {
  a: C
  b: C
}
const mul = (p: C, q: C): C => [p[0] * q[0] - p[1] * q[1], p[0] * q[1] + p[1] * q[0]]
const div = (p: C, q: C): C => {
  const d = q[0] * q[0] + q[1] * q[1]
  return [(p[0] * q[0] + p[1] * q[1]) / d, (p[1] * q[0] - p[0] * q[1]) / d]
}
const sub = (p: C, q: C): C => [p[0] - q[0], p[1] - q[1]]
const add = (p: C, q: C): C => [p[0] + q[0], p[1] + q[1]]
const abs = (p: C) => Math.hypot(p[0], p[1])

const prefKey = (id: string) => `align:${id}`

/** Kağıt boyutu ya da en-boy oranı değişmiş mi? (değiştiyse oransal taşıma büyük ihtimalle kayar) */
export function sizeChanged(a: Pick<Sheet, 'page_width' | 'page_height'>, b: Pick<Sheet, 'page_width' | 'page_height'>) {
  const ra = a.page_width / a.page_height
  const rb = b.page_width / b.page_height
  return Math.abs(ra - rb) / ra > 0.01 || Math.abs(a.page_width - b.page_width) / a.page_width > 0.02
}

export async function previousRevision(sheet: Sheet): Promise<Sheet | null> {
  const same = await db.sheets
    .where('unit_id')
    .equals(sheet.unit_id)
    .filter((s) => alive(s) && s.code === sheet.code && s.revision < sheet.revision)
    .toArray()
  return same.sort((x, y) => y.revision - x.revision)[0] ?? null
}

/** Eski revizyondan taşınmış (yeni paftadan önce oluşturulmuş) eksik ve çizimler */
export async function carried(sheet: Sheet) {
  const pins = await db.pins.where('sheet_id').equals(sheet.id).filter((p) => alive(p) && p.created_at < sheet.created_at).toArray()
  const marks = await db.markups.where('sheet_id').equals(sheet.id).filter((m) => alive(m) && m.created_at < sheet.created_at).toArray()
  return { pins, marks }
}

export function AlignScreen({ sheet, onClose }: { sheet: Sheet; onClose: () => void }) {
  const [prev, setPrev] = useState<Sheet | null | undefined>(undefined)
  const [items, setItems] = useState<{ pins: Pin[]; marks: Markup[] } | null>(null)
  const [step, setStep] = useState<'check' | 'pick' | 'preview'>('check')
  const [picks, setPicks] = useState<F[]>([]) // eski1, eski2, yeni1, yeni2
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    void previousRevision(sheet).then(setPrev)
    void carried(sheet).then(setItems)
  }, [sheet])

  if (prev === undefined || !items) return null

  const O = { w: prev?.page_width ?? sheet.page_width, h: prev?.page_height ?? sheet.page_height }
  const N = { w: sheet.page_width, h: sheet.page_height }
  const done = loadPref<T | null>(prefKey(sheet.id), null) // daha önce uygulanan hizalama

  // Şu anki oran -> eski paftadaki asıl oran (önceden hizalandıysa geri al)
  const original = (f: F): F => {
    if (!done) return f
    const zo = div(sub([f.x * N.w, f.y * N.h], done.b), done.a)
    return { x: zo[0] / O.w, y: zo[1] / O.h }
  }
  const apply = (t: T, f: F): F => {
    const o = original(f)
    const zn = add(mul(t.a, [o.x * O.w, o.y * O.h]), t.b)
    return { x: zn[0] / N.w, y: zn[1] / N.h }
  }
  const origScale = done ? (abs(done.a) * O.w) / N.w : 1

  const transform = (): T | null => {
    if (picks.length < 4) return null
    const [o1, o2, n1, n2] = picks.map((p, i): C => (i < 2 ? [p.x * O.w, p.y * O.h] : [p.x * N.w, p.y * N.h]))
    const dO = sub(o2, o1)
    const dN = sub(n2, n1)
    if (abs(dO) < Math.hypot(O.w, O.h) * 0.05 || abs(dN) < Math.hypot(N.w, N.h) * 0.05) return null
    const a = div(dN, dO)
    return { a, b: sub(n1, mul(a, o1)) }
  }
  const t = step === 'preview' ? transform() : null

  const clamp = (v: number) => Math.min(1, Math.max(0, v))
  const movedPins = (tt: T) =>
    items.pins.map((p) => {
      const f = apply(tt, p)
      return { ...p, x: f.x, y: f.y, out: f.x < 0 || f.x > 1 || f.y < 0 || f.y > 1 }
    })
  const movedMarks = (tt: T): Markup[] => {
    const k = (abs(tt.a) * O.w) / N.w / origScale
    return items.marks.map((m) => {
      const pts: number[] = []
      for (let i = 0; i + 1 < m.pts.length; i += 2) {
        const f = apply(tt, { x: m.pts[i], y: m.pts[i + 1] })
        pts.push(f.x, f.y)
      }
      return { ...m, pts, size: m.size == null ? m.size : m.size * k }
    })
  }

  const n = picks.length
  const onOld = step === 'pick' && n < 2
  const pickHint = [
    'Eski paftada belirgin bir noktaya dokun (ör. A/1 aks kesişimi)',
    'Eski paftada ikinci noktaya dokun, birinciden uzak olsun (ör. D/5)',
    'Yeni paftada 1. noktanın aynısına dokun',
    'Yeni paftada 2. noktanın aynısına dokun',
  ][n]

  const marker = (f: F, no: number) => ({ id: `m${no}`, pin_no: no, x: f.x, y: f.y, status: 'sari' }) as unknown as Pin
  const pickPins = (onOld ? picks.slice(0, 2) : picks.slice(2)).map((f, i) => marker(f, i + 1))

  const save = async () => {
    if (!t) return
    setBusy(true)
    try {
      for (const p of movedPins(t)) await patch<Pin>('pins', p.id, { x: clamp(p.x), y: clamp(p.y) })
      for (const m of movedMarks(t)) await patch<Markup>('markups', m.id, { pts: m.pts.map((v) => Math.round(clamp(v) * 100000) / 100000), size: m.size })
      savePref(prefKey(sheet.id), t)
      onClose()
    } finally {
      setBusy(false)
    }
  }

  const outCount = t ? movedPins(t).filter((p) => p.out).length : 0
  const total = items.pins.length + items.marks.length

  let view: { s: Sheet; pins: Pin[]; marks: Markup[]; add: boolean }
  if (step === 'check') view = { s: sheet, pins: items.pins, marks: items.marks, add: false }
  else if (step === 'pick') view = { s: onOld && prev ? prev : sheet, pins: pickPins, marks: [], add: true }
  else view = { s: sheet, pins: t ? movedPins(t) : items.pins, marks: t ? movedMarks(t) : items.marks, add: false }

  return (
    <div className="align-screen" data-testid="align-screen">
      <header className="topbar">
        <button className="icon-btn" onClick={onClose} aria-label="Kapat">
          ✕
        </button>
        <div className="top-title">
          <strong>{sheet.code}</strong>
          <small>
            {step === 'check' ? `rev ${sheet.revision} · revizyon kontrolü` : step === 'pick' ? `${onOld ? `eski (rev ${prev?.revision})` : `yeni (rev ${sheet.revision})`} · nokta ${(n % 2) + 1}/2` : 'önizleme'}
          </small>
        </div>
      </header>

      <div className="viewer-host">
        <Viewer
          key={`${view.s.id}-${step}-${onOld}`}
          sheet={view.s}
          pins={view.pins}
          markups={view.marks}
          addMode={view.add}
          selectedId={null}
          onPinTap={() => {}}
          onAddPin={(x, y) => {
            if (step !== 'pick') return
            const next = [...picks, { x, y }]
            setPicks(next)
            setErr('')
            if (next.length === 4) {
              const [o1, o2, n1, n2] = next
              const far = (p: F, q: F, d: { w: number; h: number }) => Math.hypot((p.x - q.x) * d.w, (p.y - q.y) * d.h) >= Math.hypot(d.w, d.h) * 0.05
              if (!far(o1, o2, O) || !far(n1, n2, N)) {
                setErr('İki nokta birbirine çok yakın. Paftanın iki ucundan seç.')
                setPicks([])
                return
              }
              setStep('preview')
            }
          }}
        />
        {step === 'pick' && <div className="hint align-hint">{pickHint}</div>}
      </div>

      <div className="align-bar">
        {err && <div className="err-text">{err}</div>}
        {step === 'check' && (
          <>
            <p>
              {prev && sizeChanged(prev, sheet) ? (
                <b>Kağıt boyutu değişmiş, eksikler büyük ihtimalle kaymıştır. </b>
              ) : null}
              {total} öğe eski paftadaki yerlerine göre konuldu. Doğru yerdeler mi?
            </p>
            <div className="row-btns">
              <button className="btn" onClick={() => setStep('pick')} disabled={!prev} data-testid="align-start">
                Kaymış, hizala
              </button>
              <button className="btn primary" onClick={onClose} data-testid="align-ok">
                Yerinde
              </button>
            </div>
          </>
        )}
        {step === 'pick' && (
          <div className="row-btns">
            <button className="btn" onClick={() => (n ? setPicks(picks.slice(0, -1)) : setStep('check'))}>
              {n ? 'Son noktayı geri al' : 'Vazgeç'}
            </button>
          </div>
        )}
        {step === 'preview' && (
          <>
            <p>
              Eksikler yeni yerlerinde gösteriliyor.
              {outCount > 0 && <b> {outCount} eksik pafta dışına düşüyor, kenara konacak; kontrol et.</b>}
            </p>
            <div className="row-btns">
              <button
                className="btn"
                onClick={() => {
                  setPicks([])
                  setStep('pick')
                }}
              >
                Baştan seç
              </button>
              <button className="btn primary" disabled={busy || !t} onClick={() => void save()} data-testid="align-apply">
                Uygula
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  )
}
