import { askConfirm } from './Ask'
import { toSignup } from './Shell'
import { useCallback, useEffect, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { supabase, syncSoon, useSync, type Role } from './sync'
import { SyncBadge } from './Account'
import { db } from './db'
import { BottomSheet } from './Files'
import { DEFAULT_MODULES, EDIT_ROWS, MODULES, levelsOf, scopeFromLevels, scopeSummary, type EditKey, type Level, type Scope } from './scopes'
import { trCompare } from './util'

interface Grant {
  id: string
  owner_id: string
  requester_id: string
  status: 'bekliyor' | 'onaylandi' | 'reddedildi'
  role: Role
  created_at: string
  projects: string[] | null
  modules: string[] | null
  edit_modules: string[] | null
  expires_at: string | null
}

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
  const [noScope, setNoScope] = useState(false)
  const [edit, setEdit] = useState<Grant | null>(null)
  const myProjects = useLiveQuery(() => db.units.filter((u) => !u.parent_id && !u.deleted_at && (u.owner_id === uid || u.owner_id === 'local')).toArray(), [uid]) ?? []
  const pname = (id: string) => myProjects.find((p) => p.id === id)?.name

  const load = useCallback(async () => {
    setErr('')
    if (!navigator.onLine) return setErr('İnternet bağlantısı gerekiyor. Bağlanınca bu sayfa kendiliğinden yenilenir.')
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    let res: { data: any[] | null; error: { message: string } | null } = await supabase
      .from('access_grants')
      .select('id, owner_id, requester_id, status, role, created_at, projects, modules, edit_modules, expires_at')
      .order('created_at', { ascending: false })
    if (res.error && /edit_modules/.test(res.error.message)) {
      res = await supabase.from('access_grants').select('id, owner_id, requester_id, status, role, created_at, projects, modules, expires_at').order('created_at', { ascending: false })
    }
    if (res.error && /projects|modules|expires_at/.test(res.error.message)) {
      setNoScope(true)
      res = await supabase.from('access_grants').select('id, owner_id, requester_id, status, role, created_at').order('created_at', { ascending: false })
    }
    if (res.error && /role/.test(res.error.message)) {
      setNoRole(true)
      res = await supabase.from('access_grants').select('id, owner_id, requester_id, status, created_at').order('created_at', { ascending: false })
    }
    if (res.error) {
      setErr(/fetch|network/i.test(res.error.message) ? 'İnternet bağlantısı gerekiyor.' : res.error.message)
      return
    }
    const list = (res.data ?? []).map((g) => ({ projects: null, modules: null, edit_modules: null, expires_at: null, ...g, role: g.role ?? 'izleyici' })) as Grant[]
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
    const on = () => void load()
    window.addEventListener('online', on)
    return () => window.removeEventListener('online', on)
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
            <p className="small-text muted">Başkasının projesine erişmek ya da kendi projeni paylaşmak için ücretsiz hesap aç. Denerken girdiğin kayıtlar da hesabına aktarılır.</p>
            <button className="btn primary" onClick={() => toSignup()}>
              Hesap aç ya da giriş yap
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
        {noScope && <p className="notice">Bulut veritabanı henüz güncellenmedi; erişim sınırları (proje, bölüm, süre) göç 009 çalıştırılınca açılır.</p>}
        {noRole && <p className="notice">Bulut veritabanı henüz güncellenmedi; yetki türü (görüntüleme/düzenleme) seçimi göç 004 çalıştırılınca açılır. Şimdilik herkes sadece görüntüler.</p>}

        <section className="card">
          <h3>Bir hesaba erişim iste</h3>
          <p className="muted small-text">Karşı taraf onaylayınca projeleri senin ana ekranında “Paylaşılan” olarak görünür. Hangi projeleri, neleri ve ne kadar süre göreceğini o belirler.</p>
          <div className="inline-add">
            <div className="prefix-input grow">
              <span>@</span>
              <input
                value={q}
                onChange={(e) => setQ(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && void request()}
                placeholder="kullanici_adi"
                autoCapitalize="none"
                autoCorrect="off"
                aria-label="Kullanıcı adı"
                data-testid="share-user"
              />
            </div>
            <button className="btn primary" disabled={busy} onClick={() => void request()} data-testid="share-request">
              İstek gönder
            </button>
          </div>
          {msg && <div className={msg.ok ? 'ok-text' : 'err-text'}>{msg.text}</div>}
          {s.me && (
            <p className="muted small-text">
              Senin kullanıcı adın: <b>@{s.me}</b> — başkaları sana bununla istek gönderir.
            </p>
          )}
        </section>

        <section className="card">
          <h3>Hesabıma erişim istekleri {pending.length > 0 && <span className="cnt red">{pending.length}</span>}</h3>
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
                <button className="btn small primary" onClick={() => setEdit(g)} data-testid="approve-open">
                  Sınırları belirle ve onayla
                </button>
                <button
                  className="btn small danger"
                  onClick={() => void act(() => supabase.from('access_grants').update({ status: 'reddedildi', decided_at: new Date().toISOString() }).eq('id', g.id), 'Reddedildi.')}
                >
                  Reddet
                </button>
              </div>
            </div>
          ))}
        </section>

        <section className="card">
          <h3>Hesabıma erişenler</h3>
          {grants && approved.length === 0 && <p className="muted small-text">Kimse erişmiyor.</p>}
          {approved.map((g) => {
            const sum = scopeSummary(g, pname)
            const expired = !!g.expires_at && new Date(g.expires_at).getTime() <= Date.now()
            return (
              <div key={g.id} className={`grant${expired ? ' expired' : ''}`} data-testid="grant-row">
                <div className="grow">
                  <b>{name(g.requester_id)}</b>
                  <div className="scope-tags">
                    {sum.map((t, i) => (
                      <span key={i} className={`scope-tag${t === 'Süresi doldu' ? ' late' : t === 'Tam erişim' ? ' wide' : ''}`}>
                        {t}
                      </span>
                    ))}
                  </div>
                </div>
                <div className="inline-add no-margin wrap">
                  <button className="btn small" onClick={() => setEdit(g)} disabled={noScope} data-testid="grant-edit">
                    Sınırları düzenle
                  </button>
                  <button
                    className="btn small danger"
                    onClick={async () =>
                      (await askConfirm({ title: 'Erişim kaldırılsın mı?', message: `${name(g.requester_id)} artık hesabındaki projelere erişemez.`, ok: 'Erişimi kaldır', danger: true })) &&
                      void act(() => supabase.from('access_grants').delete().eq('id', g.id), 'Erişim kaldırıldı.')
                    }
                  >
                    Erişimi kaldır
                  </button>
                </div>
              </div>
            )
          })}
          <p className="muted small-text">
            Neleri göreceğini, hangi projelere gireceğini ve ne kadar süre erişeceğini sen belirlersin. Sınırları daraltırsan, karşı tarafın cihazındaki kopyalar da silinir. Kalıcı silme her zaman
            sadece sende.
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
                  {g.status === 'onaylandi' ? 'Onaylandı' : g.status === 'reddedildi' ? 'Reddedildi' : 'Onay bekliyor'}
                </small>
                {g.status === 'onaylandi' && (
                  <div className="scope-tags">
                    {scopeSummary(g, () => undefined).map((t, i) => (
                      <span key={i} className={`scope-tag${t === 'Süresi doldu' ? ' late' : ''}`}>
                        {t}
                      </span>
                    ))}
                  </div>
                )}
              </div>
              <button
                className="btn small"
                onClick={async () =>
                  (await askConfirm(
                    g.status === 'onaylandi'
                      ? { title: 'Erişimden çıkılsın mı?', message: 'Bu hesabın projeleri artık sende görünmez.', ok: 'Erişimden çık', danger: true }
                      : { title: 'İstek geri çekilsin mi?', message: 'Karşı tarafa giden istek silinir.', ok: 'Geri çek' },
                  )) && void act(() => supabase.from('access_grants').delete().eq('id', g.id))
                }
              >
                {g.status === 'onaylandi' ? 'Erişimden çık' : g.status === 'bekliyor' ? 'İsteği geri çek' : 'Sil'}
              </button>
            </div>
          ))}
        </section>
      </main>
      {edit && (
        <GrantSheet
          grant={edit}
          who={name(edit.requester_id)}
          projects={myProjects}
          onClose={() => setEdit(null)}
          onSave={async (sc) => {
            const wasPending = edit.status === 'bekliyor'
            setEdit(null)
            await act(
              () =>
                supabase
                  .from('access_grants')
                  .update(
                    noScope
                      ? { status: 'onaylandi', role: sc.role, decided_at: new Date().toISOString() }
                      : {
                          status: 'onaylandi',
                          role: sc.role,
                          projects: sc.projects,
                          modules: sc.modules,
                          edit_modules: sc.edit_modules ?? null,
                          expires_at: sc.expires_at,
                          ...(wasPending ? { decided_at: new Date().toISOString() } : {}),
                        },
                  )
                  .eq('id', edit.id),
              wasPending ? 'Onaylandı. Sadece seçtiğin sınırlar içinde görebilir.' : 'Sınırlar güncellendi.',
            )
          }}
        />
      )}
    </div>
  )
}

