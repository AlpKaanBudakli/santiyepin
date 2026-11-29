import { forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState } from 'react'
import { db, type Pin, type Sheet } from './db'
import { openPdfBlob, type PdfDoc } from './pdf'
import { fetchSheetFile } from './sync'

export interface ViewerHandle {
  focus: (x: number, y: number) => void
  fit: () => void
}

interface Props {
  sheet: Sheet
  pins: Pin[]
  addMode: boolean
  selectedId: string | null
  onAddPin: (x: number, y: number) => void
  onPinTap: (id: string) => void
  /** Açılışta bu noktaya yakınlaş (listeden bir eksiğe gelince). */
  initialFocus?: { x: number; y: number } | null
}

/** Görünür alanın çevresine bırakılan ekstra çizim payı (kaydırırken boşluk görünmesin). */
const MARGIN = 0.25
/** Tek seferde çizilen tuvalin en fazla piksel sayısı (telefon belleğini korur). */
const MAX_PIXELS = 9_000_000
const MAX_ZOOM_FACTOR = 60

interface PointerInfo {
  x: number
  y: number
}

/* eslint-disable @typescript-eslint/no-explicit-any */
export const Viewer = forwardRef<ViewerHandle, Props>(function Viewer(props, ref) {
  const wrap = useRef<HTMLDivElement>(null)
  const pinsLayer = useRef<HTMLDivElement>(null)
  const canvases = useRef<(HTMLCanvasElement | null)[]>([null, null])
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading')
  const [errorText, setErrorText] = useState('')
  const [zoomLabel, setZoomLabel] = useState('')
  const [rendering, setRendering] = useState(false)
  const propsRef = useRef(props)
  propsRef.current = props

  const m = useRef({
    doc: null as PdfDoc | null,
    page: null as any,
    pw: 1,
    ph: 1,
    W: 0,
    H: 0,
    s: 1,
    tx: 0,
    ty: 0,
    sFit: 1,
    sMin: 0.5,
    sMax: 60,
    base: { s: 1, tx: 0, ty: 0, cx: 0, cy: 0, cur: 0 },
    gen: 0,
    task: null as any,
    timer: 0,
    raf: 0,
    pointers: new Map<number, PointerInfo>(),
    pinch: null as null | { d: number; cx: number; cy: number },
    tap: null as null | { x: number; y: number; t: number; pinId: string | null; moved: boolean },
    ready: false,
    longTimer: 0,
  })

  /** Ekrandaki durumu (CSS dönüşümü + pim konumları) günceller. Çok ucuz; her harekette çalışır. */
  const applyView = useCallback(() => {
    const M = m.current
    const cur = canvases.current[M.base.cur]
    if (cur) {
      const k = M.s / M.base.s
      const a = M.tx - k * M.base.tx - M.base.cx * (1 - k)
      const b = M.ty - k * M.base.ty - M.base.cy * (1 - k)
      cur.style.transform = `translate(${a}px,${b}px) scale(${k})`
    }
    const layer = pinsLayer.current
    if (layer) {
      for (const el of Array.from(layer.children) as HTMLElement[]) {
        const x = parseFloat(el.dataset.x ?? '0')
        const y = parseFloat(el.dataset.y ?? '0')
        el.style.transform = `translate(${M.tx + x * M.pw * M.s}px,${M.ty + y * M.ph * M.s}px) translate(-50%,-50%)`
      }
    }
  }, [])

  /** Yeni ölçekte, yalnızca görünen bölgeyi keskin olarak yeniden çizer. */
  const render = useCallback(async () => {
    const M = m.current
    if (!M.page || !M.W || !M.H) return
    const gen = ++M.gen
    try {
      M.task?.cancel?.()
    } catch {
      /* yok say */
    }
    const mx = M.W * MARGIN
    const my = M.H * MARGIN
    const cw = M.W + 2 * mx
    const ch = M.H + 2 * my
    let dpr = Math.min(window.devicePixelRatio || 1, 2.5)
    if (cw * ch * dpr * dpr > MAX_PIXELS) dpr = Math.sqrt(MAX_PIXELS / (cw * ch))
    const back = 1 - M.base.cur
    const cv = canvases.current[back]
    if (!cv) return
    cv.width = Math.round(cw * dpr)
    cv.height = Math.round(ch * dpr)
    cv.style.width = `${cw}px`
    cv.style.height = `${ch}px`
    cv.style.left = `${-mx}px`
    cv.style.top = `${-my}px`
    const ctx = cv.getContext('2d')
    if (!ctx) return
    const { s, tx, ty } = M
    const viewport = M.page.getViewport({ scale: s * dpr })
    setRendering(true)
    const task = M.page.render({
      canvasContext: ctx,
      viewport,
      transform: [1, 0, 0, 1, (tx + mx) * dpr, (ty + my) * dpr],
      background: '#ffffff',
    })
    M.task = task
    try {
      await task.promise
    } catch (e: any) {
      if (e?.name === 'RenderingCancelledException') return
      if (gen === M.gen) {
        setRendering(false)
        setErrorText('Bu bölge çizilemedi. Biraz uzaklaştırıp tekrar dene.')
      }
      return
    }
    if (gen !== M.gen) return
    const old = canvases.current[M.base.cur]
    cv.style.display = 'block'
    cv.style.transform = 'none'
    if (old) old.style.display = 'none'
    M.base = { s, tx, ty, cx: -mx, cy: -my, cur: back }
    applyView()
    setRendering(false)
    setZoomLabel(`${Math.round((s / M.sFit) * 100)}%`)
  }, [applyView])

  /** Görünüm değişti: ekranı hemen güncelle, keskin çizimi kısa bir beklemeden sonra yap. */
  const touchView = useCallback(() => {
    const M = m.current
    M.gen++
    try {
      M.task?.cancel?.()
    } catch {
      /* yok say */
    }
    window.clearTimeout(M.timer)
    setZoomLabel(`${Math.round((M.s / M.sFit) * 100)}%`)
    setRendering(true)
    M.timer = window.setTimeout(() => void render(), 140)
    if (!M.raf) {
      M.raf = requestAnimationFrame(() => {
        M.raf = 0
        applyView()
      })
    }
  }, [applyView, render])

  const clampView = useCallback(() => {
    const M = m.current
    M.s = Math.min(M.sMax, Math.max(M.sMin, M.s))
    const keep = 60
    const w = M.pw * M.s
    const h = M.ph * M.s
    M.tx = Math.min(M.W - keep, Math.max(keep - w, M.tx))
    M.ty = Math.min(M.H - keep, Math.max(keep - h, M.ty))
  }, [])

  const fitView = useCallback(() => {
    const M = m.current
    if (!M.W || !M.H) return
    M.sFit = Math.min(M.W / M.pw, M.H / M.ph) * 0.98
    M.sMin = M.sFit * 0.5
    M.sMax = M.sFit * MAX_ZOOM_FACTOR
    M.s = M.sFit
    M.tx = (M.W - M.pw * M.s) / 2
    M.ty = (M.H - M.ph * M.s) / 2
  }, [])

  const zoomAt = useCallback(
    (factor: number, cx: number, cy: number) => {
      const M = m.current
      const px = (cx - M.tx) / M.s
      const py = (cy - M.ty) / M.s
      M.s = Math.min(M.sMax, Math.max(M.sMin, M.s * factor))
      M.tx = cx - px * M.s
      M.ty = cy - py * M.s
      clampView()
      touchView()
    },
    [clampView, touchView],
  )

  useImperativeHandle(
    ref,
    () => ({
      focus(x, y) {
        const M = m.current
        M.s = Math.min(M.sMax, Math.max(M.s, M.sFit * 6))
        M.tx = M.W / 2 - x * M.pw * M.s
        M.ty = M.H / 2 - y * M.ph * M.s
        clampView()
        touchView()
      },
      fit() {
        fitView()
        touchView()
      },
    }),
    [clampView, fitView, touchView],
  )

  /* PDF'i yükle */
  useEffect(() => {
    let cancelled = false
    const M = m.current
    M.ready = false
    setStatus('loading')
    ;(async () => {
      try {
        let blob = (await db.files.get(props.sheet.id))?.blob ?? null
        if (!blob) {
          setErrorText('')
          blob = await fetchSheetFile(props.sheet)
        }
        if (!blob) throw new Error('Pafta bu cihazda yok ve buluttan indirilemedi. İnternete bağlanıp tekrar dene.')
        const doc = await openPdfBlob(blob)
        if (cancelled) {
          void doc.destroy()
          return
        }
        const page = await doc.getPage(1)
        const vp = page.getViewport({ scale: 1 })
        M.doc = doc
        M.page = page
        M.pw = vp.width
        M.ph = vp.height
        M.ready = true
        const el = wrap.current
        if (el) {
          M.W = el.clientWidth
          M.H = el.clientHeight
        }
        fitView()
        const f = propsRef.current.initialFocus
        if (f) {
          M.s = M.sFit * 5
          M.tx = M.W / 2 - f.x * M.pw * M.s
          M.ty = M.H / 2 - f.y * M.ph * M.s
          clampView()
        }
        setStatus('ready')
        await render()
      } catch (e: any) {
        if (!cancelled) {
          setErrorText(e?.message || 'PDF açılamadı.')
          setStatus('error')
        }
      }
    })()
    return () => {
      cancelled = true
      window.clearTimeout(M.timer)
      try {
        M.task?.cancel?.()
      } catch {
        /* yok say */
      }
      void M.doc?.destroy()
      M.doc = null
      M.page = null
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.sheet.id])

  /* Boyut değişince (ekran dönmesi vb.) */
  useEffect(() => {
    const el = wrap.current
    if (!el) return
    const ro = new ResizeObserver(() => {
      const M = m.current
      const W = el.clientWidth
      const H = el.clientHeight
      if (!W || !H) return
      const first = !M.W
      M.W = W
      M.H = H
      if (!M.ready) return
      if (first) fitView()
      else {
        const prevFit = M.sFit
        const ratio = M.s / prevFit
        M.sFit = Math.min(W / M.pw, H / M.ph) * 0.98
        M.sMin = M.sFit * 0.5
        M.sMax = M.sFit * MAX_ZOOM_FACTOR
        M.s = M.sFit * ratio
        clampView()
      }
      touchView()
    })
    ro.observe(el)
    return () => ro.disconnect()
  }, [clampView, fitView, touchView])

  /* Tekerlek ile yakınlaştırma (masaüstü / dokunmatik yüzey) */
  useEffect(() => {
    const el = wrap.current
    if (!el) return
    const onWheel = (e: WheelEvent) => {
      if (!m.current.ready) return
      e.preventDefault()
      const r = el.getBoundingClientRect()
      const k = e.ctrlKey ? 0.01 : 0.0018
      zoomAt(Math.exp(-e.deltaY * k), e.clientX - r.left, e.clientY - r.top)
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [zoomAt])

  /* Pim konumlarını, pim listesi değişince yeniden uygula */
  useEffect(() => {
    applyView()
  }, [props.pins, props.selectedId, applyView, status])

  /* ---------- Parmak / fare hareketleri ---------- */
  const rel = (e: React.PointerEvent) => {
    const r = wrap.current!.getBoundingClientRect()
    return { x: e.clientX - r.left, y: e.clientY - r.top }
  }

  const onPointerDown = (e: React.PointerEvent) => {
    const M = m.current
    if (!M.ready) return
    const p = rel(e)
    try {
      wrap.current?.setPointerCapture(e.pointerId)
    } catch {
      /* yok say */
    }
    M.pointers.set(e.pointerId, p)
    if (M.pointers.size === 1) {
      const pinEl = (e.target as HTMLElement).closest('[data-pin-id]') as HTMLElement | null
      M.tap = { x: p.x, y: p.y, t: performance.now(), pinId: pinEl?.dataset.pinId ?? null, moved: false }
      // Uzun basış: pim ekleme modunu açmadan doğrudan pim koy
      window.clearTimeout(M.longTimer)
      if (!pinEl)
        M.longTimer = window.setTimeout(() => {
          const tap = M.tap
          if (!tap || tap.moved || M.pointers.size !== 1) return
          M.tap = null
          // Hareket bitti say: üstte açılan panel parmağın kalkışını yutabilir
          M.pointers.clear()
          M.pinch = null
          const x = (tap.x - M.tx) / (M.pw * M.s)
          const y = (tap.y - M.ty) / (M.ph * M.s)
          if (x >= 0 && x <= 1 && y >= 0 && y <= 1) {
            try {
              navigator.vibrate?.(30)
            } catch {
              /* yok say */
            }
            propsRef.current.onAddPin(x, y)
          }
        }, 550)
    } else {
      window.clearTimeout(M.longTimer)
      M.tap = null
      const [a, b] = [...M.pointers.values()]
      M.pinch = { d: Math.hypot(a.x - b.x, a.y - b.y) || 1, cx: (a.x + b.x) / 2, cy: (a.y + b.y) / 2 }
    }
  }

  const onPointerMove = (e: React.PointerEvent) => {
    const M = m.current
    const prev = M.pointers.get(e.pointerId)
    if (!prev || !M.ready) return
    const p = rel(e)
    M.pointers.set(e.pointerId, p)
    if (M.pointers.size === 1) {
      if (M.tap && !M.tap.moved && Math.hypot(p.x - M.tap.x, p.y - M.tap.y) > 8) {
        M.tap.moved = true
        window.clearTimeout(M.longTimer)
      }
      if (!M.tap || M.tap.moved) {
        M.tx += p.x - prev.x
        M.ty += p.y - prev.y
        clampView()
        touchView()
      }
    } else if (M.pointers.size >= 2 && M.pinch) {
      const [a, b] = [...M.pointers.values()]
      const d = Math.hypot(a.x - b.x, a.y - b.y) || 1
      const cx = (a.x + b.x) / 2
      const cy = (a.y + b.y) / 2
      const px = (M.pinch.cx - M.tx) / M.s
      const py = (M.pinch.cy - M.ty) / M.s
      M.s = Math.min(M.sMax, Math.max(M.sMin, M.s * (d / M.pinch.d)))
      M.tx = cx - px * M.s
      M.ty = cy - py * M.s
      M.pinch = { d, cx, cy }
      clampView()
      touchView()
    }
  }

  const endPointer = (e: React.PointerEvent, cancelled: boolean) => {
    const M = m.current
    if (!M.pointers.has(e.pointerId)) return
    window.clearTimeout(M.longTimer)
    const p = rel(e)
    M.pointers.delete(e.pointerId)
    if (M.pointers.size < 2) M.pinch = null
    const tap = M.tap
    if (M.pointers.size === 0 && tap && !tap.moved && !cancelled && performance.now() - tap.t < 700) {
      M.tap = null
      const pr = propsRef.current
      if (tap.pinId) pr.onPinTap(tap.pinId)
      else if (pr.addMode) {
        const x = (p.x - M.tx) / (M.pw * M.s)
        const y = (p.y - M.ty) / (M.ph * M.s)
        if (x >= 0 && x <= 1 && y >= 0 && y <= 1) pr.onAddPin(x, y)
      }
    } else if (M.pointers.size === 0) {
      M.tap = null
    }
  }

  const onDoubleClick = (e: React.MouseEvent) => {
    if (!m.current.ready) return
    const r = wrap.current!.getBoundingClientRect()
    zoomAt(2.5, e.clientX - r.left, e.clientY - r.top)
  }

  const zoomButton = (f: number) => {
    const M = m.current
    zoomAt(f, M.W / 2, M.H / 2)
  }

  return (
    <div
      ref={wrap}
      className={`viewer${props.addMode ? ' add-mode' : ''}`}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={(e) => endPointer(e, false)}
      onPointerCancel={(e) => endPointer(e, true)}
      onLostPointerCapture={(e) => endPointer(e, true)}
      onDoubleClick={onDoubleClick}
      onContextMenu={(e) => e.preventDefault()}
      data-testid="viewer"
    >
      <canvas ref={(el) => { canvases.current[0] = el }} className="viewer-canvas" style={{ display: 'none' }} />
      <canvas ref={(el) => { canvases.current[1] = el }} className="viewer-canvas" style={{ display: 'none' }} />
      <div className="pins-layer" ref={pinsLayer}>
        {props.pins.map((p) => (
          <div
            key={p.id}
            data-pin-id={p.id}
            data-x={p.x}
            data-y={p.y}
            className={`pin st-${p.status}${p.id === props.selectedId ? ' sel' : ''}`}
          >
            <span>{p.pin_no}</span>
          </div>
        ))}
      </div>
      {status === 'loading' && <div className="viewer-msg">Pafta açılıyor…</div>}
      {status === 'error' && <div className="viewer-msg err">{errorText}</div>}
      {status === 'ready' && (
        <>
          <div className="zoom-tools" onPointerDown={(e) => e.stopPropagation()}>
            <button aria-label="Yakınlaştır" onClick={() => zoomButton(1.8)}>
              +
            </button>
            <button aria-label="Uzaklaştır" onClick={() => zoomButton(1 / 1.8)}>
              −
            </button>
            <button
              aria-label="Sığdır"
              onClick={() => {
                fitView()
                touchView()
              }}
            >
              ⤢
            </button>
          </div>
          <div className="zoom-label" data-testid="zoom-label">
            {rendering ? 'çiziliyor…' : zoomLabel}
          </div>
          {errorText && (
            <div className="viewer-toast" onClick={() => setErrorText('')}>
              {errorText}
            </div>
          )}
        </>
      )}
    </div>
  )
})
