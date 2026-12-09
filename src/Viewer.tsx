import { forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState } from 'react'
import { db, type Pin, type Sheet } from './db'
import { openPdfBlob, type PdfDoc } from './pdf'
import type { MarkKind, Markup } from './db'
import { STAMPS, arrowHead, dashArray, bbox, cloudPath, textWidth, type ShapeData } from './shapes'
import { fetchSheetFile } from './sync'
import { askText } from './Ask'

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
  /** Görünen çizimler */
  markups?: Markup[]
  /** Çizim aracı açıksa tek parmak kaydırmaz, çizer */
  tool?: DrawTool | null
  onMarkDone?: (m: { kind: MarkKind; pts: number[]; text?: string; size?: number }) => void
  onErase?: (id: string) => void
  selectedMarkId?: string | null
  onSelectMark?: (id: string | null) => void
  onMoveMark?: (id: string, pts: number[]) => void
  /** PDF'in kendi (CAD) katmanları: id -> görünür mü */
  pdfVisibility?: Record<string, boolean>
  onPdfLayers?: (layers: PdfLayer[]) => void
}

export interface DrawTool {
  kind: MarkKind | 'eraser' | 'select'
  color: string
  width: number
  /** damga aracı için seçili damga metni */
  stamp?: string
  /** çizgi tipi */
  dash?: 'solid' | 'dash' | 'dot'
}
export interface PdfLayer {
  id: string
  name: string
  visible: boolean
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

/* ---------- Çizimlerin SVG karşılığı (sayfa birimlerinde) ---------- */
type ShapeProps = { m: ShapeData & { id?: string }; pw: number; ph: number; hit?: boolean; selected?: boolean }

function Shape({ m, pw, ph, hit, selected }: ShapeProps) {
  const P = m.pts.map((v, i) => (i % 2 === 0 ? v * pw : v * ph))
  const fs = (m.size ?? 0.01) * pw
  const da = dashArray(m.dash, m.width)?.join(' ')
  const base = {
    stroke: m.color,
    strokeWidth: m.width,
    fill: 'none',
    vectorEffect: 'non-scaling-stroke' as const,
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const,
    strokeDasharray: da,
  }
  const draw = (c: typeof base & { pointerEvents?: 'stroke' | 'all' }, ghost = false) => {
    const pe = c.pointerEvents
    switch (m.kind) {
      case 'pen':
      case 'area': {
        const pts = []
        for (let i = 0; i + 1 < P.length; i += 2) pts.push(`${P[i]},${P[i + 1]}`)
        return m.kind === 'area' ? (
          <polygon points={pts.join(' ')} {...c} fill={ghost ? 'transparent' : m.color} fillOpacity={ghost ? 1 : 0.28} pointerEvents={pe ? 'all' : undefined} />
        ) : (
          <polyline points={pts.join(' ')} {...c} />
        )
      }
      case 'line':
      case 'arrow': {
        const hd = arrowHead(P[0], P[1], P[2], P[3], fs)
        return (
          <g>
            <line x1={P[0]} y1={P[1]} x2={P[2]} y2={P[3]} {...c} />
            {m.kind === 'arrow' && <polyline points={hd.map((q) => q.join(',')).join(' ')} {...c} strokeDasharray={undefined} />}
          </g>
        )
      }
      case 'rect':
        return <rect x={Math.min(P[0], P[2])} y={Math.min(P[1], P[3])} width={Math.abs(P[2] - P[0])} height={Math.abs(P[3] - P[1])} {...c} />
      case 'ellipse':
        return <ellipse cx={(P[0] + P[2]) / 2} cy={(P[1] + P[3]) / 2} rx={Math.abs(P[2] - P[0]) / 2} ry={Math.abs(P[3] - P[1]) / 2} {...c} />
      case 'cloud': {
        const r = Math.max(fs * 0.4, Math.min(Math.abs(P[2] - P[0]), Math.abs(P[3] - P[1])) / 6)
        return <path d={cloudPath(P[0], P[1], P[2], P[3], r)} {...c} />
      }
      case 'stamp': {
        const tw = textWidth(m.text ?? '', fs) + fs
        return (
          <g pointerEvents={pe ? 'all' : undefined}>
            <rect
              x={P[0] - tw / 2}
              y={P[1] - fs * 0.8}
              width={tw}
              height={fs * 1.6}
              rx={fs * 0.25}
              fill={ghost ? 'transparent' : 'rgba(255,255,255,0.9)'}
              stroke={ghost ? 'transparent' : m.color}
              strokeWidth={fs * 0.12}
            />
            {!ghost && (
              <text x={P[0]} y={P[1] + fs * 0.05} fontSize={fs} fill={m.color} fontWeight={800} fontFamily="system-ui, sans-serif" textAnchor="middle" dominantBaseline="middle">
                {m.text}
              </text>
            )}
          </g>
        )
      }
      default:
        return (
          <text
            x={P[0]}
            y={P[1]}
            fontSize={fs}
            fill={ghost ? 'transparent' : m.color}
            fontWeight={700}
            fontFamily="system-ui, sans-serif"
            stroke={ghost ? 'transparent' : '#fff'}
            strokeWidth={fs * 0.18}
            paintOrder="stroke"
            dominantBaseline="middle"
            pointerEvents={pe ? 'all' : undefined}
          >
            {m.text}
          </text>
        )
    }
  }
  const sel = selected ? bbox(m, pw, ph) : null
  const pad = fs * 0.4
  if (!hit && !sel) return draw(base)
  return (
    <g data-mk-id={hit ? m.id : undefined} className={hit ? 'mk-hit' : undefined}>
      {draw(base)}
      {hit && draw({ ...base, stroke: 'transparent', strokeWidth: 26, pointerEvents: 'stroke' }, true)}
      {sel && (
        <rect
          x={sel[0] - pad}
          y={sel[1] - pad}
          width={sel[2] + 2 * pad}
          height={sel[3] + 2 * pad}
          fill="rgba(29,78,216,0.06)"
          stroke="#1d4ed8"
          strokeWidth={2}
          strokeDasharray="6 4"
          vectorEffect="non-scaling-stroke"
          pointerEvents="none"
        />
      )}
    </g>
  )
}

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
    occ: null as any,
    draw: null as null | { kind: MarkKind; pts: number[]; moved: boolean },
    drag: null as null | { id: string; x: number; y: number; orig: number[]; moved: boolean },
  })
  const svgRef = useRef<SVGSVGElement>(null)
  const [pageSize, setPageSize] = useState<{ pw: number; ph: number } | null>(null)
  const [draft, setDraft] = useState<{ kind: MarkKind; pts: number[] } | null>(null)
  const [dragPts, setDragPtsState] = useState<{ id: string; pts: number[] } | null>(null)
  const dragPtsRef = useRef<{ id: string; pts: number[] } | null>(null)
  const setDragPts = (v: { id: string; pts: number[] } | null) => {
    dragPtsRef.current = v
    setDragPtsState(v)
  }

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
    if (svgRef.current) svgRef.current.style.transform = `translate(${M.tx}px,${M.ty}px) scale(${M.s})`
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
      ...(M.occ ? { optionalContentConfigPromise: Promise.resolve(M.occ) } : {}),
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
        // AutoCAD katmanları (PDF optional content)
        try {
          const occ = await doc.getOptionalContentConfig()
          const groups = occ?.getGroups?.() as Record<string, { name: string | null; visible?: boolean }> | null
          if (groups && Object.keys(groups).length) {
            M.occ = occ
            const vis = propsRef.current.pdfVisibility ?? {}
            for (const id of Object.keys(groups)) if (id in vis) occ.setVisibility(id, vis[id])
            propsRef.current.onPdfLayers?.(Object.entries(groups).map(([id, g]) => ({ id, name: g.name || id, visible: occ.isVisible(id) })))
          } else propsRef.current.onPdfLayers?.([])
        } catch {
          propsRef.current.onPdfLayers?.([])
        }
        setPageSize({ pw: vp.width, ph: vp.height })
        M.ready = true
        const el = wrap.current
        if (el) {
          M.W = el.clientWidth
          M.H = el.clientHeight
        }
        fitView()
        const f = propsRef.current.initialFocus
        if (f) {
          M.s = M.sFit * 2.5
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

  /* CAD katmanı aç/kapa: görünürlüğü uygula ve yeniden çiz */
  useEffect(() => {
    const M = m.current
    if (!M.occ || !props.pdfVisibility) return
    for (const [id, v] of Object.entries(props.pdfVisibility)) {
      try {
        M.occ.setVisibility(id, v)
      } catch {
        /* yok say */
      }
    }
    touchView()
  }, [props.pdfVisibility, touchView])

  /* Pim konumlarını, pim listesi değişince yeniden uygula */
  useEffect(() => {
    applyView()
  }, [props.pins, props.selectedId, applyView, status, pageSize, props.markups, draft, dragPts, props.selectedMarkId])

  /* ---------- Parmak / fare hareketleri ---------- */
  const rel = (e: React.PointerEvent) => {
    const r = wrap.current!.getBoundingClientRect()
    return { x: e.clientX - r.left, y: e.clientY - r.top }
  }

  const onPointerDown = (e: React.PointerEvent) => {
    const M = m.current
    if (!M.ready) return
    // Farede yalnızca sol tuş sürükler/basılı tutar; sağ tık ayrı (eksik ekler)
    if (e.pointerType === 'mouse' && e.button !== 0) return
    const p = rel(e)
    try {
      wrap.current?.setPointerCapture(e.pointerId)
    } catch {
      /* yok say */
    }
    M.pointers.set(e.pointerId, p)
    const tool = propsRef.current.tool
    if (tool && M.pointers.size === 1) {
      window.clearTimeout(M.longTimer)
      M.tap = null
      const hitEl = (e.target as Element).closest?.('[data-mk-id]') as Element | null
      const hitId = hitEl?.getAttribute('data-mk-id') ?? null
      const x = (p.x - M.tx) / (M.pw * M.s)
      const y = (p.y - M.ty) / (M.ph * M.s)
      if (tool.kind === 'eraser') {
        if (hitId) propsRef.current.onErase?.(hitId)
        return
      }
      if (tool.kind === 'select') {
        propsRef.current.onSelectMark?.(hitId)
        const mk = hitId ? propsRef.current.markups?.find((q) => q.id === hitId) : null
        if (mk) M.drag = { id: mk.id, x, y, orig: mk.pts, moved: false }
        return
      }
      const kind = tool.kind as MarkKind
      M.draw = { kind, pts: kind === 'pen' || kind === 'area' || kind === 'text' || kind === 'stamp' ? [x, y] : [x, y, x, y], moved: false }
      setDraft(kind === 'text' || kind === 'stamp' ? null : { kind, pts: M.draw.pts })
      return
    }
    if (M.draw || M.drag) {
      // İkinci parmak geldi: çizim/taşıma iptal, yakınlaştırmaya geç
      M.draw = null
      M.drag = null
      setDraft(null)
      setDragPts(null)
    }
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
    if (M.drag && M.pointers.size === 1) {
      const x = (p.x - M.tx) / (M.pw * M.s)
      const y = (p.y - M.ty) / (M.ph * M.s)
      const g = M.drag
      const dx = x - g.x
      const dy = y - g.y
      if (!g.moved && Math.hypot(dx * M.pw * M.s, dy * M.ph * M.s) < 4) return
      g.moved = true
      setDragPts({ id: g.id, pts: g.orig.map((v, i) => (i % 2 === 0 ? v + dx : v + dy)) })
      return
    }
    if (M.draw && M.pointers.size === 1) {
      const x = (p.x - M.tx) / (M.pw * M.s)
      const y = (p.y - M.ty) / (M.ph * M.s)
      const d = M.draw
      if (d.kind === 'pen' || d.kind === 'area') {
        const lx = d.pts[d.pts.length - 2]
        const ly = d.pts[d.pts.length - 1]
        if (Math.hypot((x - lx) * M.pw * M.s, (y - ly) * M.ph * M.s) < 3) return
        d.pts = [...d.pts, x, y]
      } else if (d.kind !== 'text' && d.kind !== 'stamp') d.pts = [d.pts[0], d.pts[1], x, y]
      d.moved = true
      setDraft({ kind: d.kind, pts: d.pts })
      return
    }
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
    if (M.drag) {
      const g = M.drag
      M.drag = null
      const cur = dragPtsRef.current
      setDragPts(null)
      if (!cancelled && g.moved && cur && cur.id === g.id) propsRef.current.onMoveMark?.(g.id, cur.pts)
      return
    }
    if (M.draw) {
      const d = M.draw
      M.draw = null
      setDraft(null)
      if (cancelled) return
      const pr = propsRef.current
      const screen = 1 / (M.pw * M.s) // 1 ekran pikselinin pafta genişliğine oranı
      if (d.kind === 'stamp') {
        pr.onMarkDone?.({ kind: 'stamp', pts: d.pts, text: pr.tool?.stamp ?? STAMPS[0].text, size: 15 * screen })
        return
      }
      if (d.kind === 'text') {
        const size = 16 * screen * ((pr.tool?.width ?? 3) >= 5 ? 1.5 : 1)
        const at = d.pts
        void askText({ title: 'Metin', ok: 'Ekle' }).then((t) => {
          if (t?.trim()) pr.onMarkDone?.({ kind: 'text', pts: at, text: t.trim(), size })
        })
        return
      }
      if (d.kind === 'pen' || d.kind === 'area' ? d.pts.length < (d.kind === 'area' ? 6 : 4) : Math.hypot((d.pts[2] - d.pts[0]) * M.pw * M.s, (d.pts[3] - d.pts[1]) * M.ph * M.s) < 6) return
      pr.onMarkDone?.({ kind: d.kind, pts: d.pts, size: d.kind === 'arrow' || d.kind === 'cloud' ? 16 * screen : undefined })
      return
    }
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
    if (!m.current.ready || propsRef.current.tool) return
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
      className={`viewer${props.addMode ? ' add-mode' : ''}${props.tool ? ' draw-mode' : ''}`}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={(e) => endPointer(e, false)}
      onPointerCancel={(e) => endPointer(e, true)}
      onLostPointerCapture={(e) => endPointer(e, true)}
      onDoubleClick={onDoubleClick}
      onContextMenu={(e) => {
        e.preventDefault()
        // Bilgisayarda sağ tık: tıklanan yere eksik ekle (telefondaki uzun basışın karşılığı)
        const M = m.current
        if (!M.ready || propsRef.current.tool || (e.nativeEvent as PointerEvent).pointerType === 'touch') return
        if ((e.target as HTMLElement).closest('[data-pin-id]')) return
        const r = wrap.current!.getBoundingClientRect()
        const x = (e.clientX - r.left - M.tx) / (M.pw * M.s)
        const y = (e.clientY - r.top - M.ty) / (M.ph * M.s)
        if (x >= 0 && x <= 1 && y >= 0 && y <= 1) propsRef.current.onAddPin(x, y)
      }}
      data-testid="viewer"
    >
      <canvas
        ref={(el) => {
          canvases.current[0] = el
        }}
        className="viewer-canvas"
        style={{ display: 'none' }}
      />
      <canvas
        ref={(el) => {
          canvases.current[1] = el
        }}
        className="viewer-canvas"
        style={{ display: 'none' }}
      />
      {pageSize && (
        <svg
          ref={svgRef}
          className={`marks-layer${props.tool?.kind === 'eraser' || props.tool?.kind === 'select' ? ' erasing' : ''}`}
          width={pageSize.pw}
          height={pageSize.ph}
          viewBox={`0 0 ${pageSize.pw} ${pageSize.ph}`}
          aria-hidden="true"
        >
          {(props.markups ?? []).map((mk) => (
            <Shape
              key={mk.id}
              m={dragPts && dragPts.id === mk.id ? { ...mk, pts: dragPts.pts } : mk}
              pw={pageSize.pw}
              ph={pageSize.ph}
              hit={props.tool?.kind === 'eraser' || props.tool?.kind === 'select'}
              selected={!!props.tool && props.selectedMarkId === mk.id}
            />
          ))}
          {draft && props.tool && props.tool.kind !== 'eraser' && props.tool.kind !== 'select' && (
            <Shape
              m={{ kind: draft.kind, pts: draft.pts, color: props.tool.color, width: props.tool.width, dash: props.tool.dash, size: 16 / (pageSize.pw * m.current.s) }}
              pw={pageSize.pw}
              ph={pageSize.ph}
            />
          )}
        </svg>
      )}
      <div className="pins-layer" ref={pinsLayer}>
        {props.pins.map((p) => (
          <div key={p.id} data-pin-id={p.id} data-x={p.x} data-y={p.y} className={`pin st-${p.status}${p.id === props.selectedId ? ' sel' : ''}`}>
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
