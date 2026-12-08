import { useEffect, useState } from 'react'

/** UUID üretir. crypto.randomUUID yoksa (http üzerinde) yedek yöntem kullanır. */
export function uid(): string {
  const c = globalThis.crypto
  if (c && typeof c.randomUUID === 'function') return c.randomUUID()
  const b = new Uint8Array(16)
  c.getRandomValues(b)
  b[6] = (b[6] & 0x0f) | 0x40
  b[8] = (b[8] & 0x3f) | 0x80
  const h = Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('')
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`
}

export const nowIso = () => new Date().toISOString()

export const todayStr = () => {
  const d = new Date()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${d.getFullYear()}-${m}-${day}`
}

export function fmtSize(b: number): string {
  if (b < 1024) return `${b} B`
  if (b < 1024 * 1024) return `${(b / 1024).toFixed(0)} KB`
  // Türkçe ondalık virgül, gereksiz ",0" yok: 50 MB, 4,5 MB, 1,25 GB
  if (b < 1024 * 1024 * 1024) return `${Number((b / 1024 / 1024).toFixed(1)).toLocaleString('tr')} MB`
  return `${Number((b / 1024 / 1024 / 1024).toFixed(2)).toLocaleString('tr')} GB`
}

export const trCompare = (a: string, b: string) => a.localeCompare(b, 'tr', { numeric: true, sensitivity: 'base' })

/** Blob'dan geçici adres üretir; bileşen kapanınca serbest bırakır. */
export function useObjectUrl(blob: Blob | null | undefined): string | null {
  const [url, setUrl] = useState<string | null>(null)
  useEffect(() => {
    if (!blob) {
      setUrl(null)
      return
    }
    const u = URL.createObjectURL(blob)
    setUrl(u)
    return () => URL.revokeObjectURL(u)
  }, [blob])
  return url
}

/** Fotoğrafı küçültür (en uzun kenar 1600 px, JPEG %80). Depolama kotasını korur. */
export async function shrinkImage(file: File, maxSide = 1600, quality = 0.8): Promise<Blob> {
  const bmp = await createImageBitmap(file)
  try {
    const k = Math.min(1, maxSide / Math.max(bmp.width, bmp.height))
    const w = Math.max(1, Math.round(bmp.width * k))
    const h = Math.max(1, Math.round(bmp.height * k))
    const cv = document.createElement('canvas')
    cv.width = w
    cv.height = h
    const ctx = cv.getContext('2d')
    if (!ctx) throw new Error('Tuval açılamadı')
    ctx.drawImage(bmp, 0, 0, w, h)
    const blob = await new Promise<Blob | null>((res) => cv.toBlob(res, 'image/jpeg', quality))
    if (!blob) throw new Error('Fotoğraf küçültülemedi')
    return blob
  } finally {
    bmp.close()
  }
}
