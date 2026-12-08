import { useState } from 'react'
import { alive, db, isOverdue, type Markup, type Pin, type Sheet } from './db'
import { drawOnCanvas } from './shapes'
import { loadPref, type AllData } from './data'
import { applyFilter, filterLabel, type PinFilter } from './filters'
import { openPdfBlob } from './pdf'
import { fetchPhoto, fetchSheetFile } from './sync'
import { fmtDate } from './PinSheet'

/* A4, 150 dpi */
const W = 1240
const H = 1754
const M = 70
const FONT = 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif'
const COLORS: Record<string, [string, string, string]> = {
  kirmizi: ['#b42318', '#ffffff', 'Açık'],
  sari: ['#f2c14e', '#1f2a37', 'Devam'],
  yesil: ['#237a36', '#ffffff', 'Bitti'],
}
const MAX_PINS = 200

interface Ctx {
  pages: HTMLCanvasElement[]
  c: CanvasRenderingContext2D
  y: number
  title: string
}

function newPage(r: Ctx) {
  const cv = document.createElement('canvas')
  cv.width = W
  cv.height = H
  const c = cv.getContext('2d')!
  c.fillStyle = '#ffffff'
  c.fillRect(0, 0, W, H)
  r.pages.push(cv)
  r.c = c
  r.y = M
  if (r.pages.length > 1) {
    text(r, r.title, M, r.y, `600 22px ${FONT}`, '#6b7280')
    r.y += 44
  }
}

function ensure(r: Ctx, h: number) {
  if (r.y + h > H - M - 30) newPage(r)
}

function text(r: Ctx, s: string, x: number, y: number, font: string, color = '#1f2a37', align: CanvasTextAlign = 'left') {
  r.c.font = font
  r.c.fillStyle = color
  r.c.textAlign = align
  r.c.textBaseline = 'top'
  r.c.fillText(s, x, y)
}

function wrap(c: CanvasRenderingContext2D, s: string, maxW: number, font: string, maxLines = 4): string[] {
  c.font = font
  const words = s.split(/\s+/)
  const lines: string[] = []
  let cur = ''
  for (const w of words) {
    const t = cur ? cur + ' ' + w : w
    if (c.measureText(t).width > maxW && cur) {
      lines.push(cur)
      cur = w
      if (lines.length === maxLines) break
    } else cur = t
  }
  if (cur && lines.length < maxLines) lines.push(cur)
  return lines
}

function badge(c: CanvasRenderingContext2D, x: number, y: number, r: number, status: string, label: string) {
  const [bg, fg] = COLORS[status]
  c.beginPath()
  c.arc(x, y, r, 0, Math.PI * 2)
  c.fillStyle = bg
  c.fill()
  c.lineWidth = Math.max(2, r / 6)
  c.strokeStyle = '#ffffff'
  c.stroke()
  c.font = `700 ${Math.round(r * 1.05)}px ${FONT}`
  c.fillStyle = fg
  c.textAlign = 'center'
  c.textBaseline = 'middle'
  c.fillText(label, x, y + 1)
}

async function imageOf(blob: Blob | undefined): Promise<ImageBitmap | null> {
  if (!blob) return null
  try {
    return await createImageBitmap(blob)
  } catch {
    return null
  }
}

async function photoBlob(id: string, owner: string) {
  let f = await db.files.get(id)
  if (!f) {
    await fetchPhoto(id, owner).catch(() => undefined)
    f = await db.files.get(id)
  }
  return f?.blob
}

export interface PlanOpts {
  pdfVis?: Record<string, boolean>
  markups?: Markup[]
  pins?: Pin[]
  pinR?: number
}

