import { useState } from 'react'
import { signOut, supabase, syncNow, useSync } from './sync'

export function SyncBadge() {
  const s = useSync()
  const [open, setOpen] = useState(false)
  let label = '☁ Giriş yap'
  let cls = 'off'
  if (s.session) {
    if (s.phase === 'calisiyor') (label = '⟳ Eşitleniyor'), (cls = 'run')
    else if (s.phase === 'cevrimdisi') (label = s.pending ? `⏸ ${s.pending} bekliyor` : '⏸ Çevrimdışı'), (cls = 'wait')
    else if (s.phase === 'hata') (label = '⚠ Senkron hatası'), (cls = 'err')
    else if (s.pending) (label = `⏳ ${s.pending} bekliyor`), (cls = 'wait')
    else (label = '☁ Bulutta'), (cls = 'ok')
  }
  return (
    <>
      <button className={`sync-badge ${cls}`} onClick={() => setOpen(true)} data-testid="sync-badge">
        {label}
      </button>
      {open && <AccountSheet onClose={() => setOpen(false)} />}
    </>
  )
}

function AccountSheet({ onClose }: { onClose: () => void }) {
  const s = useSync()
  const [mode, setMode] = useState<'giris' | 'kayit'>('giris')
  const [email, setEmail] = useState('')
  const [pass, setPass] = useState('')
  const [user, setUser] = useState('')
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)

  const submit = async () => {
    setMsg(null)
    if (!email.trim() || pass.length < 6) return setMsg({ ok: false, text: 'E-posta ve en az 6 karakterli şifre gir.' })
    if (!navigator.onLine) return setMsg({ ok: false, text: 'Giriş için bir kere internet gerekiyor.' })
    setBusy(true)
    try {
      if (mode === 'kayit') {
        const { data, error } = await supabase.auth.signUp({
          email: email.trim(),
          password: pass,
          options: { data: { username: user.trim() || undefined }, emailRedirectTo: location.origin + location.pathname },
        })
        if (error) throw error
        if (!data.session) setMsg({ ok: true, text: 'Kayıt oluşturuldu. E-postana gelen onay bağlantısına tıkla, sonra buradan giriş yap.' })
      } else {
        const { error } = await supabase.auth.signInWithPassword({ email: email.trim(), password: pass })
        if (error) throw error
      }
    } catch (e) {
      const m = e instanceof Error ? e.message : String(e)
      setMsg({
        ok: false,
        text: /Invalid login/i.test(m)
          ? 'E-posta ya da şifre hatalı.'
          : /not confirmed/i.test(m)
            ? 'E-posta henüz onaylanmamış. Gelen kutundaki bağlantıya tıkla.'
            : /already registered/i.test(m)
              ? 'Bu e-posta zaten kayıtlı, giriş yap.'
              : m,
      })
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="sheet-back" onClick={onClose}>
      <div className="bottom-sheet" onClick={(e) => e.stopPropagation()} data-testid="account-sheet">
        <div className="sheet-head">
          <strong>{s.session ? 'Hesap ve bulut' : mode === 'giris' ? 'Giriş yap' : 'Hesap oluştur'}</strong>
          <button className="icon-btn" onClick={onClose} aria-label="Kapat">
            ✕
          </button>
        </div>

        {s.session ? (
          <>
            <p>
              <b>{s.session.user.email}</b>
            </p>
            <p className="muted small-text">
              Verilerin önce bu cihaza kaydedilir, internet olduğunda kendiliğinden buluta gönderilir.
              {s.lastOk && ` Son eşitleme: ${new Date(s.lastOk).toLocaleTimeString('tr')}.`}
            </p>
            {s.pending > 0 && <p>⏳ {s.pending} kayıt gönderilmeyi bekliyor.</p>}
            {s.phase === 'hata' && <p className="err-text">Hata: {s.message}</p>}
            <div className="inline-add">
              <button className="btn primary" onClick={() => void syncNow()} disabled={s.phase === 'calisiyor'}>
                {s.phase === 'calisiyor' ? 'Eşitleniyor…' : 'Şimdi eşitle'}
              </button>
              <button
                className="btn danger"
                onClick={async () => {
                  if (!confirm('Çıkış yapılsın mı? Bu cihazdaki kopyalar silinir, bulutta kalır.')) return
                  const err = await signOut()
                  if (err) alert(err)
                  else onClose()
                }}
              >
                Çıkış yap
              </button>
            </div>
          </>
        ) : (
          <div className="add-form">
            <p className="muted small-text">
              Giriş yapınca verilerin bulutta saklanır; telefon değişse de kaybolmaz. İnternet yokken de çalışmaya devam edersin.
            </p>
            <input type="email" placeholder="E-posta" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} data-testid="auth-email" />
            <input
              type="password"
              placeholder="Şifre (en az 6 karakter)"
              autoComplete={mode === 'giris' ? 'current-password' : 'new-password'}
              value={pass}
              onChange={(e) => setPass(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && void submit()}
              data-testid="auth-pass"
            />
            {mode === 'kayit' && <input placeholder="Kullanıcı adı (örn. alp_sef)" value={user} onChange={(e) => setUser(e.target.value)} />}
            {msg && <div className={msg.ok ? 'ok-text' : 'err-text'}>{msg.text}</div>}
            <button className="btn primary" disabled={busy} onClick={() => void submit()} data-testid="auth-submit">
              {busy ? 'Bekle…' : mode === 'giris' ? 'Giriş yap' : 'Hesap oluştur'}
            </button>
            <button className="btn" onClick={() => (setMode(mode === 'giris' ? 'kayit' : 'giris'), setMsg(null))}>
              {mode === 'giris' ? 'Hesabın yok mu? Hesap oluştur' : 'Zaten hesabın var mı? Giriş yap'}
            </button>
          </div>
        )}
      </div>
    </div>
  )
}
