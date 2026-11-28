import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs'
import workerUrl from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url'
import { MAX_PDF_BYTES } from './db'
import { fmtSize } from './util'

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl

export type PdfDoc = pdfjs.PDFDocumentProxy

export async function openPdfBlob(blob: Blob): Promise<PdfDoc> {
  const buf = await blob.arrayBuffer()
  return pdfjs.getDocument({ data: new Uint8Array(buf) }).promise
}

export type Inspect =
  | { ok: true; pageWidth: number; pageHeight: number; renderMs: number }
  | { ok: false; error: string }

/** Yüklenen PDF'in paftaya uygun olup olmadığını kontrol eder. */
export async function inspectPdf(file: File): Promise<Inspect> {
  if (file.size === 0) return { ok: false, error: 'Dosya boş.' }
  if (file.size > MAX_PDF_BYTES)
    return {
      ok: false,
      error: `Dosya çok büyük (${fmtSize(file.size)}). En fazla ${fmtSize(MAX_PDF_BYTES)} olabilir. CAD'den daha sade bir çıktı almayı dene.`,
    }
  const head = new Uint8Array(await file.slice(0, 1024).arrayBuffer())
  const text = new TextDecoder('latin1').decode(head)
  if (!text.includes('%PDF-')) return { ok: false, error: 'Bu dosya geçerli bir PDF değil.' }

  let doc: PdfDoc | null = null
  try {
    doc = await openPdfBlob(file)
    if (doc.numPages > 1)
      return {
        ok: false,
        error: `Bu PDF ${doc.numPages} sayfa. Şimdilik her pafta tek sayfalık bir PDF olmalı.`,
      }
    const page = await doc.getPage(1)
    const vp = page.getViewport({ scale: 1 })
    if (vp.width < 10 || vp.height < 10 || vp.width > 30000 || vp.height > 30000)
      return { ok: false, error: 'PDF sayfa boyutu olağan dışı.' }

    // Hız testi: sayfayı 900 px genişliğinde bir kez çiz.
    const k = 900 / vp.width
    const cv = document.createElement('canvas')
    const v2 = page.getViewport({ scale: k })
    cv.width = Math.ceil(v2.width)
    cv.height = Math.ceil(v2.height)
    const ctx = cv.getContext('2d')
    if (!ctx) return { ok: false, error: 'Tuval açılamadı.' }
    const t0 = performance.now()
    await page.render({ canvasContext: ctx, viewport: v2, background: '#ffffff' }).promise
    const renderMs = Math.round(performance.now() - t0)
    return { ok: true, pageWidth: vp.width, pageHeight: vp.height, renderMs }
  } catch (e) {
    const name = (e as { name?: string })?.name
    if (name === 'PasswordException') return { ok: false, error: 'Bu PDF şifreli. Şifresiz bir kopyasını yükle.' }
    return { ok: false, error: 'PDF açılamadı. Dosya bozuk olabilir.' }
  } finally {
    doc?.destroy()
  }
}
