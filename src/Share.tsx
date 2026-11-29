import { toSignup } from './Shell'
import { useCallback, useEffect, useState } from 'react'
import { supabase, syncSoon, useSync, type Role } from './sync'
import { SyncBadge } from './Account'

interface Grant {
  id: string
  owner_id: string
  requester_id: string
  status: 'bekliyor' | 'onaylandi' | 'reddedildi'
  role: Role
  created_at: string
}

const ROLE_LABEL: Record<Role, string> = { izleyici: 'Sadece görüntüleme', duzenleyici: 'Düzenleme' }

export function ShareScreen() {
  const s = useSync()
  const uid = s.session?.user.id
  const [grants, setGrants] = useState<Grant[] | null>(null)
  const [names, setNames] = useState<Record<string, string>>({})
  const [err, setErr] = useState('')
  const [q, setQ] = useState('')
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const [noRole, setNoRole] = useState(false)

  const load = useCallback(async () => {
    setErr('')
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    let res: { data: any[] | null; error: { message: string } | null } = await supabase
      .from('access_grants')
      .select('id, owner_id, requester_id, status, role, created_at')
      .order('created_at', { ascending: false })
    if (res.error && /role/.test(res.error.message)) {
      setNoRole(true)
      res = await supabase.from('access_grants').select('id, owner_id, requester_id, status, created_at').order('created_at', { ascending: false })
    }
    if (res.error) {
      setErr(/fetch|network/i.test(res.error.message) ? 'İnternet bağlantısı gerekiyor.' : res.error.message)
      return
    }
    const list = (res.data ?? []).map((g) => ({ ...g, role: g.role ?? 'izleyici' })) as Grant[]
    setGrants(list)
    const ids = [...new Set(list.flatMap((g) => [g.owner_id, g.requester_id]))].filter((x) => x !== uid)
    if (ids.length) {
      const { data } = await supabase.from('profiles').select('id, username, full_name').in('id', ids)
      const n: Record<string, string> = {}
      for (const p of data ?? []) n[p.id] = p.username + (p.full_name ? ` (${p.full_name})` : '')
      setNames(n)
    }
  }, [uid])

  useEffect(() => {
    void load()
  }, [load])

  const act = async (fn: () => PromiseLike<{ error: { message: string } | null }>, ok?: string) => {
    setMsg(null)
    const { error } = await fn()
    if (error) setMsg({ ok: false, text: /role/.test(error.message) ? 'Bulut veritabanının güncellenmesi gerekiyor (göç 004).' : error.message })
    else if (ok) setMsg({ ok: true, text: ok })
    await load()
    syncSoon(300)
  }

  const request = async () => {
    const u = q.trim().replace(/^@/, '')
    if (!u) return
    setBusy(true)
    setMsg(null)
    try {
      const { data, error } = await supabase.rpc('find_user', { p_username: u })
      if (error) throw error
      const found = (data as { id: string; username: string }[] | null)?.[0]
      if (!found) {
        setMsg({ ok: false, text: `@${u} bulunamadı. Kullanıcı adını tam ve doğru yaz (büyük-küçük harf fark etmez).` })
        return
      }
      const { error: e2 } = await supabase.from('access_grants').insert({ owner_id: found.id })
      if (e2) {
        setMsg({ ok: false, text: /duplicate|unique/i.test(e2.message) ? `@${found.username} için zaten bir isteğin var.` : e2.message })
      } else {
        setMsg({ ok: true, text: `@${found.username} hesabına erişim isteği gönderildi. Onaylayınca projeleri ana ekranında görünecek.` })
        setQ('')
      }
      await load()
    } catch (e) {
      const m = e instanceof Error ? e.message : String(e)
      setMsg({ ok: false, text: /fetch|network/i.test(m) ? 'İnternet bağlantısı gerekiyor.' : m })
    } finally {
      setBusy(false)
    }
  }

  const mine = (grants ?? []).filter((g) => g.requester_id === uid)
  const toMe = (grants ?? []).filter((g) => g.owner_id === uid)
  const pending = toMe.filter((g) => g.status === 'bekliyor')
  const approved = toMe.filter((g) => g.status === 'onaylandi')
  const name = (id: string) => (names[id] ? `@${names[id]}` : 'kullanıcı')

  if (!uid)
    return (
      <div className="page">
        <header className="topbar">
          <a className="icon-btn" href="#/m" aria-label="Geri">
            ←
          </a>
          <div className="top-title">
            <strong>Paylaşım ve erişim</strong>
          </div>
        </header>
        <main>
          <section className="card guest-card">
            <b>Paylaşım için hesap gerekli</b>
            <p className="small-text muted">Başkasının projesine erişmek ya da kendi projeni paylaşmak için ücretsiz hesap aç. Misafir olarak girdiğin veriler hesabına taşınır.</p>
            <button className="btn primary" onClick={() => toSignup()}>
              Hesap oluştur ya da giriş yap
            </button>
          </section>
        </main>
      </div>
    )

  return (
    <div className="page">
      <header className="topbar">
        <a className="icon-btn" href="#/m" aria-label="Geri">
          ←
        </a>
        <div className="top-title">
          <small>{s.me ? `@${s.me}` : ''}</small>
          <strong>Paylaşım ve erişim</strong>
        </div>
        <SyncBadge />
      </header>
      <main>
        {err && <p className="err-text">{err}</p>}
        {noRole && <p className="notice">Bulut veritabanı henüz güncellenmedi; yetki türü (görüntüleme/düzenleme) seçimi göç 004 çalıştırılınca açılır. Şimdilik herkes sadece görüntüler.</p>}

        <section className="card">
          <h3>Bir hesaba erişim iste</h3>
          <p className="muted small-text">Karşı taraf onaylayınca projeleri senin ana ekranında “Paylaşılan” olarak görünür. Ne yapabileceğini (görüntüleme / düzenleme) o belirler.</p>
          <div className="inline-add">
            <div className="prefix-input grow">
              <span>@</span>
              <input value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && void request()} placeholder="kullanici_adi" autoCapitalize="none" autoCorrect="off" aria-label="Kullanıcı adı" data-testid="share-user" />
            </div>
            <button className="btn primary" disabled={busy} onClick={() => void request()} data-testid="share-request">
              İstek gönder
            </button>
          </div>
          {msg && <div className={msg.ok ? 'ok-text' : 'err-text'}>{msg.text}</div>}
          {s.me && <p className="muted small-text">Senin kullanıcı adın: <b>@{s.me}</b> — başkaları sana bununla istek gönderir.</p>}
        </section>

        <section className="card">
          <h3>
            Hesabıma erişim istekleri {pending.length > 0 && <span className="cnt red">{pending.length}</span>}
          </h3>
          {grants === null && !err && <p className="muted">Yükleniyor…</p>}
          {grants && pending.length === 0 && <p className="muted small-text">Bekleyen istek yok.</p>}
          {pending.map((g) => (
            <div key={g.id} className="grant">
              <div>
                <b>{name(g.requester_id)}</b> hesabına erişmek istiyor
                <br />
                <small className="muted">{new Date(g.created_at).toLocaleDateString('tr')}</small>
              </div>
              <div className="inline-add no-margin wrap">
                <button className="btn small primary" onClick={() => void act(() => supabase.from('access_grants').update({ status: 'onaylandi', role: 'izleyici', decided_at: new Date().toISOString() }).eq('id', g.id), 'Onaylandı: sadece görüntüleme.')} data-testid="approve-view">
                  Onayla · görüntüleme
                </button>
                <button className="btn small" onClick={() => void act(() => supabase.from('access_grants').update({ status: 'onaylandi', role: 'duzenleyici', decided_at: new Date().toISOString() }).eq('id', g.id), 'Onaylandı: düzenleme yetkisiyle.')}>
                  Onayla · düzenleme
                </button>
                <button className="btn small danger" onClick={() => void act(() => supabase.from('access_grants').update({ status: 'reddedildi', decided_at: new Date().toISOString() }).eq('id', g.id), 'Reddedildi.')}>
                  Reddet
                </button>
              </div>
            </div>
          ))}
        </section>

        <section className="card">
          <h3>Hesabıma erişenler</h3>
          {grants && approved.length === 0 && <p className="muted small-text">Kimse erişmiyor.</p>}
          {approved.map((g) => (
            <div key={g.id} className="grant">
              <div className="grow">
                <b>{name(g.requester_id)}</b>
              </div>
              <div className="inline-add no-margin wrap">
                <select
                  value={g.role}
                  onChange={(e) => void act(() => supabase.from('access_grants').update({ role: e.target.value }).eq('id', g.id), 'Yetki güncellendi.')}
                  aria-label="Yetki"
                  disabled={noRole}
                >
                  <option value="izleyici">{ROLE_LABEL.izleyici}</option>
                  <option value="duzenleyici">{ROLE_LABEL.duzenleyici}</option>
                </select>
                <button
                  className="btn small danger"
                  onClick={() => confirm(`${name(g.requester_id)} artık hesabına erişemesin mi?`) && void act(() => supabase.from('access_grants').delete().eq('id', g.id), 'Erişim kaldırıldı.')}
                >
                  Erişimi kaldır
                </button>
              </div>
            </div>
          ))}
          <p className="muted small-text">
            <b>Sadece görüntüleme:</b> projelerini, paftaları, eksikleri, testleri görür; rapor alabilir, hiçbir şeyi değiştiremez.
            <br />
            <b>Düzenleme:</b> eksik ekleyip kapatabilir, fotoğraf, test ve kayıt girebilir. Kalıcı silme her zaman sadece sende.
          </p>
        </section>

        <section className="card">
          <h3>Eriştiğim hesaplar</h3>
          {grants && mine.length === 0 && <p className="muted small-text">Henüz kimseye istek göndermedin.</p>}
          {mine.map((g) => (
            <div key={g.id} className="grant">
              <div className="grow">
                <b>{name(g.owner_id)}</b>
                <br />
                <small className={g.status === 'onaylandi' ? 'ok-text' : g.status === 'reddedildi' ? 'err-text' : 'muted'}>
                  {g.status === 'onaylandi' ? `Onaylandı · ${ROLE_LABEL[g.role]}` : g.status === 'reddedildi' ? 'Reddedildi' : 'Onay bekliyor'}
                </small>
              </div>
              <button className="btn small" onClick={() => confirm(g.status === 'onaylandi' ? 'Bu hesaba erişimden çıkılsın mı?' : 'İstek geri çekilsin mi?') && void act(() => supabase.from('access_grants').delete().eq('id', g.id))}>
                {g.status === 'onaylandi' ? 'Erişimden çık' : g.status === 'bekliyor' ? 'İsteği geri çek' : 'Sil'}
              </button>
            </div>
          ))}
        </section>
      </main>
    </div>
  )
}
