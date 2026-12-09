import { useEffect, useState } from 'react'
import { BottomSheet } from './Files'
import { signOut, supabase, useSync } from './sync'

/*
 * Hesabı silme: önce ne silinip ne kalacağı anlatılır, sonra e-postaya tek kullanımlık kod gönderilir.
 * Kod doğrulanmadan sunucu silmez (hesap-sil fonksiyonu son 15 dakikadaki kod doğrulamasını arar).
 */
export function DeleteAccountSheet({ onClose }: { onClose: () => void }) {
  const s = useSync()
  const email = s.session?.user.email ?? ''
  const [step, setStep] = useState<'bilgi' | 'kod'>('bilgi')
  const [info, setInfo] = useState<{ projects: number; viewers: number } | null>(null)
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<string | null>(null)
  const [wait, setWait] = useState(0)

  useEffect(() => {
    void supabase.functions
      .invoke('hesap-sil', { body: { op: 'info' } })
      .then(({ data }) => {
        if (data && typeof data.projects === 'number') setInfo(data)
      })
      .catch(() => undefined)
  }, [])
  useEffect(() => {
    if (wait <= 0) return
    const t = window.setTimeout(() => setWait(wait - 1), 1000)
    return () => window.clearTimeout(t)
  }, [wait])

  const send = async () => {
    setMsg(null)
    if (!navigator.onLine) return setMsg('Hesabı silmek için internet bağlantısı gerekiyor.')
    setBusy(true)
    const { error } = await supabase.auth.signInWithOtp({ email, options: { shouldCreateUser: false } })
    setBusy(false)
    if (error) {
      setMsg(/rate|seconds|security purposes/i.test(error.message) ? 'Çok sık kod istendi. Biraz bekleyip tekrar dene.' : 'Kod gönderilemedi. İnternetini kontrol edip tekrar dene.')
      return
    }
    setCode('')
    setStep('kod')
    setWait(60)
  }

  const remove = async () => {
    setMsg(null)
    if (!navigator.onLine) return setMsg('Hesabı silmek için internet bağlantısı gerekiyor.')
    setBusy(true)
    const { error } = await supabase.auth.verifyOtp({ email, token: code.trim(), type: 'email' })
    if (error) {
      setBusy(false)
      setMsg('Kod yanlış ya da süresi dolmuş. Kontrol et ya da yeni kod iste.')
      return
    }
    const { data, error: fe } = await supabase.functions.invoke('hesap-sil', { body: { op: 'delete' } })
    if (fe || !data?.ok) {
      setBusy(false)
      setMsg('Hesap silinemedi; hiçbir şey silinmedi. Biraz sonra tekrar dene.')
      return
    }
    // Hesap artık yok: oturumu yalnızca bu cihazda kapat ve cihazdaki kopyaları temizle
    try {
      sessionStorage.setItem('sp:flash', 'Hesabın ve projelerin silindi.')
    } catch {
      /* yok say */
    }
    await supabase.auth.signOut({ scope: 'local' }).catch(() => undefined)
    await signOut(true)
    location.hash = '#/'
    onClose()
  }

  return (
    <BottomSheet title="Hesabı sil" onClose={busy ? () => undefined : onClose} testid="delete-account">
      {step === 'bilgi' ? (
        <div className="stack">
          <p className="small-text">
            <b>Bu işlem geri alınamaz.</b> Silinecekler:
          </p>
          <ul className="small-text plain-list">
            <li>Sahibi olduğun {info ? `${info.projects} proje` : 'projeler'} ve içindeki her şey: paftalar, eksikler, fotoğraflar, dosyalar, kayıtlar</li>
            <li>Taşeron linklerin, verdiğin ve aldığın erişimler</li>
            <li>Hesabın ve kullanıcı adın</li>
          </ul>
          <p className="small-text">
            <b>Silinmeyenler:</b> Erişim verildiği başka hesapların projelerinde eklediğin ve düzenlediğin her şey o projelerde kalır.
          </p>
          {info && info.viewers > 0 && <p className="err-text">Projelerine şu an {info.viewers} kişi erişiyor; onlar da erişimi kaybeder.</p>}
          {msg && <p className="err-text">{msg}</p>}
          <button className="btn danger" onClick={() => void send()} disabled={busy} data-testid="delete-send">
            {busy ? 'Gönderiliyor…' : 'E-postama onay kodu gönder'}
          </button>
          <button className="btn" onClick={onClose} disabled={busy}>
            Vazgeç
          </button>
        </div>
      ) : (
        <form
          className="stack"
          onSubmit={(e) => {
            e.preventDefault()
            void remove()
          }}
        >
          <p className="small-text">
            <b>{email}</b> adresine 6 haneli bir kod gönderdik. Gelmediyse gereksiz (spam) klasörüne de bak.
          </p>
          <input
            className="code-input"
            value={code}
            onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 10))}
            inputMode="numeric"
            autoComplete="one-time-code"
            placeholder="••••••"
            aria-label="Onay kodu"
            autoFocus
            data-testid="delete-code"
          />
          {msg && <p className="err-text">{msg}</p>}
          <button className="btn danger" type="submit" disabled={busy || code.length < 6} data-testid="delete-confirm">
            {busy ? 'Siliniyor…' : 'Hesabımı kalıcı olarak sil'}
          </button>
          <div className="code-links">
            <button type="button" className="link-btn" disabled={busy} onClick={() => (setStep('bilgi'), setMsg(null))}>
              ← Geri
            </button>
            <button type="button" className="link-btn" disabled={wait > 0 || busy} onClick={() => void send()}>
              {wait > 0 ? `Yeni kod (${wait} sn)` : 'Yeni kod gönder'}
            </button>
          </div>
        </form>
      )}
    </BottomSheet>
  )
}
