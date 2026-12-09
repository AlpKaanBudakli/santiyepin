import { askConfirm } from './Ask'
import { createPortal } from 'react-dom'
import { useEffect, useState } from 'react'
import { changeUsername, signOut, supabase, syncNow, useSync } from './sync'
import { CloudButton, toSignup } from './Shell'
import { DeleteAccountSheet } from './DeleteAccount'

export function SyncBadge() {
  return <CloudButton />
}

export function OldSyncBadge() {
  const s = useSync()
  const [open, setOpen] = useState(false)
  let label = 'Bulutta'
  let cls = 'ok'
  if (s.phase === 'calisiyor') ((label = 'Eşitleniyor'), (cls = 'run'))
  else if (s.phase === 'cevrimdisi') ((label = s.pending ? `${s.pending} bekliyor` : 'Çevrimdışı'), (cls = 'wait'))
  else if (s.phase === 'hata') ((label = 'Senkron hatası'), (cls = 'err'))
  else if (s.pending) ((label = `${s.pending} bekliyor`), (cls = 'wait'))
  return (
    <>
      <button className={`sync-badge ${cls}`} onClick={() => setOpen(true)} data-testid="sync-badge" aria-label={`Hesap ve senkron: ${label}`}>
        <span className="sync-dot" />
        {label}
        {s.incoming > 0 && (
          <span className="req-dot" aria-label={`${s.incoming} erişim isteği`}>
            {s.incoming}
          </span>
        )}
      </button>
      {open && <AccountSheet onClose={() => setOpen(false)} />}
    </>
  )
}

export function AccountSheet({ onClose }: { onClose: () => void }) {
  const s = useSync()
  const [del, setDel] = useState(false)
  if (!s.session)
    return createPortal(
      <div className="sheet-back" onClick={onClose}>
        <div className="bottom-sheet" onClick={(e) => e.stopPropagation()} data-testid="account-sheet">
          <div className="sheet-head">
            <strong>Deneme modu</strong>
            <button className="icon-btn" onClick={onClose} aria-label="Kapat">
              ✕
            </button>
          </div>
          <p className="small-text">Kayıtların sadece bu cihazda duruyor. Hesap açtığında hepsi hesabına aktarılır; başka cihazdan açabilir, projeni paylaşabilir, taşerona link gönderebilirsin.</p>
          <button className="btn primary wide" onClick={() => (onClose(), toSignup())} data-testid="acct-signup">
            Hesap aç ya da giriş yap
          </button>
        </div>
      </div>,
      document.body,
    )
  return createPortal(
    <div className="sheet-back" onClick={onClose}>
      <div className="bottom-sheet" onClick={(e) => e.stopPropagation()} data-testid="account-sheet">
        <div className="sheet-head">
          <div className="grow">
            <strong>{s.me ? `@${s.me}` : 'Hesabım'}</strong>
            <br />
            <small className="muted">{s.session?.user.email}</small>
          </div>
          <button className="icon-btn" onClick={onClose} aria-label="Kapat">
            ✕
          </button>
        </div>

        <UsernameRow />

        <a className="menu-link" href="#/paylasim" onClick={onClose} data-testid="share-link">
          <span className="grow">
            <b>Paylaşım ve erişim</b>
            <br />
            <small className="muted">Başkasının projelerine eriş · hesabına erişenleri yönet</small>
          </span>
          {s.incoming > 0 && <span className="cnt red">{s.incoming} istek</span>}
          <span aria-hidden="true">›</span>
        </a>

        <div className="sync-box">
          <p className="small-text">
            {s.phase === 'calisiyor'
              ? 'Eşitleniyor…'
              : s.phase === 'cevrimdisi'
                ? 'Çevrimdışısın. Değişiklikler telefonda saklanıyor, internet gelince kendiliğinden gönderilecek.'
                : s.phase === 'hata'
                  ? 'Eşitlemede sorun var.'
                  : 'Verilerin bulutla eşit.'}
            {s.lastOk && ` Son eşitleme: ${new Date(s.lastOk).toLocaleTimeString('tr', { hour: '2-digit', minute: '2-digit' })}.`}
          </p>
          {s.pending > 0 && <p className="small-text">{s.pending} değişiklik gönderilmeyi bekliyor.</p>}
          {s.message && <p className={s.phase === 'hata' ? 'err-text' : 'small-text muted'}>{s.message}</p>}
          <button className="btn small" onClick={() => void syncNow()} disabled={s.phase === 'calisiyor'}>
            {s.phase === 'calisiyor' ? 'Eşitleniyor…' : 'Şimdi eşitle'}
          </button>
        </div>

        <button
          className="btn danger"
          onClick={async () => {
            if (!(await askConfirm({ title: 'Çıkış yapılsın mı?', message: 'Bu cihazdaki kopyalar silinir; hepsi bulutta kalır. Tekrar giriş yapınca geri gelir.', ok: 'Çıkış yap' }))) return
            const err = await signOut()
            if (err) {
              if (await askConfirm({ title: 'Yine de çıkılsın mı?', message: `${err} Gönderilmemiş değişiklikler kaybolur.`, ok: 'Yine de çık', danger: true })) await signOut(true)
              else return
            }
            onClose()
          }}
          data-testid="signout"
        >
          Çıkış yap
        </button>
        <div className="danger-row">
          <button className="link-btn danger-link" onClick={() => setDel(true)} data-testid="delete-account-open">
            Hesabı sil
          </button>
        </div>
      </div>
      {del && <DeleteAccountSheet onClose={() => setDel(false)} />}
    </div>,
    document.body,
  )
}