/* ---------- Sınırlar: hangi projeler, neler, hangi yetki, ne kadar süre ---------- */

function GrantSheet({ grant, who, projects, onClose, onSave }: { grant: Grant; who: string; projects: { id: string; name: string }[]; onClose: () => void; onSave: (s: Scope) => Promise<void> }) {
  const fresh = grant.status === 'bekliyor'
  const sorted = [...projects].sort((a, b) => trCompare(a.name, b.name))
  const current = (() => {
    try {
      return JSON.parse(localStorage.getItem('sp:project') ?? 'null') as string | null
    } catch {
      return null
    }
  })()
  // Her bölüm için görmez / görür / düzenler
  const [lv, setLv] = useState<Record<EditKey, Level>>(() => (fresh && !grant.modules ? levelsOf({ role: 'izleyici', modules: DEFAULT_MODULES, edit_modules: [] }) : levelsOf(grant)))
  const [all, setAll] = useState(fresh ? false : grant.projects === null)
  const [picked, setPicked] = useState<string[]>(
    () => grant.projects ?? (fresh ? (current && sorted.some((p) => p.id === current) ? [current] : sorted.slice(0, 1).map((p) => p.id)) : sorted.map((p) => p.id)),
  )
  const initialDays = grant.expires_at ? 'tarih' : 'suresiz'
  const [exp, setExp] = useState<'suresiz' | '7' | '30' | '90' | 'tarih'>(initialDays)
  const [date, setDate] = useState(grant.expires_at ? grant.expires_at.slice(0, 10) : '')
  const toggle = <T,>(list: T[], v: T) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v])
  const expiresAt = () => {
    if (exp === 'suresiz') return null
    if (exp === 'tarih') return date ? new Date(date + 'T23:59:59').toISOString() : null
    return new Date(Date.now() + Number(exp) * 864e5).toISOString()
  }
  const valid = (all || picked.length > 0) && (exp !== 'tarih' || !!date)
  const fields = scopeFromLevels(lv)
  const preview = scopeSummary({ ...fields, projects: all ? null : picked, expires_at: expiresAt() }, (id) => projects.find((p) => p.id === id)?.name)
  const allAt = (l: Level) => EDIT_ROWS.every((r) => lv[r.k] === l || (r.k === 'yapi' && l === 'gor' && lv.yapi === 'gor'))
  const preset: 'tam' | 'gor' | 'ozel' = allAt('duzenle') ? 'tam' : allAt('gor') ? 'gor' : 'ozel'
  const setAllTo = (l: Level) => setLv(Object.fromEntries(EDIT_ROWS.map((r) => [r.k, l])) as Record<EditKey, Level>)
  return (
    <BottomSheet title={fresh ? `${who} için erişim` : `${who} · sınırlar`} onClose={onClose} testid="grant-sheet">
      <h4 className="section-label">YETKİ</h4>
      <div className="seg">
        <button className={`seg-btn${preset === 'tam' ? ' on dark' : ''}`} onClick={() => setAllTo('duzenle')} data-testid="preset-full">
          Tam erişim
        </button>
        <button className={`seg-btn${preset === 'gor' ? ' on dark' : ''}`} onClick={() => setAllTo('gor')} data-testid="preset-view">
          Sadece görüntüleme
        </button>
        <button className={`seg-btn${preset === 'ozel' ? ' on dark' : ''}`} disabled={preset !== 'ozel'} data-testid="preset-custom">
          Özel
        </button>
      </div>
      <div className="perm-table" data-testid="perm-table">
        {EDIT_ROWS.map((r) => (
          <div key={r.k} className="perm-row">
            <span className="grow">
              <b>{r.label}</b>
              <small className="muted">{r.sub}</small>
            </span>
            <div className="seg mini" role="radiogroup" aria-label={r.label}>
              {(r.k === 'yapi' ? (['gor', 'duzenle'] as Level[]) : (['yok', 'gor', 'duzenle'] as Level[])).map((l) => (
                <button
                  key={l}
                  role="radio"
                  aria-checked={lv[r.k] === l}
                  className={`seg-btn${lv[r.k] === l ? ` on lv-${l}` : ''}`}
                  onClick={() => setLv({ ...lv, [r.k]: l })}
                  data-testid={`perm-${r.k}-${l}`}
                >
                  {{ yok: 'Görmez', gor: 'Görür', duzenle: 'Düzenler' }[l]}
                </button>
              ))}
            </div>
          </div>
        ))}
      </div>
      <p className="muted small-text">Düzenleyebildiği yerde ekler, değiştirir ve çöp kutusuna atar. Kalıcı silme yalnızca sende.</p>

      <h4 className="section-label">PROJELER</h4>
      <label className="check-line">
        <input type="radio" checked={!all} onChange={() => setAll(false)} /> Sadece seçtiklerim
      </label>
      {!all && (
        <div className="scope-list">
          {sorted.length === 0 && <p className="muted small-text">Henüz projen yok.</p>}
          {sorted.map((p) => (
            <label key={p.id} className="check-line indent">
              <input type="checkbox" checked={picked.includes(p.id)} onChange={() => setPicked(toggle(picked, p.id))} data-testid="scope-project" /> {p.name}
            </label>
          ))}
        </div>
      )}
      <label className="check-line">
        <input type="radio" checked={all} onChange={() => setAll(true)} data-testid="scope-all-projects" /> Tüm projelerim <small className="muted">(ileride açacakların da dahil)</small>
      </label>

      <h4 className="section-label">SÜRE</h4>
      <div className="chip-row">
        {(
          [
            ['suresiz', 'Süresiz'],
            ['7', '1 hafta'],
            ['30', '1 ay'],
            ['90', '3 ay'],
          ] as const
        ).map(([k, l]) => (
          <button key={k} className={`chip${exp === k ? ' on' : ''}`} onClick={() => setExp(k)} data-testid={`exp-${k}`}>
            {l}
          </button>
        ))}
        <label className={`chip date-chip${exp === 'tarih' ? ' on' : ''}`}>
          Tarihe kadar
          <input type="date" value={date} min={new Date().toISOString().slice(0, 10)} onChange={(e) => (setDate(e.target.value), setExp('tarih'))} aria-label="Bitiş tarihi" />
        </label>
      </div>

      <div className="scope-preview">
        <small className="muted">Özet</small>
        <div className="scope-tags">
          {preview.map((t, i) => (
            <span key={i} className="scope-tag">
              {t}
            </span>
          ))}
        </div>
      </div>
      <button className="btn primary wide" disabled={!valid} onClick={() => void onSave({ ...fields, projects: all ? null : picked, expires_at: expiresAt() })} data-testid="grant-save">
        {fresh ? 'Onayla' : 'Kaydet'}
      </button>
    </BottomSheet>
  )
}
