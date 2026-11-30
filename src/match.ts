/*
 * İki paftayı çizgilerinden üst üste oturtma.
 * Eski paftanın mürekkep (çizgi) noktaları, yeni paftanın "en yakın çizgiye uzaklık"
 * haritasına göre puanlanır. Önce kaba arama (her ölçek ve konum), sonra ince ayar.
 */
import { db, type Sheet } from './db'
import { openPdfBlob } from './pdf'
import { fetchSheetFile } from './sync'

/** Eski sayfa birimi -> yeni sayfa birimi benzerlik dönüşümü: z' = a·z + b (karmaşık sayı) */
export interface Sim {
  s: number // ölçek
  r: number // dönüş (radyan)
  x: number // kayma
  y: number
}
export const simToT = (p: Sim) => ({ a: [p.s * Math.cos(p.r), p.s * Math.sin(p.r)] as [number, number], b: [p.x, p.y] as [number, number] })
export const tToSim = (t: { a: [number, number]; b: [number, number] }): Sim => ({ s: Math.hypot(t.a[0], t.a[1]), r: Math.atan2(t.a[1], t.a[0]), x: t.b[0], y: t.b[1] })
export const applySim = (p: Sim, x: number, y: number): [number, number] => {
  const c = Math.cos(p.r) * p.s
  const sn = Math.sin(p.r) * p.s
  return [c * x - sn * y + p.x, sn * x + c * y + p.y]
}

export async function sheetBlob(sheet: Sheet): Promise<Blob | null> {
  return (await db.files.get(sheet.id))?.blob ?? (await fetchSheetFile(sheet))
}

export interface Rendered {
  canvas: HTMLCanvasElement
  w: number // sayfa birimi
  h: number
  k: number // piksel / birim
}

export async function renderPage(blob: Blob, longSide: number): Promise<Rendered> {
  const doc = await openPdfBlob(blob)
  try {
    const page = await doc.getPage(1)
    const vp1 = page.getViewport({ scale: 1 })
    const k = longSide / Math.max(vp1.width, vp1.height)
    const vp = page.getViewport({ scale: k })
    const cv = document.createElement('canvas')
    cv.width = Math.ceil(vp.width)
    cv.height = Math.ceil(vp.height)
    const ctx = cv.getContext('2d')!
    await page.render({ canvasContext: ctx, viewport: vp, background: '#ffffff' }).promise
    return { canvas: cv, w: vp1.width, h: vp1.height, k }
  } finally {
    void doc.destroy()
  }
}

/** Beyazı saydam yapar, çizgileri verilen renge boyar (bindirme için). */
export function tint(src: HTMLCanvasElement, rgb: [number, number, number], strength = 1): HTMLCanvasElement {
  const cv = document.createElement('canvas')
  cv.width = src.width
  cv.height = src.height
  const ctx = cv.getContext('2d')!
  const img = src.getContext('2d')!.getImageData(0, 0, src.width, src.height)
  const d = img.data
  for (let i = 0; i < d.length; i += 4) {
    const lum = 0.3 * d[i] + 0.59 * d[i + 1] + 0.11 * d[i + 2]
    const a = Math.min(255, (255 - lum) * 1.6 * strength)
    d[i] = rgb[0]
    d[i + 1] = rgb[1]
    d[i + 2] = rgb[2]
    d[i + 3] = a
  }
  ctx.putImageData(img, 0, 0)
  return cv
}

/** Küçültülmüş kopya üzerinde mürekkep maskesi */
function inkMask(src: HTMLCanvasElement, longSide: number) {
  const k = longSide / Math.max(src.width, src.height)
  const w = Math.max(8, Math.round(src.width * k))
  const h = Math.max(8, Math.round(src.height * k))
  const cv = document.createElement('canvas')
  cv.width = w
  cv.height = h
  const ctx = cv.getContext('2d')!
  ctx.fillStyle = '#fff'
  ctx.fillRect(0, 0, w, h)
  ctx.drawImage(src, 0, 0, w, h)
  const d = ctx.getImageData(0, 0, w, h).data
  const m = new Uint8Array(w * h)
  for (let i = 0, j = 0; j < m.length; i += 4, j++) m[j] = 0.3 * d[i] + 0.59 * d[i + 1] + 0.11 * d[i + 2] < 215 ? 1 : 0
  return { m, w, h, k } // k: küçültme oranı (kaynak piksele göre)
}

