import { useEffect, useRef, useState } from 'react'
import { alive, db, patch, type Markup, type Pin, type Sheet } from './db'
import { loadPref, savePref } from './data'
import { applySim, makeMatcher, renderPage, sheetBlob, simToT, tint, tToSim, type Matcher, type Sim } from './match'

/*
 * Revizyon hizalama: eski pafta kırmızı ve saydam olarak yenisinin üstüne bindirilir.
 * Program çizgileri karşılaştırıp kendisi oturtmayı dener; kullanıcı sürükleyip
 * yaklaştırarak düzeltebilir, yakına gelince tam yerine "oturur".
 * Bulunan ölçek + dönüş + kayma, eski revizyondan taşınan eksik ve çizimlere uygulanır.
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


/** "Tam oturdu" sayılması için en az örtüşme */
const GOOD = 0.3

type View = { s: number; x: number; y: number }

export function AlignScreen({ sheet, onClose }: { sheet: Sheet; onClose: () => void }) {
  const [prev, setPrev] = useState<Sheet | null | undefined>(undefined)
  const [items, setItems] = useState<{ pins: Pin[]; marks: Markup[] } | null>(null)
  const [err, setErr] = useState('')
  const [ready, setReady] = useState(false)
  const [note, setNote] = useState('Planlar hazırlanıyor…')
  const [mode, setMode] = useState<'move' | 'view'>('move')
  const [opacity, setOpacity] = useState(0.75)
  const [snapped, setSnapped] = useState(false)
  const [busy, setBusy] = useState(false)
  const [, tick] = useState(0)
  const rerender = () => tick((x) => x + 1)

  const stage = useRef<HTMLDivElement>(null)
  const newHost = useRef<HTMLDivElement>(null)
  const oldHost = useRef<HTMLDivElement>(null)
  const S = useRef({
    P: { s: 1, r: 0, x: 0, y: 0 } as Sim,
    V: { s: 1, x: 0, y: 0 } as View,
    matcher: null as Matcher | null,
    pointers: new Map<number, { x: number; y: number }>(),
    moved: false,
    anim: 0,
    q: 0,
  })

  useEffect(() => {
    void previousRevision(sheet).then(setPrev)
    void carried(sheet).then(setItems)
  }, [sheet])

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

  const fit = () => {
    const el = stage.current
    if (!el) return
    const W = el.clientWidth
    const H = el.clientHeight
    const s = Math.min(W / N.w, H / N.h) * 0.94
    S.current.V = { s, x: (W - N.w * s) / 2, y: (H - N.h * s) / 2 }
    rerender()
  }

  const setP = (p: Sim) => {
    S.current.P = p
    S.current.q = S.current.matcher?.score(p) ?? 0
    rerender()
  }

  /** Yumuşak geçişle yeni konuma kay; bitince "oturdu" efekti */
  const animateTo = (to: Sim, then?: () => void) => {
    cancelAnimationFrame(S.current.anim)
    const from = { ...S.current.P }
    const t0 = performance.now()
    const step = () => {
      const k = Math.min(1, (performance.now() - t0) / 320)
      const e = 1 - Math.pow(1 - k, 3)
      setP({ s: from.s * Math.pow(to.s / from.s, e), r: from.r + (to.r - from.r) * e, x: from.x + (to.x - from.x) * e, y: from.y + (to.y - from.y) * e })
      if (k < 1) S.current.anim = requestAnimationFrame(step)
      else then?.()
    }
    S.current.anim = requestAnimationFrame(step)
  }

  const markSnapped = (q: number) => {
    const ok = q >= GOOD
    setSnapped(ok)
    if (ok)
      try {
        navigator.vibrate?.([18, 40, 18])
      } catch {
        /* yok say */
      }
    return ok
  }

  const runAuto = (start?: Sim) => {
    const m = S.current.matcher
    if (!m) return
    setNote('Çizgiler karşılaştırılıyor…')
    setSnapped(false)
    window.setTimeout(() => {
      const r = m.auto(start)
      if (r.q >= GOOD) {
        animateTo(r.p, () => markSnapped(r.q))
        setNote('Otomatik oturttum. Çizgiler üst üste geliyorsa “Uygula” de.')
      } else setNote('Otomatik bulamadım. Kırmızı planı sürükleyip iki parmakla büyütüp küçülterek yaklaştır; yakına gelince kendisi oturur.')
    }, 30)
  }

  // Planları çiz, bindirme katmanlarını ve eşleştiriciyi hazırla
  useEffect(() => {
    if (!prev || !items) return
    let cancel = false
    ;(async () => {
      try {
        const [ob, nb] = await Promise.all([sheetBlob(prev), sheetBlob(sheet)])
        if (!ob || !nb) throw new Error('Paftalardan biri bu cihazda yok ve buluttan indirilemedi.')
        const [oR, nR] = await Promise.all([renderPage(ob, 2400), renderPage(nb, 2400)])
        if (cancel) return
        const oldC = tint(oR.canvas, [224, 49, 49])
        const newC = tint(nR.canvas, [31, 41, 51], 0.9)
        for (const [host, c] of [
          [newHost.current, newC],
          [oldHost.current, oldC],
        ] as const) {
          if (!host) continue
          host.replaceChildren(c)
          c.style.width = '100%'
          c.style.height = '100%'
          c.style.display = 'block'
        }
        S.current.matcher = makeMatcher(oR, nR)
        // Başlangıç: eksiklerin şu an durduğu yer
        const start: Sim = done ? tToSim(done) : { s: N.w / O.w, r: 0, x: 0, y: 0 }
        setP(start)
        fit()
        setReady(true)
        runAuto(start)
      } catch (e) {
        setErr((e as Error).message || 'Paftalar açılamadı.')
      }
    })()
    return () => {
      cancel = true
      cancelAnimationFrame(S.current.anim)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [prev, items])

  useEffect(() => {
    const on = () => fit()
    window.addEventListener('resize', on)
    return () => window.removeEventListener('resize', on)
  })

  /* ---------- Hareketler ---------- */
  const rel = (e: { clientX: number; clientY: number }) => {
    const r = stage.current!.getBoundingClientRect()
    return { x: e.clientX - r.left, y: e.clientY - r.top }
  }
  const toUnits = (p: { x: number; y: number }) => {
    const V = S.current.V
    return { x: (p.x - V.x) / V.s, y: (p.y - V.y) / V.s }
  }

  const onDown = (e: React.PointerEvent) => {
    if (!ready) return
    stage.current?.setPointerCapture(e.pointerId)
    S.current.pointers.set(e.pointerId, rel(e))
    cancelAnimationFrame(S.current.anim)
  }
  const onMove = (e: React.PointerEvent) => {
    const M = S.current
    const prevPt = M.pointers.get(e.pointerId)
    if (!prevPt) return
    const pts0 = [...M.pointers.values()]
    const cur = rel(e)
    M.pointers.set(e.pointerId, cur)
    const pts1 = [...M.pointers.values()]
    if (pts1.length === 1) {
      const dx = cur.x - prevPt.x
      const dy = cur.y - prevPt.y
      if (mode === 'move') {
        if (Math.hypot(dx, dy) > 0) {
          if (!M.moved) setNote('Bırak: çizgiler yakınsa kendisi tam yerine oturur.')
          M.moved = true
          setSnapped(false)
        }
        setP({ ...M.P, x: M.P.x + dx / M.V.s, y: M.P.y + dy / M.V.s })
      } else {
        M.V = { ...M.V, x: M.V.x + dx, y: M.V.y + dy }
        rerender()
      }
    } else if (pts1.length >= 2) {
      const [a0, b0] = pts0
      const [a1, b1] = pts1
      const d0 = Math.hypot(a0.x - b0.x, a0.y - b0.y) || 1
      const d1 = Math.hypot(a1.x - b1.x, a1.y - b1.y) || 1
      const m0 = { x: (a0.x + b0.x) / 2, y: (a0.y + b0.y) / 2 }
      const m1 = { x: (a1.x + b1.x) / 2, y: (a1.y + b1.y) / 2 }
      const f = d1 / d0
      if (mode === 'move') {
        // Kırmızı planı iki parmağın ortasına göre büyüt/küçült ve kaydır
        const u0 = toUnits(m0)
        const u1 = toUnits(m1)
        if (!M.moved) setNote('Bırak: çizgiler yakınsa kendisi tam yerine oturur.')
        M.moved = true
        setSnapped(false)
        setP({ s: M.P.s * f, r: M.P.r, x: f * (M.P.x - u0.x) + u1.x, y: f * (M.P.y - u0.y) + u1.y })
      } else {
        const V = M.V
        const s = Math.min(Math.max(V.s * f, 0.02), 40)
        const k = s / V.s
        M.V = { s, x: m1.x - k * (m0.x - V.x), y: m1.y - k * (m0.y - V.y) }
        rerender()
      }
    }
  }
  const onUp = (e: React.PointerEvent) => {
    const M = S.current
    M.pointers.delete(e.pointerId)
    if (M.pointers.size === 0 && M.moved && mode === 'move') {
      M.moved = false
      trySnap()
    }
  }
  const onWheel = (e: React.WheelEvent) => {
    if (!ready) return
    const V = S.current.V
    const c = rel(e)
    const s = Math.min(Math.max(V.s * Math.exp(-e.deltaY * 0.0015), 0.02), 40)
    const k = s / V.s
    S.current.V = { s, x: c.x - k * (c.x - V.x), y: c.y - k * (c.y - V.y) }
    rerender()
  }

  /** Yakına gelindiyse tam yerine oturt (uzaktaki bir yere zıplamaz) */
  const trySnap = () => {
    const m = S.current.matcher
    if (!m) return
    const P = S.current.P
    const r = m.refine(P)
    const near = Math.hypot(r.p.x - P.x, r.p.y - P.y) < N.w * 0.05 && Math.abs(Math.log(r.p.s / P.s)) < 0.05
    if (near && r.q >= GOOD) {
      animateTo(r.p, () => markSnapped(r.q))
      setNote('Oturdu. Çizgiler üst üste geliyorsa “Uygula” de.')
    } else setNote('Biraz daha yaklaştır; çizgiler örtüşmeye yakınken bırakınca kendisi oturur.')
  }

  const rotate90 = () => {
    const P = S.current.P
    const c = applySim(P, O.w / 2, O.h / 2)
    const r = P.r + Math.PI / 2
    const p0 = { ...P, r }
    const c2 = applySim(p0, O.w / 2, O.h / 2)
    setSnapped(false)
    setP({ ...p0, x: P.x + c[0] - c2[0], y: P.y + c[1] - c2[1] })
    trySnap()
  }

  /* ---------- Kaydet ---------- */
  const save = async () => {
    if (!items) return
    const t = simToT(S.current.P) as T
    setBusy(true)
    try {
      const clamp = (v: number) => Math.min(1, Math.max(0, v))
      for (const p of items.pins) {
        const f = apply(t, p)
        await patch<Pin>('pins', p.id, { x: clamp(f.x), y: clamp(f.y) })
      }
      const k = (abs(t.a) * O.w) / N.w / origScale
      for (const m of items.marks) {
        const pts: number[] = []
        for (let i = 0; i + 1 < m.pts.length; i += 2) {
          const f = apply(t, { x: m.pts[i], y: m.pts[i + 1] })
          pts.push(Math.round(clamp(f.x) * 100000) / 100000, Math.round(clamp(f.y) * 100000) / 100000)
        }
        await patch<Markup>('markups', m.id, { pts, size: m.size == null ? m.size : m.size * k })
      }
      savePref(prefKey(sheet.id), t)
      onClose()
    } finally {
      setBusy(false)
    }
  }

  /* ---------- Görünüm ---------- */
  const { P, V, q } = S.current
  const pinDots =
    ready && items
      ? items.pins.map((p) => {
          const o = original(p)
          const [u, v] = applySim(P, o.x * O.w, o.y * O.h)
          const out = u < 0 || v < 0 || u > N.w || v > N.h
          return { id: p.id, no: p.pin_no, st: p.status, left: V.x + u * V.s, top: V.y + v * V.s, out }
        })
      : []
  const outCount = pinDots.filter((d) => d.out).length
  const c = Math.cos(P.r) * P.s
  const sn = Math.sin(P.r) * P.s

  return (
    <div className="align-screen" data-testid="align-screen">
      <header className="topbar">
        <button className="icon-btn" onClick={onClose} aria-label="Kapat">
          ✕
        </button>
        <div className="top-title">
          <strong>{sheet.code}</strong>
          <small>
            <span className="ov-key old" /> eski (rev {prev?.revision ?? '?'}) · <span className="ov-key new" /> yeni (rev {sheet.revision})
          </small>
        </div>
      </header>

      <div
        ref={stage}
        className={`ov-stage${snapped ? ' snapped' : ''}${mode === 'view' ? ' viewing' : ''}`}
        onPointerDown={onDown}
        onPointerMove={onMove}
        onPointerUp={onUp}
        onPointerCancel={onUp}
        onWheel={onWheel}
        data-testid="ov-stage"
      >
        <div className="ov-scene" style={{ transform: `translate(${V.x}px,${V.y}px) scale(${V.s})` }}>
          <div className="ov-paper" style={{ width: N.w, height: N.h }}>
            <div ref={newHost} className="ov-layer" />
          </div>
          <div ref={oldHost} className="ov-layer ov-old" style={{ width: O.w, height: O.h, opacity, transform: `matrix(${c},${sn},${-sn},${c},${P.x},${P.y})` }} />
        </div>
        {pinDots.map((d) => (
          <span key={d.id} className={`ov-pin st-${d.st}${d.out ? ' out' : ''}`} style={{ transform: `translate(${d.left}px,${d.top}px) translate(-50%,-50%)` }}>
            {d.no}
          </span>
        ))}
        {snapped && (
          <div className="ov-badge" data-testid="ov-snapped">
            ✓ Tam oturdu
          </div>
        )}
        {!ready && <div className="viewer-msg">{err || 'Planlar hazırlanıyor…'}</div>}
        <div className="zoom-tools" onPointerDown={(e) => e.stopPropagation()}>
          <button aria-label="Yakınlaştır" onClick={() => zoomBy(1.6)}>
            +
          </button>
          <button aria-label="Uzaklaştır" onClick={() => zoomBy(1 / 1.6)}>
            −
          </button>
          <button aria-label="Sığdır" onClick={fit}>
            ⤢
          </button>
        </div>
      </div>

      <div className="align-bar">
        <p className="ov-note" data-testid="ov-note">
          {err || note}
          {ready && <span className="ov-q"> Örtüşme %{Math.round(q * 100)}</span>}
          {outCount > 0 && <b> {outCount} eksik paftanın dışında kalıyor, kenara konacak.</b>}
        </p>
        <div className="ov-tools">
          <div className="ov-seg">
            <button className={mode === 'move' ? 'on' : ''} onClick={() => setMode('move')} data-testid="ov-mode-move">
              Eski planı oynat
            </button>
            <button className={mode === 'view' ? 'on' : ''} onClick={() => setMode('view')} data-testid="ov-mode-view">
              Gez / yakınlaş
            </button>
          </div>
          <label className="ov-op" title="Eski planın saydamlığı">
            <span>Saydamlık</span>
            <input type="range" min={0.15} max={1} step={0.05} value={opacity} onChange={(e) => setOpacity(Number(e.target.value))} />
          </label>
          <button className="btn small" onClick={rotate90} disabled={!ready} title="Eski planı 90° döndür">
            ↻ 90°
          </button>
          <button className="btn small" onClick={() => runAuto(S.current.P)} disabled={!ready} data-testid="ov-auto">
            Otomatik oturt
          </button>
        </div>
        <div className="row-btns">
          <button className="btn" onClick={onClose}>
            Vazgeç
          </button>
          <button className="btn primary" onClick={() => void save()} disabled={!ready || busy || !items?.pins.length && !items?.marks.length} data-testid="align-apply">
            Uygula
          </button>
        </div>
      </div>
    </div>
  )

  function zoomBy(f: number) {
    const el = stage.current
    if (!el) return
    const V = S.current.V
    const cx = el.clientWidth / 2
    const cy = el.clientHeight / 2
    const s = Math.min(Math.max(V.s * f, 0.02), 40)
    const k = s / V.s
    S.current.V = { s, x: cx - k * (cx - V.x), y: cy - k * (cy - V.y) }
    rerender()
  }
}
