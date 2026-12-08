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

export type Inspect = { ok: true; pageWidth: number; pageHeight: number; renderMs: number } | { ok: false; error: string; pages?: number }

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
    if (doc.numPages > 1) return { ok: false, error: `Bu PDF ${doc.numPages} sayfa.`, pages: doc.numPages }
    const page = await doc.getPage(1)
    const vp = page.getViewport({ scale: 1 })
    if (vp.width < 10 || vp.height < 10 || vp.width > 30000 || vp.height > 30000) return { ok: false, error: 'PDF sayfa boyutu olağan dışı.' }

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

/** Çok sayfalı PDF'ten seçilen sayfaları ayrı ayrı tek sayfalık PDF dosyalarına böler (pdf-lib gerektiğinde yüklenir). */
export async function splitPdf(file: File, pages: number[], names: string[]): Promise<File[]> {
  const { PDFDocument } = await import('pdf-lib')
  const src = await PDFDocument.load(await file.arrayBuffer(), { ignoreEncryption: true })
  const out: File[] = []
  for (let i = 0; i < pages.length; i++) {
    const doc = await PDFDocument.create()
    const [pg] = await doc.copyPages(src, [pages[i] - 1])
    doc.addPage(pg)
    const bytes = await doc.save()
    out.push(new File([bytes as Uint8Array<ArrayBuffer>], `${names[i] || 'sayfa-' + pages[i]}.pdf`, { type: 'application/pdf' }))
  }
  return out
}

/** Sayfanın küçük önizlemesi (data URL) ve sayfadaki yazılardan pafta adı tahmini */
export async function pageThumbs(file: File, onThumb: (page: number, url: string, guess: string | null, text: string) => void, width = 220) {
  const doc = await openPdfBlob(file)
  try {
    for (let n = 1; n <= doc.numPages; n++) {
      const page = await doc.getPage(n)
      const vp0 = page.getViewport({ scale: 1 })
      const vp = page.getViewport({ scale: width / vp0.width })
      const cv = document.createElement('canvas')
      cv.width = Math.ceil(vp.width)
      cv.height = Math.ceil(vp.height)
      const ctx = cv.getContext('2d')
      if (ctx) await page.render({ canvasContext: ctx, viewport: vp, background: '#ffffff' }).promise
      let guess: string | null = null
      let words = ''
      try {
        const tc = await page.getTextContent()
        words = tc.items.map((it) => ('str' in it ? it.str : '')).join(' ')
        // Antetteki pafta kodu: A-101, M-02, YG-3.01 gibi
        guess =
          words
            .match(/\b[A-ZÇĞİÖŞÜ]{1,3}[-–]\s?\d{1,3}(?:[.,]\d{1,2})?\b/)?.[0]
            ?.replace(/\s/g, '')
            .replace('–', '-') ?? null
      } catch {
        /* yazı yok */
      }
      onThumb(n, cv.toDataURL('image/jpeg', 0.7), guess, words)
      page.cleanup()
    }
  } finally {
    void doc.destroy()
  }
}
