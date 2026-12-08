import { useLiveQuery } from 'dexie-react-hooks'
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { db, patch, type Doc } from './db'
import { loadPref, savePref } from './data'
import { BottomSheet, getDocBlob, lastPage, touchRecent } from './Files'
import { openPdfBlob, type PdfDoc } from './pdf'
import { Icon } from './Icon'
import { shareOrDownload } from './Report'
import { useCanEdit } from './sync'

interface Size {
  w: number
  h: number
}
/** Sayfaya oransal (0–1) dikdörtgen */
interface Rect {
  l: number
  t: number
  w: number
  h: number
}
interface Hit {
  page: number
  rects: Rect[]
}
interface PageText {
  str: string
  items: { s: number; e: number; r: Rect }[]
}

const GAP = 12
const PAD = 12
const MIN_ZOOM = 0.5
const MAX_ZOOM = 5

export function ReaderScreen({ docId, page: startPage }: { docId: string; page: number | null }) {
  const doc = useLiveQuery(() => db.docs.get(docId), [docId])
  const canEdit = useCanEdit(doc?.owner_id, 'dosya', doc?.project_id)
  const [pdf, setPdf] = useState<PdfDoc | null>(null)
  const [err, setErr] = useState('')
  const [sizes, setSizes] = useState<Size[]>([])
  const [zoom, setZoom] = useState(1)
  const [boxW, setBoxW] = useState(0)
  const [cur, setCur] = useState(1)
  const [sheet, setSheet] = useState<'goto' | 'marks' | null>(null)
  const [searchOpen, setSearchOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [hits, setHits] = useState<Hit[]>([])
  const [hitIdx, setHitIdx] = useState(0)
  const [searching, setSearching] = useState<string | null>(null)
  const scroller = useRef<HTMLDivElement>(null)
  const texts = useRef(new Map<number, PageText>())
  const searchToken = useRef(0)
  const restored = useRef(false)
  const [, bump] = useState(0)

  /* Belgeyi aç */
  useEffect(() => {
    if (!doc) return
    // Okuyucu yalnızca dosya içindir; not ve bağlantı kendi klasöründe açılır
    if (doc.kind !== 'file') {
      location.replace(`#/d/${doc.project_id}${doc.folder_id ? '/' + doc.folder_id : ''}`)
      return
    }
    let live = true
    let opened: PdfDoc | null = null
    setErr('')
    void (async () => {
      const blob = await getDocBlob(doc)
      if (!live) return
      if (!blob) return setErr(navigator.onLine ? 'Dosya buluttan alınamadı.' : 'Bu dosya cihazda yok. İnternete bağlanınca açılabilir.')
      try {
        opened = await openPdfBlob(blob)
      } catch (e) {
        const name = (e as { name?: string })?.name
        return live && setErr(name === 'PasswordException' ? 'Bu PDF şifreli; şifresiz bir kopyasını yükle.' : 'PDF açılamadı. Dosya bozuk olabilir.')
      }
      if (!live) return void opened.destroy()
      const p1 = (await opened.getPage(1)).getViewport({ scale: 1 })
      const n = opened.numPages
      const list: Size[] = Array.from({ length: n }, () => ({ w: p1.width, h: p1.height }))
      setSizes(list)
      setPdf(opened)
      if (doc.page_count !== n && canEdit) void patch<Doc>('docs', doc.id, { page_count: n })
      // Diğer sayfaların gerçek boyutları (farklı boyutlu sayfalar olabilir)
      let changed = false
      for (let i = 2; i <= n && live; i++) {
        const vp = (await opened.getPage(i)).getViewport({ scale: 1 })
        if (Math.abs(vp.width - list[i - 1].w) > 0.5 || Math.abs(vp.height - list[i - 1].h) > 0.5) {
          list[i - 1] = { w: vp.width, h: vp.height }
          changed = true
        }
        if (changed && (i % 40 === 0 || i === n)) {
          changed = false
          setSizes([...list])
        }
      }
    })()
    return () => {
      live = false
      opened?.destroy()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [doc?.id])

  /* Kutu genişliği */
  useEffect(() => {
    const el = scroller.current
    if (!el) return
    const ro = new ResizeObserver(() => setBoxW(el.clientWidth))
    ro.observe(el)
    setBoxW(el.clientWidth)
    return () => ro.disconnect()
  }, [pdf])

  /* Yerleşim: her sayfanın genişliği, yüksekliği ve üst konumu */
  const fitW = Math.max(200, Math.min(boxW - PAD * 2, 1100))
  const layout = useMemo(() => {
    const out: { top: number; w: number; h: number }[] = []
    let y = PAD
    const maxW = Math.max(...sizes.map((s) => s.w), 1)
    for (const s of sizes) {
      const w = fitW * zoom * (s.w / maxW)
      const h = (w * s.h) / s.w
      out.push({ top: y, w, h })
      y += h + GAP
    }
    return { pages: out, total: y + PAD, width: fitW * zoom + PAD * 2 }
  }, [sizes, fitW, zoom])

  const goTo = useCallback(
    (n: number, frac = 0) => {
      const el = scroller.current
      const p = layout.pages[n - 1]
      if (!el || !p) return
      el.scrollTop = Math.max(0, p.top + p.h * frac - (frac ? el.clientHeight * 0.3 : 0) - 4)
      setCur(n)
    },
    [layout],
  )

  /* İlk açılış: kaldığın sayfaya git */
  useEffect(() => {
    if (!pdf || restored.current || !layout.pages.length || !boxW) return
    restored.current = true
    const target = startPage ?? lastPage(docId)
    if (target > 1 && target <= layout.pages.length) requestAnimationFrame(() => goTo(target))
  }, [pdf, layout, goTo, startPage, docId, boxW])

  /* Kaydırınca geçerli sayfa + kaldığın yeri sakla */
  const onScroll = () => {
    const el = scroller.current
    if (!el || !layout.pages.length) return
    const mid = el.scrollTop + el.clientHeight * 0.35
    let lo = 0
    let hi = layout.pages.length - 1
    while (lo < hi) {
      const m = (lo + hi + 1) >> 1
      if (layout.pages[m].top <= mid) lo = m
      else hi = m - 1
    }
    if (lo + 1 !== cur) setCur(lo + 1)
  }
  useEffect(() => {
    if (!pdf) return
    const t = window.setTimeout(() => touchRecent(docId, cur), 600)
    return () => window.clearTimeout(t)
  }, [cur, pdf, docId])

  /* Yakınlaştırma: ekrandaki yeri koruyarak */
  const setZoomKeep = useCallback((z: number) => {
    const el = scroller.current
    const nz = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, Math.round(z * 100) / 100))
    if (!el) return setZoom(nz)
    const ry = (el.scrollTop + el.clientHeight / 2) / Math.max(1, el.scrollHeight)
    const rx = (el.scrollLeft + el.clientWidth / 2) / Math.max(1, el.scrollWidth)
    setZoom(nz)
    requestAnimationFrame(() => {
      el.scrollTop = ry * el.scrollHeight - el.clientHeight / 2
      el.scrollLeft = rx * el.scrollWidth - el.clientWidth / 2
    })
  }, [])

  /* İki parmakla yakınlaştırma */
  const pinch = useRef<{ d0: number; z0: number; pts: Map<number, { x: number; y: number }> }>({ d0: 0, z0: 1, pts: new Map() })
  const [pinchScale, setPinchScale] = useState(1)
  const dist = () => {
    const [a, b] = [...pinch.current.pts.values()]
    return Math.hypot(a.x - b.x, a.y - b.y)
  }
  const onPointerDown = (e: React.PointerEvent) => {
    if (e.pointerType !== 'touch') return
    pinch.current.pts.set(e.pointerId, { x: e.clientX, y: e.clientY })
    if (pinch.current.pts.size === 2) {
      pinch.current.d0 = dist()
      pinch.current.z0 = zoom
    }
  }
  const onPointerMove = (e: React.PointerEvent) => {
    if (!pinch.current.pts.has(e.pointerId)) return
    pinch.current.pts.set(e.pointerId, { x: e.clientX, y: e.clientY })
    if (pinch.current.pts.size === 2 && pinch.current.d0 > 0) {
      const s = dist() / pinch.current.d0
      setPinchScale(Math.min(MAX_ZOOM / zoom, Math.max(MIN_ZOOM / zoom, s)))
    }
  }
  const onPointerUp = (e: React.PointerEvent) => {
    if (!pinch.current.pts.has(e.pointerId)) return
    pinch.current.pts.delete(e.pointerId)
    if (pinch.current.pts.size < 2 && pinchScale !== 1) {
      const z = pinch.current.z0 * pinchScale
      setPinchScale(1)
      pinch.current.d0 = 0
      setZoomKeep(z)
    }
  }
  const onWheel = (e: React.WheelEvent) => {
    if (!e.ctrlKey) return
    e.preventDefault()
    setZoomKeep(zoom * (e.deltaY < 0 ? 1.15 : 1 / 1.15))
  }

  /* Metin (arama için) */
  const pageText = useCallback(
    async (n: number): Promise<PageText> => {
      const c = texts.current.get(n)
      if (c) return c
      const page = await pdf!.getPage(n)
      const vp = page.getViewport({ scale: 1 })
      const tc = await page.getTextContent()
      let str = ''
      const items: PageText['items'] = []
      for (const it of tc.items) {
        if (!('str' in it)) continue
        const s = str.length
        str += it.str
        const tr = pdfjs.Util.transform(vp.transform, it.transform)
        const fh = Math.hypot(tr[2], tr[3]) || 8
        items.push({ s, e: str.length, r: { l: tr[4] / vp.width, t: (tr[5] - fh) / vp.height, w: (it.width * vp.scale) / vp.width, h: (fh * 1.15) / vp.height } })
        if (it.hasEOL) str += ' '
      }
      const out = { str: str.toLocaleLowerCase('tr'), items }
      texts.current.set(n, out)
      return out
    },
    [pdf],
  )

  const runSearch = async (q: string) => {
    const token = ++searchToken.current
    const needle = q.trim().toLocaleLowerCase('tr')
    setHits([])
    setHitIdx(0)
    if (!pdf || needle.length < 2) return setSearching(null)
    const found: Hit[] = []
    let jumped = false
    for (let n = 1; n <= pdf.numPages; n++) {
      if (token !== searchToken.current) return
      if (n % 10 === 1) setSearching(`Aranıyor… ${n}/${pdf.numPages}`)
      let t: PageText
      try {
        t = await pageText(n)
      } catch {
        continue
      }
      let from = 0
      for (;;) {
        const at = t.str.indexOf(needle, from)
        if (at < 0) break
        const end = at + needle.length
        const rects: Rect[] = []
        for (const it of t.items) {
          if (it.e <= at || it.s >= end) continue
          const len = Math.max(1, it.e - it.s)
          const a = Math.max(at, it.s) - it.s
          const b = Math.min(end, it.e) - it.s
          rects.push({ l: it.r.l + (it.r.w * a) / len, t: it.r.t, w: (it.r.w * (b - a)) / len, h: it.r.h })
        }
        found.push({ page: n, rects })
        from = end
      }
      if (found.length && (!jumped || n % 10 === 0)) {
        setHits([...found])
        if (!jumped) {
          jumped = true
          const first = found[0]
          goTo(first.page, first.rects[0]?.t ?? 0)
        }
      }
    }
    if (token !== searchToken.current) return
    setHits(found)
    setSearching(found.length ? null : 'Bulunamadı')
  }

  const stepHit = (d: number) => {
    if (!hits.length) return
    const i = (hitIdx + d + hits.length) % hits.length
    setHitIdx(i)
    goTo(hits[i].page, hits[i].rects[0]?.t ?? 0)
  }

  /* Yer imleri: düzenleyebiliyorsan bulutta (herkes görür), değilsen bu cihazda */
  const localMarks = loadPref<number[]>(`marks:${docId}`, [])
  const marks = (canEdit ? (doc?.bookmarks ?? []) : localMarks).slice().sort((a, b) => a - b)
  const marked = marks.includes(cur)
  const toggleMark = async () => {
    const next = marked ? marks.filter((m) => m !== cur) : [...marks, cur]
    if (canEdit && doc) await patch<Doc>('docs', doc.id, { bookmarks: next })
    else {
      savePref(`marks:${docId}`, next)
      bump((x) => x + 1)
    }
  }

  if (doc === undefined) return <div className="center-msg">Yükleniyor…</div>
  if (!doc || doc.deleted_at)
    return (
      <div className="center-msg">
        Belge bulunamadı. <a href="#/">Ana ekran</a>
      </div>
    )
  const back = `#/d/${doc.project_id}${doc.folder_id ? `/${doc.folder_id}` : ''}`
  const n = sizes.length
  const range = [cur - 2, cur + 3]

  return (
    <div className="reader" data-testid="reader">
      <header className="topbar">
        <a className="icon-btn" href={back} aria-label="Geri">
          ←
        </a>
        <div className="top-title">
          <small>{n ? `${n} sayfa` : 'PDF'}</small>
          <strong>{doc.name.replace(/\.pdf$/i, '')}</strong>
        </div>
        <button className="icon-btn" onClick={() => setSearchOpen((v) => !v)} aria-label="PDF içinde ara" data-testid="reader-search-toggle">
          <Icon name="search" size={20} />
        </button>
        <button
          className={`icon-btn mark-btn${marked ? ' on' : ''}`}
          onClick={() => void toggleMark()}
          aria-label={marked ? 'Yer imini kaldır' : 'Bu sayfaya yer imi koy'}
          aria-pressed={marked}
          data-testid="reader-mark"
        >
          <svg width="20" height="20" viewBox="0 0 24 24" fill={marked ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="2" aria-hidden="true">
            <path d="M6 3h12v18l-6-4-6 4z" />
          </svg>
        </button>
      </header>

      {searchOpen && (
        <form
          className="reader-search"
          onSubmit={(e) => {
            e.preventDefault()
            void runSearch(query)
          }}
        >
          <input
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Bu belgede ara (ör. yangın kapısı)"
            aria-label="PDF içinde ara"
            enterKeyHint="search"
            data-testid="reader-search"
          />
          <span className="hit-label" data-testid="hit-label">
            {searching ?? (hits.length ? `${hitIdx + 1} / ${hits.length}` : '')}
          </span>
          <button type="button" className="btn small" onClick={() => stepHit(-1)} disabled={!hits.length} aria-label="Önceki sonuç">
            ▲
          </button>
          <button type="button" className="btn small" onClick={() => stepHit(1)} disabled={!hits.length} aria-label="Sonraki sonuç" data-testid="hit-next">
            ▼
          </button>
        </form>
      )}

      <div
        className="reader-scroll"
        ref={scroller}
        onScroll={onScroll}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        onWheel={onWheel}
        onDoubleClick={() => setZoomKeep(zoom > 1.2 ? 1 : 2)}
        data-testid="reader-scroll"
      >
        {err && <div className="viewer-msg err">{err}</div>}
        {!err && !pdf && <div className="viewer-msg">PDF açılıyor…</div>}
        {pdf && (
          <div className="reader-pages" style={{ height: layout.total, width: Math.max(layout.width, boxW), transform: pinchScale !== 1 ? `scale(${pinchScale})` : undefined }}>
            {layout.pages.map((p, i) => (
              <div key={i} className="reader-page" style={{ top: p.top, width: p.w, height: p.h, left: Math.max(PAD, (Math.max(layout.width, boxW) - p.w) / 2) }} data-page={i + 1}>
                {i + 1 >= range[0] && i + 1 <= range[1] && <PageCanvas pdf={pdf} n={i + 1} w={p.w} h={p.h} />}
                {hits.some((h) => h.page === i + 1) && (
                  <div className="hit-layer">
                    {hits.map((h, hi) =>
                      h.page === i + 1
                        ? h.rects.map((r, ri) => (
                            <span
                              key={`${hi}-${ri}`}
                              className={`hit${hi === hitIdx ? ' cur' : ''}`}
                              style={{ left: `${r.l * 100}%`, top: `${r.t * 100}%`, width: `${r.w * 100}%`, height: `${r.h * 100}%` }}
                            />
                          ))
                        : null,
                    )}
                  </div>
                )}
                <span className="page-no">{i + 1}</span>
              </div>
            ))}
          </div>
        )}
      </div>

      {pdf && (
        <div className="reader-bar">
          <button className="btn small" onClick={() => setSheet('goto')} data-testid="reader-page">
            {cur} / {n}
          </button>
          <input type="range" min={1} max={Math.max(1, n)} value={cur} onChange={(e) => goTo(Number(e.target.value))} aria-label="Sayfa" className="grow" />
          <button className="btn small" onClick={() => setZoomKeep(zoom / 1.25)} aria-label="Uzaklaştır">
            −
          </button>
          <button className="btn small" onClick={() => setZoomKeep(zoom * 1.25)} aria-label="Yakınlaştır" data-testid="reader-zoom-in">
            +
          </button>
          <button className="btn small" onClick={() => setSheet('marks')} aria-label="Yer imleri ve seçenekler" data-testid="reader-more">
            ⋯
          </button>
        </div>
      )}

      {sheet === 'goto' && (
        <BottomSheet title="Sayfaya git" onClose={() => setSheet(null)}>
          <form
            onSubmit={(e) => {
              e.preventDefault()
              const v = Number(new FormData(e.currentTarget).get('p'))
              if (v >= 1 && v <= n) {
                goTo(v)
                setSheet(null)
              }
            }}
          >
            <label className="field">
              <span>Sayfa (1–{n})</span>
              <input name="p" type="number" min={1} max={n} defaultValue={cur} autoFocus inputMode="numeric" data-testid="goto-input" />
            </label>
            <button className="btn primary wide">Git</button>
          </form>
        </BottomSheet>
      )}
      {sheet === 'marks' && (
        <BottomSheet title="Yer imleri" onClose={() => setSheet(null)} testid="marks-sheet">
          {marks.length ? (
            <div className="menu-list">
              {marks.map((m) => (
                <button key={m} onClick={() => (goTo(m), setSheet(null))}>
                  ★ Sayfa {m}
                </button>
              ))}
            </div>
          ) : (
            <p className="muted small-text">Henüz yer imi yok. Üstteki işaret simgesiyle bulunduğun sayfayı işaretle.</p>
          )}
          {!canEdit && marks.length > 0 && <p className="muted small-text">Bu yer imleri yalnızca bu cihazda tutulur.</p>}
          <div className="menu-list">
            <button
              onClick={async () => {
                const b = await getDocBlob(doc)
                if (b) await shareOrDownload(new File([b], doc.name, { type: 'application/pdf' }))
              }}
            >
              Paylaş / indir
            </button>
          </div>
        </BottomSheet>
      )}
    </div>
  )
}

/** Tek sayfayı ekran genişliğinde, net çizer */
function PageCanvas({ pdf, n, w, h }: { pdf: PdfDoc; n: number; w: number; h: number }) {
  const ref = useRef<HTMLCanvasElement>(null)
  const [done, setDone] = useState(false)
  useEffect(() => {
    let task: ReturnType<pdfjs.PDFPageProxy['render']> | null = null
    let live = true
    const t = window.setTimeout(async () => {
      try {
        const page = await pdf.getPage(n)
        if (!live || !ref.current) return
        const vp1 = page.getViewport({ scale: 1 })
        const dpr = Math.min(window.devicePixelRatio || 1, 2)
        let scale = (w / vp1.width) * dpr
        const maxPx = 12_000_000
        if (vp1.width * vp1.height * scale * scale > maxPx) scale = Math.sqrt(maxPx / (vp1.width * vp1.height))
        const vp = page.getViewport({ scale })
        const cv = document.createElement('canvas')
        cv.width = Math.ceil(vp.width)
        cv.height = Math.ceil(vp.height)
        const ctx = cv.getContext('2d')
        if (!ctx) return
        task = page.render({ canvasContext: ctx, viewport: vp, background: '#ffffff' })
        await task.promise
        if (!live || !ref.current) return
        const out = ref.current
        out.width = cv.width
        out.height = cv.height
        out.getContext('2d')?.drawImage(cv, 0, 0)
        cv.width = 0
        setDone(true)
      } catch {
        /* iptal edildi ya da sayfa çizilemedi */
      }
    }, 60)
    return () => {
      live = false
      window.clearTimeout(t)
      task?.cancel()
    }
  }, [pdf, n, w, h])
  return <canvas ref={ref} className={`page-canvas${done ? ' ready' : ''}`} style={{ width: '100%', height: '100%' }} />
}