/** İki geçişli (3-4 chamfer) uzaklık dönüşümü, piksel cinsinden */
function distance(m: Uint8Array, w: number, h: number): Float32Array {
  const INF = 1e9
  const d = new Float32Array(w * h)
  for (let i = 0; i < d.length; i++) d[i] = m[i] ? 0 : INF
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = y * w + x
      let v = d[i]
      if (x > 0) v = Math.min(v, d[i - 1] + 3)
      if (y > 0) {
        v = Math.min(v, d[i - w] + 3)
        if (x > 0) v = Math.min(v, d[i - w - 1] + 4)
        if (x < w - 1) v = Math.min(v, d[i - w + 1] + 4)
      }
      d[i] = v
    }
  for (let y = h - 1; y >= 0; y--)
    for (let x = w - 1; x >= 0; x--) {
      const i = y * w + x
      let v = d[i]
      if (x < w - 1) v = Math.min(v, d[i + 1] + 3)
      if (y < h - 1) {
        v = Math.min(v, d[i + w] + 3)
        if (x < w - 1) v = Math.min(v, d[i + w + 1] + 4)
        if (x > 0) v = Math.min(v, d[i + w - 1] + 4)
      }
      d[i] = v
    }
  for (let i = 0; i < d.length; i++) d[i] /= 3
  return d
}

interface Level {
  dt: Float32Array
  w: number
  h: number
  ku: number // piksel / sayfa birimi (yeni)
  R: number // puanın sıfıra indiği uzaklık (piksel)
}

export interface Matcher {
  /** 0..1: eski çizgilerin ne kadarı yeni çizgilerin üstüne düşüyor */
  score: (p: Sim, fine?: boolean) => number
  auto: (start?: Sim) => { p: Sim; q: number }
  refine: (p: Sim, rotate?: boolean) => { p: Sim; q: number }
}