/** Paftayı (açık CAD katmanlarıyla) tuvale çizer; üstüne görünür çizimleri ve pimleri ekler. */
export async function renderPlan(sheet: Sheet, maxW: number, maxH: number, o: PlanOpts = {}) {
  let blob = (await db.files.get(sheet.id))?.blob ?? null
  if (!blob) blob = await fetchSheetFile(sheet).catch(() => null)
  if (!blob) return null
  const doc = await openPdfBlob(blob)
  try {
    const page = await doc.getPage(1)
    const vp1 = page.getViewport({ scale: 1 })
    const k = Math.min(maxW / vp1.width, maxH / vp1.height)
    const vp = page.getViewport({ scale: k })
    const cv = document.createElement('canvas')
    cv.width = Math.round(vp.width)
    cv.height = Math.round(vp.height)
    let occ = null
    try {
      occ = await doc.getOptionalContentConfig()
      if (o.pdfVis) for (const [id, v] of Object.entries(o.pdfVis)) occ.setVisibility(id, v)
    } catch {
      occ = null
    }
    const c = cv.getContext('2d')!
    await page.render({ canvasContext: c, viewport: vp, background: '#ffffff', ...(occ ? { optionalContentConfigPromise: Promise.resolve(occ) } : {}) }).promise
    for (const m of o.markups ?? []) drawOnCanvas(c, m, cv.width, cv.height, cv.width / 700)
    for (const p of o.pins ?? []) badge(c, p.x * cv.width, p.y * cv.height, o.pinR ?? Math.max(14, cv.width / 85), p.status, String(p.pin_no))
    return cv
  } finally {
    void doc.destroy()
  }
}

/** Paftanın cihazda kayıtlı görünürlük ayarına göre görünen çizimleri ve CAD ayarını getirir. */
export async function sheetVisibility(sheetId: string) {
  const vis = loadPref<{ pins: boolean; layers: Record<string, boolean>; pdf: Record<string, boolean> }>('vis:' + sheetId, { pins: true, layers: {}, pdf: {} })
  const layers = (await db.mlayers.where('sheet_id').equals(sheetId).filter(alive).toArray()).filter((l) => vis.layers[l.id] !== false)
  const ids = new Set(layers.map((l) => l.id))
  const markups = (await db.markups.where('sheet_id').equals(sheetId).filter(alive).toArray()).filter((m) => ids.has(m.layer_id))
  return { vis, markups }
}

/** Tek paftayı, ekranda göründüğü gibi (açık katmanlar, çizimler, pimler) tek sayfalık PDF yapar. */
export async function buildPlanPdf(sheet: Sheet, title: string, pins: Pin[]): Promise<File> {
  const { vis, markups } = await sheetVisibility(sheet.id)
  const plan = await renderPlan(sheet, 2400, 1700, { pdfVis: vis.pdf, markups, pins: vis.pins ? pins : [] })
  if (!plan) throw new Error('Pafta dosyası bu cihazda yok; internete bağlanıp tekrar dene.')
  const head = 90
  const cv = document.createElement('canvas')
  cv.width = plan.width + 60
  cv.height = plan.height + head + 50
  const c = cv.getContext('2d')!
  c.fillStyle = '#fff'
  c.fillRect(0, 0, cv.width, cv.height)
  c.fillStyle = '#1f2a37'
  c.font = `700 40px ${FONT}`
  c.textBaseline = 'top'
  c.fillText(title, 30, 26)
  c.font = `400 24px ${FONT}`
  c.fillStyle = '#4b5563'
  const now = new Date()
  c.textAlign = 'right'
  c.fillText(`rev ${sheet.revision} · ${now.toLocaleDateString('tr')} · ŞantiyePin`, cv.width - 30, 36)
  c.textAlign = 'left'
  c.drawImage(plan, 30, head)
  c.strokeStyle = '#d6cfbd'
  c.lineWidth = 2
  c.strokeRect(30, head, plan.width, plan.height)
  const { jsPDF } = await import('jspdf')
  const w = cv.width * 0.5
  const h = cv.height * 0.5
  const pdf = new jsPDF({ unit: 'pt', format: [w, h], orientation: w > h ? 'landscape' : 'portrait', compress: true })
  pdf.addImage(cv.toDataURL('image/jpeg', 0.88), 'JPEG', 0, 0, w, h)
  const safe = title
    .replace(/[^\p{L}\p{N}]+/gu, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 60)
  return new File([pdf.output('blob')], `pafta-${safe}-${now.toISOString().slice(0, 10)}.pdf`, { type: 'application/pdf' })
}

