import type { MarkKind } from './db'

/** Damgalar: sahada en çok kullanılan hızlı işaretler */
export const STAMPS: { text: string; color: string }[] = [
  { text: '✓ ONAY', color: '#237a36' },
  { text: '✗ RET', color: '#d92d20' },
  { text: '! DİKKAT', color: '#e8590c' },
  { text: '? SOR', color: '#1d4ed8' },
]

/** Çizgi tipi için desen (çizgi kalınlığına göre) */
export function dashArray(d: string | null | undefined, w: number): number[] | null {
  if (d === 'dash') return [w * 3.2, w * 2.2]
  if (d === 'dot') return [0.01, w * 2.1]
  return null
}

export interface ShapeData {
  kind: MarkKind
  pts: number[]
  color: string
  width: number
  text?: string | null
  size?: number | null
  dash?: string | null
}

/** Revizyon bulutu: dikdörtgen kenarları boyunca dışa taşan yaylar (SVG path, sayfa birimlerinde) */
export function cloudPath(x1: number, y1: number, x2: number, y2: number, r: number): string {
  const L = Math.min(x1, x2)
  const T = Math.min(y1, y2)
  const R = Math.max(x1, x2)
  const B = Math.max(y1, y2)
  const corners: [number, number][] = [
    [L, T],
    [R, T],
    [R, B],
    [L, B],
    [L, T],
  ]
  let d = `M${L},${T}`
  for (let i = 0; i < 4; i++) {
    const [ax, ay] = corners[i]
    const [bx, by] = corners[i + 1]
    const len = Math.hypot(bx - ax, by - ay)
    const n = Math.max(1, Math.round(len / (2 * r)))
    for (let k = 1; k <= n; k++) {
      const x = ax + ((bx - ax) * k) / n
      const y = ay + ((by - ay) * k) / n
      const rr = len / n / 2
      d += ` A${rr},${rr} 0 0 1 ${x},${y}`
    }
  }
  return d + ' Z'
}

/** Metin/damga genişliği (yaklaşık) */
export const textWidth = (text: string, fs: number) => text.length * fs * 0.62

/** Şeklin sayfa birimlerinde sınır kutusu */
export function bbox(m: ShapeData, pw: number, ph: number): [number, number, number, number] {
  const P = m.pts.map((v, i) => (i % 2 === 0 ? v * pw : v * ph))
  if (m.kind === 'text' || m.kind === 'stamp') {
    const fs = (m.size ?? 0.01) * pw
    const w = textWidth(m.text ?? '', fs) + (m.kind === 'stamp' ? fs : 0)
    return [P[0] - (m.kind === 'stamp' ? w / 2 : 0), P[1] - fs * 0.8, w, fs * 1.6]
  }
  let x0 = Infinity,
    y0 = Infinity,
    x1 = -Infinity,
    y1 = -Infinity
  for (let i = 0; i + 1 < P.length; i += 2) {
    x0 = Math.min(x0, P[i])
    x1 = Math.max(x1, P[i])
    y0 = Math.min(y0, P[i + 1])
    y1 = Math.max(y1, P[i + 1])
  }
  return [x0, y0, x1 - x0, y1 - y0]
}

export function arrowHead(x1: number, y1: number, x2: number, y2: number, h: number) {
  const a = Math.atan2(y2 - y1, x2 - x1)
  const p = (da: number) => [x2 - h * Math.cos(a - da), y2 - h * Math.sin(a - da)]
  return [p(0.45), [x2, y2], p(-0.45)]
}

/** Raporda / paylaşılan görüntüde: şekli tuvale çiz. w,h = görüntünün piksel boyutu; lw = çizgi kalınlığı çarpanı */
export function drawOnCanvas(c: CanvasRenderingContext2D, m: ShapeData, w: number, h: number, lw = 1.4) {
  const P = m.pts.map((v, i) => (i % 2 === 0 ? v * w : v * h))
  c.save()
  c.strokeStyle = m.color
  c.fillStyle = m.color
  c.lineWidth = Math.max(1, m.width * lw)
  c.lineCap = 'round'
  c.lineJoin = 'round'
  const da = dashArray(m.dash, c.lineWidth)
  if (da && m.kind !== 'text' && m.kind !== 'stamp') c.setLineDash(da)
  const fs = (m.size ?? 0.01) * w
  switch (m.kind) {
    case 'pen':
    case 'area': {
      c.beginPath()
      c.moveTo(P[0], P[1])
      for (let i = 2; i + 1 < P.length; i += 2) c.lineTo(P[i], P[i + 1])
      if (m.kind === 'area') {
        c.closePath()
        c.globalAlpha = 0.28
        c.fill()
        c.globalAlpha = 1
      }
      c.stroke()
      break
    }
    case 'line':
    case 'arrow': {
      c.beginPath()
      c.moveTo(P[0], P[1])
      c.lineTo(P[2], P[3])
      c.stroke()
      if (m.kind === 'arrow') {
        const hd = arrowHead(P[0], P[1], P[2], P[3], fs)
        c.setLineDash([])
        c.beginPath()
        c.moveTo(hd[0][0], hd[0][1])
        c.lineTo(hd[1][0], hd[1][1])
        c.lineTo(hd[2][0], hd[2][1])
        c.stroke()
      }
      break
    }
    case 'rect':
      c.strokeRect(Math.min(P[0], P[2]), Math.min(P[1], P[3]), Math.abs(P[2] - P[0]), Math.abs(P[3] - P[1]))
      break
    case 'ellipse':
      c.beginPath()
      c.ellipse((P[0] + P[2]) / 2, (P[1] + P[3]) / 2, Math.abs(P[2] - P[0]) / 2 || 0.5, Math.abs(P[3] - P[1]) / 2 || 0.5, 0, 0, Math.PI * 2)
      c.stroke()
      break
    case 'cloud': {
      const r = Math.max(4, Math.min(Math.abs(P[2] - P[0]), Math.abs(P[3] - P[1])) / 6)
      c.stroke(new Path2D(cloudPath(P[0], P[1], P[2], P[3], r)))
      break
    }
    case 'text': {
      c.font = `700 ${fs}px system-ui, sans-serif`
      c.textBaseline = 'middle'
      c.lineWidth = fs * 0.18
      c.strokeStyle = '#fff'
      c.strokeText(m.text ?? '', P[0], P[1])
      c.fillText(m.text ?? '', P[0], P[1])
      break
    }
    case 'stamp': {
      const t = m.text ?? ''
      const tw = textWidth(t, fs) + fs
      c.fillStyle = 'rgba(255,255,255,0.9)'
      c.fillRect(P[0] - tw / 2, P[1] - fs * 0.8, tw, fs * 1.6)
      c.lineWidth = Math.max(2, fs * 0.12)
      c.strokeRect(P[0] - tw / 2, P[1] - fs * 0.8, tw, fs * 1.6)
      c.fillStyle = m.color
      c.font = `800 ${fs}px system-ui, sans-serif`
      c.textAlign = 'center'
      c.textBaseline = 'middle'
      c.fillText(t, P[0], P[1] + fs * 0.05)
      break
    }
  }
  c.restore()
}