function UsernameRow() {
  const s = useSync()
  const [edit, setEdit] = useState(false)
  const [v, setV] = useState('')
  const [free, setFree] = useState<boolean | null>(null)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const norm = v.trim().replace(/^@/, '').toLocaleLowerCase('tr')
  useEffect(() => {
    if (!edit || norm.length < 3 || norm === s.me) return setFree(null)
    const t = window.setTimeout(async () => {
      const { data, error } = await supabase.rpc('username_available', { p_username: norm })
      setFree(error ? null : Boolean(data))
    }, 400)
    return () => window.clearTimeout(t)
  }, [norm, edit, s.me])
  if (!edit)
    return (
      <div className="menu-link" data-testid="username-row">
        <span className="grow">
          <b>Kullanıcı adı</b>
          <br />
          <small className="muted">{s.me ? `@${s.me}` : '—'} · başkaları seni bununla bulur</small>
        </span>
        <button
          className="btn small"
          onClick={() => {
            setV(s.me ?? '')
            setMsg(null)
            setEdit(true)
          }}
          data-testid="username-edit"
        >
          Değiştir
        </button>
      </div>
    )
  return (
    <form
      className="username-form"
      onSubmit={async (e) => {
        e.preventDefault()
        setBusy(true)
        const err = await changeUsername(v)
        setBusy(false)
        if (err) return setMsg({ ok: false, text: err })
        setEdit(false)
        setMsg({ ok: true, text: 'Kullanıcı adın değişti.' })
      }}
      data-testid="username-form"
    >
      <label className="field">
        Yeni kullanıcı adı
        <div className="prefix-input">
          <span>@</span>
          <input value={v} onChange={(e) => setV(e.target.value)} autoCapitalize="none" autoCorrect="off" autoFocus data-testid="username-input" />
        </div>
        {free === true && <small className="ok-text">Kullanılabilir</small>}
        {free === false && <small className="err-text">Bu ad alınmış</small>}
      </label>
      <p className="small-text muted">Paylaşımların ve erişimlerin olduğu gibi kalır. Seni yeni adınla bulurlar.</p>
      {msg && <div className={msg.ok ? 'ok-text' : 'err-text'}>{msg.text}</div>}
      <div className="row-btns">
        <button type="button" className="btn" onClick={() => setEdit(false)}>
          Vazgeç
        </button>
        <button className="btn primary" type="submit" disabled={busy || free === false || norm === s.me} data-testid="username-save">
          {busy ? 'Kaydediliyor…' : 'Kaydet'}
        </button>
      </div>
    </form>
  )
}