export async function buildReport(data: AllData, rootId: string, filter: PinFilter, title: string, onStep: (s: string) => void): Promise<File> {
  const root = data.byId.get(rootId)!
  const ids = data.descendants(rootId)
  const all = data.pins.filter((p) => ids.has(data.pinUnit(p) ?? ''))
  const pins = applyFilter(all, filter).slice(0, MAX_PINS)
  const subName = filter.sub && filter.sub !== 'yok' ? data.subs.get(filter.sub)?.name : undefined
  const place = [data.path(rootId), root.name].filter(Boolean).join(' › ')
  const r: Ctx = { pages: [], c: null as unknown as CanvasRenderingContext2D, y: M, title: `${place} · Eksik raporu` }
  newPage(r)

  /* Başlık */
  text(r, 'Eksik Raporu', M, r.y, `700 54px ${FONT}`)
  r.y += 70
  for (const line of wrap(r.c, place, W - 2 * M, `500 30px ${FONT}`, 2)) {
    text(r, line, M, r.y, `500 30px ${FONT}`, '#374151')
    r.y += 40
  }
  const now = new Date()
  text(
    r,
    `Tarih: ${now.toLocaleDateString('tr')} ${now.toLocaleTimeString('tr', { hour: '2-digit', minute: '2-digit' })} · Süzgeç: ${filterLabel(filter, subName)}`,
    M,
    r.y + 4,
    `400 24px ${FONT}`,
    '#4b5563',
  )
  r.y += 56

  /* Özet kutuları */
  const t = { red: 0, yellow: 0, green: 0, late: 0 }
  for (const p of all) {
    if (p.status === 'kirmizi') t.red++
    else if (p.status === 'sari') t.yellow++
    else t.green++
    if (isOverdue(p)) t.late++
  }
  const checks = (await db.checks.filter(alive).toArray()).filter((c) => ids.has(c.unit_id))
  const boxes: [string, string, string][] = [
    [String(t.red), 'Açık', '#b42318'],
    [String(t.yellow), 'Devam', '#8a6100'],
    [String(t.green), 'Bitti', '#237a36'],
    [String(t.late), 'Gecikmiş', '#b42318'],
    [checks.length ? `${checks.filter((c) => c.status === 'onaylandi').length}/${checks.length}` : '—', 'Test onayı', '#1f2a37'],
  ]
  const bw = (W - 2 * M - 4 * 16) / 5
  boxes.forEach(([v, l, col], i) => {
    const x = M + i * (bw + 16)
    r.c.fillStyle = '#f4f1ea'
    r.c.fillRect(x, r.y, bw, 120)
    text(r, v, x + bw / 2, r.y + 18, `700 44px ${FONT}`, col, 'center')
    text(r, l, x + bw / 2, r.y + 76, `500 22px ${FONT}`, '#4b5563', 'center')
  })
  r.y += 150
  if (applyFilter(all, filter).length > MAX_PINS) {
    text(r, `Not: ilk ${MAX_PINS} eksik raporlandı; daha dar bir süzgeç seçebilirsin.`, M, r.y, `400 22px ${FONT}`, '#b42318')
    r.y += 36
  }

  /* Paftalara göre grupla */
  const bySheet = new Map<string, Pin[]>()
  for (const p of pins) {
    if (!bySheet.has(p.sheet_id)) bySheet.set(p.sheet_id, [])
    bySheet.get(p.sheet_id)!.push(p)
  }
  const sheetIds = [...bySheet.keys()].sort((a, b) => {
    const sa = data.sheetsById.get(a)!
    const sb = data.sheetsById.get(b)!
    return (data.path(sa.unit_id) + data.byId.get(sa.unit_id)?.name + sa.code).localeCompare(data.path(sb.unit_id) + data.byId.get(sb.unit_id)?.name + sb.code, 'tr')
  })
  if (!pins.length) text(r, 'Bu süzgeçte eksik yok.', M, r.y, `400 26px ${FONT}`, '#4b5563')

  let done = 0
  for (const sid of sheetIds) {
    const sheet = data.sheetsById.get(sid)!
    const list = bySheet.get(sid)!.sort((a, b) => a.pin_no - b.pin_no)
    const u = data.byId.get(sheet.unit_id)
    onStep(`${u?.name ?? ''} · ${sheet.code} çiziliyor…`)

    /* Pafta başlığı + plan */
    newPageIfLow(r, 500)
    text(r, `${[data.path(sheet.unit_id), u?.name].filter(Boolean).join(' › ')}`, M, r.y, `700 30px ${FONT}`)
    r.y += 40
    text(r, `Pafta ${sheet.code} · rev ${sheet.revision} · ${list.length} eksik`, M, r.y, `400 22px ${FONT}`, '#4b5563')
    r.y += 40
    const maxPlanH = Math.min(900, H - M - 30 - r.y)
    let plan: HTMLCanvasElement | null = null
    try {
      const { vis, markups } = await sheetVisibility(sheet.id)
      plan = await renderPlan(sheet, W - 2 * M, Math.max(300, maxPlanH), { pdfVis: vis.pdf, markups })
    } catch {
      plan = null
    }
    if (plan) {
      ensure(r, plan.height + 20)
      const x0 = M + (W - 2 * M - plan.width) / 2
      r.c.drawImage(plan, x0, r.y)
      r.c.strokeStyle = '#d6cfbd'
      r.c.lineWidth = 2
      r.c.strokeRect(x0, r.y, plan.width, plan.height)
      for (const p of list) badge(r.c, x0 + p.x * plan.width, r.y + p.y * plan.height, 15, p.status, String(p.pin_no))
      r.y += plan.height + 30
    } else {
      text(r, '(Pafta görüntüsü bu cihazda yok; internete bağlanıp tekrar dene.)', M, r.y, `400 22px ${FONT}`, '#6b7280')
      r.y += 40
    }

    /* Eksik satırları */
    for (const p of list) {
      const after = (p.close_photo_ids ?? []).slice(0, 3)
      const photos = p.photo_ids.slice(0, after.length ? 2 : 3)
      const titleLines = wrap(r.c, p.title || 'Başlıksız', W - 2 * M - 120, `600 28px ${FONT}`, 2)
      const noteLines = p.note ? wrap(r.c, p.note, W - 2 * M - 120, `400 22px ${FONT}`, 3) : []
      const rowH = 24 + titleLines.length * 36 + 34 + noteLines.length * 30 + (photos.length || after.length ? 250 + (after.length ? 30 : 0) : 0) + 20
      ensure(r, rowH)
      const top = r.y
      badge(r.c, M + 30, top + 34, 26, p.status, String(p.pin_no))
      let y = top + 14
      for (const l of titleLines) {
        text(r, l, M + 80, y, `600 28px ${FONT}`)
        y += 36
      }
      const sub = p.subcontractor_id ? data.subs.get(p.subcontractor_id)?.name : null
      const meta = [
        COLORS[p.status][2],
        sub ? `Taşeron: ${sub}` : 'Taşeron yok',
        p.due_date ? `Termin: ${fmtDate(p.due_date)}${isOverdue(p) ? ' (GECİKMİŞ)' : ''}` : null,
        `Açıldı: ${fmtDate(p.created_at)}`,
        p.closed_at ? `Kapandı: ${fmtDate(p.closed_at)}` : null,
        p.sub_done_at && p.status !== 'yesil' ? 'Taşeron bitirdi, onay bekliyor' : null,
      ]
        .filter(Boolean)
        .join(' · ')
      text(r, meta, M + 80, y, `400 21px ${FONT}`, isOverdue(p) ? '#b42318' : '#4b5563')
      y += 34
      for (const l of noteLines) {
        text(r, l, M + 80, y, `400 22px ${FONT}`, '#374151')
        y += 30
      }
      if (photos.length || after.length) {
        // Önce / sonra yan yana
        const groups: [string, string[]][] = after.length
          ? [
              ['ÖNCE', photos],
              ['SONRA', after],
            ]
          : [['', photos]]
        let x = M + 80
        const box = after.length ? 200 : 230
        if (after.length) y += 30
        for (const [label, ids] of groups) {
          if (label) text(r, label, x, y - 26, `700 20px ${FONT}`, label === 'SONRA' ? '#237a36' : '#6b7280')
          for (const id of ids) {
            const img = await imageOf(await photoBlob(id, p.owner_id))
            if (!img) continue
            const k = Math.max(box / img.width, box / img.height)
            const sw = box / k
            const sh = box / k
            r.c.save()
            r.c.beginPath()
            r.c.rect(x, y + 6, box, box)
            r.c.clip()
            r.c.drawImage(img, (img.width - sw) / 2, (img.height - sh) / 2, sw, sh, x, y + 6, box, box)
            r.c.restore()
            img.close()
            x += box + 12
          }
          if (label === 'ÖNCE') {
            r.c.strokeStyle = '#d6cfbd'
            r.c.lineWidth = 2
            r.c.beginPath()
            r.c.moveTo(x + 6, y)
            r.c.lineTo(x + 6, y + box + 10)
            r.c.stroke()
            x += 24
          }
        }
        y += box + 20
      }
      r.c.strokeStyle = '#e5e0d3'
      r.c.lineWidth = 1
      r.c.beginPath()
      r.c.moveTo(M, y + 8)
      r.c.lineTo(W - M, y + 8)
      r.c.stroke()
      r.y = y + 20
      done++
      if (done % 10 === 0) onStep(`${done}/${pins.length} eksik…`)
    }
    r.y += 20
  }

  /* Sayfa altları */
  r.pages.forEach((cv, i) => {
    const c = cv.getContext('2d')!
    c.font = `400 20px ${FONT}`
    c.fillStyle = '#6b7280'
    c.textBaseline = 'alphabetic'
    c.textAlign = 'left'
    c.fillText('ŞantiyePin', M, H - M / 2)
    c.textAlign = 'right'
    c.fillText(`Sayfa ${i + 1} / ${r.pages.length}`, W - M, H - M / 2)
  })

  onStep('PDF hazırlanıyor…')
  const { jsPDF } = await import('jspdf')
  const pdf = new jsPDF({ unit: 'pt', format: 'a4', compress: true })
  r.pages.forEach((cv, i) => {
    if (i > 0) pdf.addPage()
    pdf.addImage(cv.toDataURL('image/jpeg', 0.82), 'JPEG', 0, 0, 595.28, 841.89)
    cv.width = 0
  })
  const blob = pdf.output('blob')
  const safe = (title + '-' + root.name + (subName ? '-' + subName : ''))
    .replace(/[^\p{L}\p{N}]+/gu, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 60)
  return new File([blob], `eksik-raporu-${safe}-${now.toISOString().slice(0, 10)}.pdf`, { type: 'application/pdf' })
}

