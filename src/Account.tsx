import { useState } from 'react'
import { signOut, syncNow, useSync } from './sync'
import { CloudButton, toSignup } from './Shell'

export function SyncBadge() {
  return <CloudButton />
}

export function OldSyncBadge() {
  const s = useSync()
  const [open, setOpen] = useState(false)
  let label = 'Bulutta'
  let cls = 'ok'
  if (s.phase === 'calisiyor') (label = 'Eşitleniyor'), (cls = 'run')
  else if (s.phase === 'cevrimdisi') (label = s.pending ? `${s.pending} bekliyor` : 'Çevrimdışı'), (cls = 'wait')
  else if (s.phase === 'hata') (label = 'Senkron hatası'), (cls = 'err')
  else if (s.pending) (label = `${s.pending} bekliyor`), (cls = 'wait')
  return (
    <>
      <button className={`sync-badge ${cls}`} onClick={() => setOpen(true)} data-testid="sync-badge" aria-label={`Hesap ve senkron: ${label}`}>
        <span className="sync-dot" />
        {label}
        {s.incoming > 0 && <span className="req-dot" aria-label={`${s.incoming} erişim isteği`}>{s.incoming}</span>}
      </button>
      {open && <AccountSheet onClose={() => setOpen(false)} />}
    </>
  )
}

export function AccountSheet({ onClose }: { onClose: () => void }) {
  const s = useSync()
  if (!s.session)
    return (
      <div className="sheet-back" onClick={onClose}>
        <div className="bottom-sheet" onClick={(e) => e.stopPropagation()} data-testid="account-sheet">
          <div className="sheet-head">
            <strong>Misafir modu</strong>
            <button className="icon-btn" onClick={onClose} aria-label="Kapat">
              ✕
            </button>
          </div>
          <p className="small-text">Girdiğin her şey yalnızca bu cihazda duruyor. Hesap açarsan hepsi olduğu gibi buluta taşınır; başka cihazdan açabilir, projeni paylaşabilir, taşerona link gönderebilirsin.</p>
          <button className="btn primary wide" onClick={() => (onClose(), toSignup())} data-testid="acct-signup">
            Hesap oluştur ya da giriş yap
          </button>
        </div>
      </div>
    )
  return (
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
            if (!confirm('Çıkış yapılsın mı? Bu cihazdaki kopyalar silinir; bulutta kalır.')) return
            const err = await signOut()
            if (err) {
              if (confirm(`${err}\n\nYine de çıkılsın mı? Gönderilmemiş değişiklikler KAYBOLUR.`)) await signOut(true)
              else return
            }
            onClose()
          }}
          data-testid="signout"
        >
          Çıkış yap
        </button>
      </div>
    </div>
  )
}