export function makeMatcher(oldR: Rendered, newR: Rendered): Matcher {
  const levels: Level[] = [
    { size: 260, R: 5 },
    { size: 520, R: 4 },
    { size: 1000, R: 3 },
  ].map(({ size, R }) => {
    const nm = inkMask(newR.canvas, size)
    return { dt: distance(nm.m, nm.w, nm.h), w: nm.w, h: nm.h, ku: newR.k * nm.k, R }
  })
  // Eski çizgilerden örnek noktalar (sayfa biriminde)
  const om = inkMask(oldR.canvas, 1000)
  const ink: number[] = []
  for (let y = 0; y < om.h; y++) for (let x = 0; x < om.w; x++) if (om.m[y * om.w + x]) ink.push(x, y)
  const ou = oldR.k * om.k // piksel / eski sayfa birimi
  // Sabit tohumlu karıştırma: her açılışta aynı sonuç
  let seed = 12345
  const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff)
  const pick = (n: number) => {
    const total = ink.length / 2
    const out = new Float32Array(Math.min(n, total) * 2)
    for (let i = 0; i < out.length / 2; i++) {
      const j = Math.floor(rnd() * total)
      out[i * 2] = (ink[j * 2] + 0.5) / ou
      out[i * 2 + 1] = (ink[j * 2 + 1] + 0.5) / ou
    }
    return out
  }
  const coarsePts = pick(700)
  const finePts = pick(4000)

  const scoreAt = (p: Sim, L: Level, pts: Float32Array) => {
    if (!pts.length) return 0
    const c = Math.cos(p.r) * p.s * L.ku
    const sn = Math.sin(p.r) * p.s * L.ku
    const ox = p.x * L.ku
    const oy = p.y * L.ku
    let sum = 0
    for (let i = 0; i < pts.length; i += 2) {
      const X = Math.round(c * pts[i] - sn * pts[i + 1] + ox)
      const Y = Math.round(sn * pts[i] + c * pts[i + 1] + oy)
      if (X < 0 || Y < 0 || X >= L.w || Y >= L.h) continue
      const d = L.dt[Y * L.w + X]
      if (d < L.R) sum += 1 - d / L.R
    }
    return sum / (pts.length / 2)
  }
  const FINE = levels[2]
  const score = (p: Sim, fine = true) => (fine ? scoreAt(p, FINE, finePts) : scoreAt(p, levels[0], coarsePts))

  const climb = (p0: Sim, L: Level, pts: Float32Array, step0: number, minStep: number, rotate: boolean) => {
    let p = { ...p0 }
    let q = scoreAt(p, L, pts)
    const NW = L.w / L.ku
    let st = step0 // sayfa genişliğine oran
    while (st >= minStep) {
      let improved = false
      const moves: Partial<Sim>[] = [
        { x: p.x + st * NW },
        { x: p.x - st * NW },
        { y: p.y + st * NW },
        { y: p.y - st * NW },
        { s: p.s * (1 + st) },
        { s: p.s / (1 + st) },
        ...(rotate ? [{ r: p.r + st * 0.5 }, { r: p.r - st * 0.5 }] : []),
      ]
      for (const mv of moves) {
        const c = { ...p, ...mv }
        const v = scoreAt(c, L, pts)
        if (v > q + 1e-6) {
          p = c
          q = v
          improved = true
        }
      }
      if (!improved) st /= 2
    }
    return { p, q }
  }

  /** Kaba -> orta -> ince düzeyde tırmanış */
  const polish = (p0: Sim, rotate: boolean) => {
    let p = climb(p0, levels[0], coarsePts, 0.006, 0.001, rotate).p
    p = climb(p, levels[1], finePts, 0.003, 0.0004, rotate).p
    p = climb(p, FINE, finePts, 0.0015, 0.00005, rotate).p
    return { p, q: scoreAt(p, FINE, finePts) }
  }

  /** Yakın çevrede (sayfanın ~%4'ü, ölçekte ±%3) en iyi oturuşu bul */
  const refine = (p: Sim, rotate = false) => {
    const L = levels[0]
    const NW = newR.w
    let best = { p, q: scoreAt(p, L, coarsePts) }
    for (const ds of [1, 1.01, 1 / 1.01, 1.025, 1 / 1.025])
      for (let i = -8; i <= 8; i++)
        for (let j = -8; j <= 8; j++) {
          const c = { ...p, s: p.s * ds, x: p.x + i * 0.005 * NW, y: p.y + j * 0.005 * NW }
          const q = scoreAt(c, L, coarsePts)
          if (q > best.q) best = { p: c, q }
        }
    const a = polish(best.p, rotate)
    const b = polish(p, rotate)
    return a.q >= b.q ? a : b
  }

  const auto = (start?: Sim) => {
    const L = levels[0]
    const NW = newR.w
    const NH = newR.h
    const OW = oldR.w
    const OH = oldR.h
    const scales = new Set<number>([1, NW / OW, NH / OH])
    for (let i = 0; i <= 24; i++) scales.add(0.35 * Math.pow(3 / 0.35, i / 24)) // 0.35x .. 3x
    const cands: { p: Sim; q: number }[] = []
    for (const s of scales) {
      const step = 0.02 * NW
      const x0 = -OW * s * 0.6
      const x1 = NW - OW * s * 0.4
      const y0 = -OH * s * 0.6
      const y1 = NH - OH * s * 0.4
      for (let x = x0; x <= x1; x += step)
        for (let y = y0; y <= y1; y += step) {
          const p = { s, r: 0, x, y }
          const q = scoreAt(p, L, coarsePts)
          if (q > 0.05) cands.push({ p, q })
        }
    }
    if (start) cands.push({ p: start, q: scoreAt(start, L, coarsePts) })
    cands.sort((a, b) => b.q - a.q)
    let best: { p: Sim; q: number } | null = null
    for (const c of cands.slice(0, 12)) {
      const a = climb(c.p, L, coarsePts, 0.02, 0.002, false)
      const f = polish(a.p, false)
      if (!best || f.q > best.q) best = f
    }
    if (start) {
      const f = polish(start, false)
      if (!best || f.q > best.q) best = f
    }
    return best ?? { p: start ?? { s: 1, r: 0, x: 0, y: 0 }, q: 0 }
  }

  return { score, auto, refine }
}