function newPageIfLow(r: Ctx, need: number) {
  if (r.y + need > H - M - 30) newPage(r)
}

export async function shareOrDownload(file: File, opts: { text?: string; askAgain?: boolean } = {}): Promise<'shared' | 'downloaded' | 'cancelled'> {
  const nav = navigator as Navigator & { canShare?: (d: ShareData) => boolean }
  if (nav.canShare?.({ files: [file] })) {
    try {
      await nav.share({ files: [file], title: file.name, ...(opts.text ? { text: opts.text } : {}) })
      return 'shared'
    } catch (e) {
      if ((e as Error)?.name === 'AbortError') return 'cancelled'
      // iPhone: dosya hazırlanırken birkaç saniye geçtiyse paylaşım için yeni bir dokunuş ister
      if ((e as Error)?.name === 'NotAllowedError' && opts.askAgain) return 'cancelled'
    }
  }
  const a = document.createElement('a')
  a.href = URL.createObjectURL(file)
  a.download = file.name
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(a.href), 10000)
  return 'downloaded'
}

export function ReportButton({ data, rootId, filter, title, disabled, quiet }: { data: AllData; rootId: string; filter: PinFilter; title: string; disabled?: boolean; quiet?: boolean }) {
  const [step, setStep] = useState<string | null>(null)
  const [msg, setMsg] = useState('')
  const [file, setFile] = useState<File | null>(null)
  const run = async () => {
    setMsg('')
    setFile(null)
    setStep('Hazırlanıyor…')
    try {
      const f = await buildReport(data, rootId, filter, title, setStep)
      setStep(null)
      const res = await shareOrDownload(f, { text: 'Eksik raporu', askAgain: true })
      if (res === 'downloaded') setMsg('Rapor indirildi.')
      if (res === 'cancelled') {
        setFile(f)
        setMsg('Rapor hazır.')
      }
    } catch (e) {
      setStep(null)
      setMsg('Rapor oluşturulamadı: ' + ((e as Error)?.message ?? 'bilinmeyen hata'))
    }
  }
  return (
    <div className="report-btn">
      <button className={`btn small${quiet ? '' : ' primary'}`} disabled={disabled || !!step} onClick={() => void run()} data-testid="report">
        {step ? 'Hazırlanıyor…' : 'Rapor / Paylaş'}
      </button>
      {step && <small className="muted">{step}</small>}
      {file && (
        <button className="btn small primary" onClick={() => void shareOrDownload(file, { text: 'Eksik raporu' })}>
          Paylaş
        </button>
      )}
      {msg && <small className={msg.startsWith('Rapor oluş') ? 'err-text' : 'ok-text'}>{msg}</small>}
    </div>
  )
}
