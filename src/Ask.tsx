import { useEffect, useRef, useState } from 'react'
import { BottomSheet } from './Files'
import { Typeahead, type VocabKind } from './Suggest'
import { restoreDeleted } from './db'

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
  /** Onay modu: yazı alanı yok (ya da confirmText yazılınca açılır) */
  confirm?: { message: string; danger?: boolean; confirmText?: string; info?: boolean }
  resolve: (v: string | null) => void
}

let show: ((r: Req) => void) | null = null
let toastFn: ((t: Toast) => void) | null = null

interface Toast {
  text: string
  at: string
  id: number
}

/** Silmeden sonra kısa bildirim: "Geri al" ile aynı anda silinen her şey geri gelir */
export function undoToast(text: string, at: string) {
  toastFn?.({ text, at, id: Date.now() })
}

/** Kısa bir yazı sorar; vazgeçilirse null döner. */
export function askText(o: Omit<Req, 'resolve'>): Promise<string | null> {
  return new Promise((resolve) => {
    if (!show) return resolve(window.prompt(o.title, o.initial ?? '')) // yedek: kutu henüz yoksa
    show({ ...o, resolve })
  })
}

/** Bilgi/hata bildirimi: tek "Tamam" düğmesi (tarayıcının alert kutusu yerine) */
export async function tellUser(title: string, message: string): Promise<void> {
  if (!show) return window.alert(`${title}\n\n${message}`)
  await new Promise<string | null>((resolve) => show!({ title, ok: 'Tamam', confirm: { message, info: true }, resolve }))
}

/** Evet/hayır onayı. confirmText verilirse kullanıcı o metni yazmadan onay düğmesi açılmaz. */
export async function askConfirm(o: { title: string; message: string; ok?: string; danger?: boolean; confirmText?: string }): Promise<boolean> {
  if (!show) return window.confirm(`${o.title}\n\n${o.message}`)
  const r = await new Promise<string | null>((resolve) => show!({ title: o.title, ok: o.ok, confirm: { message: o.message, danger: o.danger, confirmText: o.confirmText }, resolve }))
  return r !== null
}

export function AskHost() {
  const [req, setReq] = useState<Req | null>(null)
  const [toast, setToast] = useState<Toast | null>(null)
  useEffect(() => {
    show = (r) => setReq(r)
    toastFn = (t) => setToast(t)
    return () => {
      show = null
      toastFn = null
    }
  }, [])
  useEffect(() => {
    if (!toast) return
    const t = window.setTimeout(() => setToast(null), 8000)
    return () => window.clearTimeout(t)
  }, [toast])
  return (
    <>
      {req && <AskSheet key={req.title + (req.initial ?? '')} req={req} done={() => setReq(null)} />}
      {toast && (
        <div className="toast undo-toast" role="status" data-testid="undo-toast">
          <span className="grow">{toast.text}</span>
          <button
            onClick={async () => {
              const at = toast.at
              setToast(null)
              await restoreDeleted(at)
            }}
            className="link-btn"
            data-testid="undo-restore"
          >
            Geri al
          </button>
        </div>
      )}
    </>
  )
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
  const c = req.confirm
  if (c) {
    const need = c.confirmText
    const okNow = !need || v.trim().toLocaleLowerCase('tr') === need.trim().toLocaleLowerCase('tr')
    return (
      <BottomSheet title={req.title} onClose={() => finish(null)} testid="confirm-sheet">
        <form
          className="name-form"
          onSubmit={(e) => {
            e.preventDefault()
            if (okNow) finish('ok')
          }}
        >
          <p className="confirm-msg">{c.message}</p>
          {need && (
            <>
              <p className="small-text muted">
                Onaylamak için <b>{need}</b> yaz:
              </p>
              <input ref={ref} value={v} onChange={(e) => setV(e.target.value)} aria-label="Onay metni" autoComplete="off" data-testid="confirm-input" />
            </>
          )}
          <div className="row-btns">
            {!c.info && (
              <button type="button" className="btn" onClick={() => finish(null)}>
                Vazgeç
              </button>
            )}
            <button className={`btn ${c.danger ? 'danger-solid' : 'primary'}`} disabled={!okNow} data-testid="confirm-ok">
              {req.ok ?? 'Tamam'}
            </button>
          </div>
        </form>
      </BottomSheet>
    )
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
