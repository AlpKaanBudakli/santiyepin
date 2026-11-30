import { useEffect, useRef, useState } from 'react'
import { BottomSheet } from './Files'
import { Typeahead, type VocabKind } from './Suggest'

/*
 * Tarayıcının prompt() kutusu yerine uygulamanın kendi kısa soru paneli.
 * Görünüm uygulamayla uyumlu, "Vazgeç" gerçekten vazgeçer ve yazarken tahmin çalışır.
 */

interface Req {
  title: string
  initial?: string
  placeholder?: string
  kind?: VocabKind
  ok?: string
  resolve: (v: string | null) => void
}

let show: ((r: Req) => void) | null = null

/** Kısa bir yazı sorar; vazgeçilirse null döner. */
export function askText(o: Omit<Req, 'resolve'>): Promise<string | null> {
  return new Promise((resolve) => {
    if (!show) return resolve(window.prompt(o.title, o.initial ?? '')) // yedek: kutu henüz yoksa
    show({ ...o, resolve })
  })
}

export function AskHost() {
  const [req, setReq] = useState<Req | null>(null)
  useEffect(() => {
    show = (r) => setReq(r)
    return () => {
      show = null
    }
  }, [])
  if (!req) return null
  return <AskSheet key={req.title + (req.initial ?? '')} req={req} done={() => setReq(null)} />
}

function AskSheet({ req, done }: { req: Req; done: () => void }) {
  const [v, setV] = useState(req.initial ?? '')
  const ref = useRef<HTMLInputElement>(null)
  useEffect(() => {
    // Hazır bir değer varsa seçili gelsin (üstüne yazmak kolay olsun)
    ref.current?.focus()
    if (req.initial) ref.current?.select()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  const finish = (val: string | null) => {
    req.resolve(val)
    done()
  }
  return (
    <BottomSheet title={req.title} onClose={() => finish(null)} testid="ask-sheet">
      <form
        className="name-form"
        onSubmit={(e) => {
          e.preventDefault()
          finish(v.trim() ? v : null)
        }}
      >
        <input ref={ref} value={v} placeholder={req.placeholder} onChange={(e) => setV(e.target.value)} aria-label={req.title} data-testid="ask-input" />
        {req.kind && v.trim() !== (req.initial ?? '').trim() && <Typeahead kind={req.kind} value={v} onPick={(x) => (setV(x), ref.current?.focus())} />}
        <div className="row-btns">
          <button type="button" className="btn" onClick={() => finish(null)}>
            Vazgeç
          </button>
          <button className="btn primary" disabled={!v.trim()} data-testid="ask-ok">
            {req.ok ?? 'Tamam'}
          </button>
        </div>
      </form>
    </BottomSheet>
  )
}
