import { askConfirm } from './Ask'
import { createPortal } from 'react-dom'
import { isStandalone } from './install'
import { useLiveQuery } from 'dexie-react-hooks'
import { openTour } from './Tour'
import { useDismiss } from './useDismiss'
import { installLabel, useInstallAction } from './Install'
import { useCallback, useEffect, useRef, useState } from 'react'
import { AccountSheet } from './Account'
import { alive, db, exportBackup, type Sheet, type Unit } from './db'
import { loadPref, savePref, useAll, type AllData } from './data'
import { Icon, type IconName } from './Icon'
import { openPdfBlob } from './pdf'
import { canEditOwner, fetchSheetFile, setGuest, signOut, useSync, type SyncState } from './sync'
import { Tree } from './Tree'
import { ThemeSheet } from './Theme'
import { useTheme } from './theme'
import { useTaskBadge, useTasks } from './Tasks'
import { fmtSize, trCompare } from './util'
import { confirmDeleteProject, renameProject } from './projectOps'

/* ---------- Geçerli proje ---------- */

/** Geçerli proje: seçili olan; seçim yoksa her ekranda aynı sırayla ilk proje (sıra no, sonra ad) */
export function currentProjectId(units: Pick<Unit, 'id' | 'parent_id' | 'sort_order' | 'name'>[]): string | null {
  const roots = units.filter((u) => !u.parent_id).sort((a, b) => a.sort_order - b.sort_order || trCompare(a.name, b.name))
  const pid = loadPref<string | null>('project', null)
  return (pid && roots.some((r) => r.id === pid) ? pid : roots[0]?.id) ?? null
}
export function useProjectId(): string | null | undefined {
  const [, tick] = useState(0)
  useEffect(() => {
    const on = () => tick((x) => x + 1)
    window.addEventListener('santiye:project', on)
    return () => window.removeEventListener('santiye:project', on)
  }, [])
  const roots = useLiveQuery(() => db.units.filter((u) => !u.parent_id && !u.deleted_at).toArray(), [])
  if (!roots) return undefined
  return currentProjectId(roots)
}
/** Projeyi seç: tüm ekranlar (kenar menü, özet…) hemen güncellenir */
export function chooseProject(id: string) {
  savePref('project', id)
  window.dispatchEvent(new Event('santiye:project'))
}

/* ---------- Alt menü ---------- */

export type TabKey = 'ozet' | 'yapi' | 'eksik' | 'dosya' | 'daha'
const TABS: { k: TabKey; label: string; icon: IconName; href: (p: string | null) => string }[] = [
  { k: 'ozet', label: 'Özet', icon: 'home', href: () => '#/' },
  { k: 'yapi', label: 'Yapı ağacı', icon: 'tree', href: () => '#/y' },
  { k: 'eksik', label: 'Eksikler', icon: 'pin', href: (p) => (p ? `#/e/${p}/acik` : '#/') },
  { k: 'dosya', label: 'Dosyalar', icon: 'folder', href: (p) => (p ? `#/d/${p}` : '#/') },
  { k: 'daha', label: 'Daha fazla', icon: 'more', href: () => '#/m' },
]

export function BottomNav({ active }: { active: TabKey | null }) {
  const pid = useProjectId() ?? null
  const sync = useSync()
  return (
    <nav className="bottom-nav" aria-label="Ana menü" data-testid="bottom-nav">
      {TABS.map((t) => (
        <a key={t.k} href={t.href(pid)} className={`bn-item${active === t.k ? ' on' : ''}`} aria-current={active === t.k ? 'page' : undefined} data-testid={`nav-${t.k}`}>
          <span className="bn-icon">
            <Icon name={t.icon} size={23} />
            {t.k === 'daha' && sync.incoming > 0 && <i className="bn-dot" aria-label={`${sync.incoming} erişim isteği`} />}
          </span>
          <small>{t.label}</small>
        </a>
      ))}
    </nav>
  )
}

/* ---------- Bulut durumu (sağ üst) ---------- */

export function CloudButton() {
  const s = useSync()
  const [open, setOpen] = useState(false)
  let icon: IconName = 'cloudOk'
  let label = 'Bulutla eşit'
  let cls = 'ok'
  if (!s.session) ((icon = 'phone'), (label = 'Deneme modu: kayıtlar bu cihazda'), (cls = 'guest'))
  else if (s.phase === 'calisiyor') ((icon = 'cloudSync'), (label = 'Eşitleniyor'), (cls = 'run'))
  else if (s.phase === 'cevrimdisi') ((icon = 'cloudOff'), (label = s.pending ? `Çevrimdışı · ${s.pending} değişiklik bekliyor` : 'Çevrimdışı'), (cls = 'wait'))
  else if (s.phase === 'hata') ((icon = 'alert'), (label = 'Eşitlemede sorun var'), (cls = 'err'))
  else if (s.pending) ((icon = 'cloudSync'), (label = `${s.pending} değişiklik gönderilecek`), (cls = 'run'))
  return (
    <>
      <button className={`cloud-btn ${cls}`} onClick={() => setOpen(true)} aria-label={`Hesap ve senkron: ${label}`} title={label} data-testid="sync-badge">
        <Icon name={icon} size={24} />
        {s.incoming > 0 && <i className="bn-dot" />}
      </button>
      {open && <AccountSheet onClose={() => setOpen(false)} />}
    </>
  )
}

/* ---------- Misafir şeridi ve tek seferlik uyarı ---------- */

export function GuestBanner() {
  const s = useSync()
  if (s.session || !s.guest) return null
  return (
    <div className="guest-banner" data-testid="guest-banner">
      <Icon name="phone" size={18} />
      <span className="grow">
        <b>Deneme modu</b> · kayıtların sadece bu cihazda
      </span>
      <button className="btn small primary" onClick={() => toSignup()} data-testid="guest-signup">
        Hesap aç
      </button>
    </div>
  )
}

/** Misafirden hesaba: giriş ekranı "Hesap oluştur" ile açılır; veriler cihazda kalır, ilk girişte hesaba yüklenir. */
export function toSignup() {
  savePref('wasGuest', true)
  savePref('loginMode', 'kayit')
  setGuest(false)
}

export function GuestNudge({ data }: { data: AllData }) {
  const s = useSync()
  const [shown, setShown] = useState(false)
  const done = loadPref('guestWarned', false)
  const sheets = data.sheetsById.size
  const pins = data.pins.length
  useEffect(() => {
    if (s.session || !s.guest || done) return
    // Kısa bir bekleme: örnek proje eklenirken (paftalar tek tek düşerken) uyarı açılmasın.
    // Karşılaştırma tabanı örnek proje bittikten sonra kaydedildiği için zamanlayıcı içinde yeniden okunur.
    const t = window.setTimeout(() => {
      const base = loadPref<{ sheets: number; pins: number }>('guestBase', { sheets: 0, pins: 0 })
      if (sheets > base.sheets || pins >= base.pins + 20) setShown(true)
    }, 2500)
    return () => window.clearTimeout(t)
  }, [s.session, s.guest, done, sheets, pins])
  if (!shown) return null
  const close = () => (savePref('guestWarned', true), setShown(false))
  // Ana ekrana eklenmemiş iPhone Safari'si, uzun süre girilmeyen sitenin verisini siler
  const iosSafari = /iP(hone|ad|od)/.test(navigator.userAgent) && !isStandalone()
  return createPortal(
    <div className="sheet-back" onClick={close}>
      <div className="bottom-sheet" onClick={(e) => e.stopPropagation()} data-testid="guest-nudge">
        <div className="nudge-icon">
          <Icon name="cloud" size={34} />
        </div>
        <h3>Kayıtlarını güvenceye al</h3>
        <p className="small-text">
          Şu ana kadar girdiklerin sadece bu cihazda duruyor. Telefon değişirse ya da tarayıcı verileri silinirse geri gelmez.
          {iosSafari && ' iPhone’da Safari, siteye birkaç gün girilmezse bu kayıtları kendiliğinden silebilir.'} Ücretsiz hesap açtığında hepsi hesabına aktarılır, başka cihazdan da açabilirsin.
        </p>
        <button className="btn primary wide" onClick={() => (close(), toSignup())} data-testid="nudge-signup">
          Hesap aç
        </button>
        <button className="btn wide" onClick={close}>
          Şimdilik denemeye devam et
        </button>
      </div>
    </div>,
    document.body,
  )
}

/* ---------- Plan önizlemesi ---------- */

const thumbMem = new Map<string, string>()
function thumbGet(id: string): string | null {
  if (thumbMem.has(id)) return thumbMem.get(id)!
  try {
    const v = localStorage.getItem('sp:thumb:' + id)
    if (v) thumbMem.set(id, v)
    return v
  } catch {
    return null
  }
}
function thumbPut(id: string, url: string) {
  thumbMem.set(id, url)
  try {
    const keys = loadPref<string[]>('thumbKeys', []).filter((k) => k !== id)
    keys.unshift(id)
    for (const old of keys.splice(30)) localStorage.removeItem('sp:thumb:' + old)
    savePref('thumbKeys', keys)
    localStorage.setItem('sp:thumb:' + id, url)
  } catch {
    /* depolama dolu: yalnızca bellekte kalsın */
  }
}
const inflight = new Map<string, Promise<string | null>>()
async function makeThumb(sheet: Sheet): Promise<string | null> {
  const f = await db.files.get(sheet.id)
  const blob = f?.blob ?? (navigator.onLine ? await fetchSheetFile(sheet) : null)
  if (!blob) return null
  const pdf = await openPdfBlob(blob)
  try {
    const page = await pdf.getPage(1)
    const vp1 = page.getViewport({ scale: 1 })
    const scale = 360 / vp1.width
    const vp = page.getViewport({ scale })
    const cv = document.createElement('canvas')
    cv.width = Math.ceil(vp.width)
    cv.height = Math.ceil(vp.height)
    await page.render({ canvasContext: cv.getContext('2d')!, viewport: vp, background: '#ffffff' }).promise
    const url = cv.toDataURL('image/jpeg', 0.72)
    thumbPut(sheet.id, url)
    return url
  } finally {
    void pdf.destroy()
  }
}

export function PlanThumb({ sheet }: { sheet: Sheet }) {
  const [url, setUrl] = useState<string | null>(() => thumbGet(sheet.id))
  const ref = useRef<HTMLSpanElement>(null)
  useEffect(() => {
    if (url) return
    let live = true
    const el = ref.current
    const go = () => {
      if (!inflight.has(sheet.id))
        inflight.set(
          sheet.id,
          makeThumb(sheet).catch(() => null),
        )
      void inflight.get(sheet.id)!.then((u) => live && u && setUrl(u))
    }
    if (!el || !('IntersectionObserver' in window)) go()
    else {
      const io = new IntersectionObserver((es) => es.some((e) => e.isIntersecting) && (io.disconnect(), go()))
      io.observe(el)
      return () => {
        live = false
        io.disconnect()
      }
    }
    return () => {
      live = false
    }
  }, [sheet, url])
  return (
    <span ref={ref} className={`plan-thumb${url ? ' ready' : ''}`}>
      {url ? <img src={url} alt="" loading="lazy" /> : <Icon name="plan" size={28} />}
    </span>
  )
}

/** Son açılan paftalar (bu cihaz) */
export function pushRecentSheet(id: string) {
  savePref('recentSheets', [id, ...loadPref<string[]>('recentSheets', []).filter((x) => x !== id)].slice(0, 12))
}

/** Projedeki güncel paftalar: önce son açılanlar, sonra yeni yüklenenler */
export function projectSheets(data: AllData, projectId: string): Sheet[] {
  const ids = data.descendants(projectId)
  const list = [...data.sheetsById.values()].filter((s) => s.is_current && ids.has(s.unit_id))
  const rec = loadPref<string[]>('recentSheets', [])
  const rank = (s: Sheet) => {
    const i = rec.indexOf(s.id)
    return i < 0 ? 1000 : i
  }
  return list.sort((a, b) => rank(a) - rank(b) || b.created_at.localeCompare(a.created_at))
}

export function openCount(data: AllData, sheetId: string) {
  return data.pins.filter((p) => p.sheet_id === sheetId && p.status !== 'yesil').length
}

/* ---------- + Eksik: hangi plana? ---------- */

export function AddPinFab({ data, projectId }: { data: AllData; projectId: string | null }) {
  const [open, setOpen] = useState(false)
  const sync = useSync()
  if (!projectId) return null
  const owner = data.byId.get(projectId)?.owner_id
  if (!canEditOwner(owner, sync, 'plan', projectId)) return null
  return (
    <>
      <button className="fab ext" onClick={() => setOpen(true)} data-testid="fab-pin">
        <Icon name="plus" size={22} /> Eksik
      </button>
      {open && <PlanPicker data={data} projectId={projectId} onClose={() => setOpen(false)} />}
    </>
  )
}

export function PlanPicker({
  data,
  projectId,
  onClose,
  title = 'Hangi plana eksik ekleyeceksin?',
  mode = 'add',
}: {
  data: AllData
  projectId: string
  onClose: () => void
  title?: string
  mode?: 'add' | 'open'
}) {
  const [q, setQ] = useState('')
  const sheets = projectSheets(data, projectId)
  const ql = q.trim().toLocaleLowerCase('tr')
  const shown = ql ? sheets.filter((s) => `${s.code} ${data.path(s.unit_id)} ${data.byId.get(s.unit_id)?.name}`.toLocaleLowerCase('tr').includes(ql)) : sheets
  const recent = new Set(loadPref<string[]>('recentSheets', []))
  return createPortal(
    <div className="sheet-back" onClick={onClose}>
      <div className="bottom-sheet tall" onClick={(e) => e.stopPropagation()} data-testid="plan-picker">
        <div className="sheet-head">
          <strong>{title}</strong>
          <button className="icon-btn" onClick={onClose} aria-label="Kapat">
            ✕
          </button>
        </div>
        {sheets.length === 0 ? (
          <div className="empty-box">
            <Icon name="plan" size={36} />
            <p className="small-text">Bu projede henüz plan yok. Yapı ağacından bir bölüme (ör. Zemin Kat) gir, Plan sekmesinden PDF yükle.</p>
            <a className="btn primary" href="#/y" onClick={onClose}>
              Yapı ağacını aç
            </a>
          </div>
        ) : (
          <>
            {sheets.length > 5 && (
              <label className="search">
                <Icon name="search" size={18} />
                <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Plan ya da bölüm ara" aria-label="Plan ara" autoFocus />
              </label>
            )}
            <ul className="plan-list">
              {shown.map((s) => {
                const u = data.byId.get(s.unit_id)
                const n = openCount(data, s.id)
                return (
                  <li key={s.id}>
                    <a href={mode === 'add' ? `#/s/${s.id}/ekle` : `#/s/${s.id}`} onClick={onClose} className="plan-row" data-testid="plan-pick">
                      <PlanThumb sheet={s} />
                      <span className="grow">
                        <b>{s.code}</b>
                        <small className="muted">
                          {[data.path(s.unit_id).split(' › ').slice(1).join(' › '), u?.name].filter(Boolean).join(' › ')}
                          {recent.has(s.id) ? ' · son açılan' : ''}
                        </small>
                      </span>
                      {n > 0 && <span className="cnt red">{n}</span>}
                    </a>
                  </li>
                )
              })}
            </ul>
          </>
        )}
      </div>
    </div>,
    document.body,
  )
}

/* ---------- Yapı ağacı ekranı ---------- */

export function TreeScreen() {
  const data = useAll()
  const pid = useProjectId()
  const sync = useSync()
  if (!data || pid === undefined) return <div className="center-msg">Yükleniyor…</div>
  const project = pid ? data.byId.get(pid) : null
  // yapı ağacını (bölüm ekleme/adlandırma) düzenleme izni yoksa ekle/düzenle düğmeleri gizlenir
  const ro = !!project && !canEditOwner(project.owner_id, sync, null, project.id)
  return (
    <div className={`page tabbed${ro ? ' ro' : ''}`} data-testid="tree-screen">
      <header className="topbar">
        <BackButton fallback="#/" />
        <div className="top-title">
          <small>{project?.name ?? 'Proje yok'}</small>
          <strong>Yapı ağacı</strong>
        </div>
        <CloudButton />
      </header>
      <main>
        {project ? (
          <>
            <p className="muted small-text lead">Blok, kat, daire, oda… İstediğin kadar iç içe bölüm aç. Bir bölüme dokununca planları, eksikleri ve testleri açılır.</p>
            <div className="section-head">
              <h4 className="section-label">{project.name.toLocaleUpperCase('tr')}</h4>
              <small className="legend">
                <i className="cnt red">açık</i> <i className="cnt yellow">devam</i>
              </small>
            </div>
            <Tree data={data} rootId={project.id} rootLabel="Blok / ana bölüm ekle" />
          </>
        ) : (
          <p className="muted">Önce Özet ekranından bir proje oluştur.</p>
        )}
      </main>
      <AddPinFab data={data} projectId={pid} />
      <BottomNav active="yapi" />
    </div>
  )
}

/* ---------- Daha fazla ---------- */

export function MoreScreen() {
  const s = useSync()
  const pid = useProjectId() ?? null
  const project = useLiveQuery(() => (pid ? db.units.get(pid) : undefined), [pid])
  const [acct, setAcct] = useState(false)
  const [themeOpen, setThemeOpen] = useState(false)
  const [theme] = useTheme()
  const inst = useInstallAction()
  const taskBadge = useTaskBadge(pid)
  const [device, setDevice] = useState('')
  const checks = useLiveQuery(() => db.checks.filter(alive).count(), [])
  useEffect(() => {
    void navigator.storage
      ?.estimate?.()
      .then((e) => e.usage !== undefined && setDevice(fmtSize(e.usage)))
      .catch(() => undefined)
  }, [])
  const Item = ({ href, onClick, icon, title, sub, badge, testid }: { href?: string; onClick?: () => void; icon: IconName; title: string; sub?: string; badge?: number; testid?: string }) => {
    const inner = (
      <>
        <span className="mi-icon">
          <Icon name={icon} size={22} />
        </span>
        <span className="grow">
          <b>{title}</b>
          {sub && <small className="muted">{sub}</small>}
        </span>
        {!!badge && <span className="cnt red">{badge}</span>}
        <Icon name="chevron" size={18} className="muted" />
      </>
    )
    return href ? (
      <a className="menu-item" href={href} data-testid={testid}>
        {inner}
      </a>
    ) : (
      <button className="menu-item" onClick={onClick} data-testid={testid}>
        {inner}
      </button>
    )
  }
  return (
    <div className="page tabbed" data-testid="more-screen">
      <header className="topbar">
        <BackButton fallback="#/" />
        <div className="top-title">
          <small>{project?.name ?? 'ŞantiyePin'}</small>
          <strong>Daha fazla</strong>
        </div>
        <CloudButton />
      </header>
      <main>
        <section className="menu-group">
          <h4 className="section-label">PROJE</h4>
          <Item href="#/is" icon="todo" title="Yapılacaklar" sub="Günlük işler; kalanlar unutulmaz" badge={taskBadge} testid="tasks-link" />
          <Item href="#/hesap" icon="calc" title="Hesap makinesi" sub="Son işlemler bu cihazda kalır" testid="calc-link" />
          <Item href="#/t" icon="users" title="Taşeronlar" sub="Ekle, eksiklerini gör, link gönder" testid="subs-link" />
          {pid && <Item href={`#/x/${pid}`} icon="table" title="Genel tablo" sub="İlerleme, test ve kayıtların Excel gibi dökümü" testid="table-link" />}
          {pid && <Item href={`#/e/${pid}/acik`} icon="report" title="Eksik raporu (PDF)" sub="Süz, fotoğraflı rapor al, paylaş" />}
        </section>
        <section className="menu-group">
          <h4 className="section-label">HESAP</h4>
          {s.session ? (
            <>
              <Item onClick={() => setAcct(true)} icon="user" title={s.me ? `@${s.me}` : 'Hesabım'} sub={s.session.user.email ?? undefined} testid="account-item" />
              <Item href="#/paylasim" icon="share" title="Paylaşım ve erişim" sub="Başkasının projesine eriş · erişenleri yönet" badge={s.incoming} testid="share-link" />
            </>
          ) : (
            <>
              <div className="guest-card">
                <b>Deneme modundasın</b>
                <p className="small-text muted">Kayıtların sadece bu cihazda. Hesap açtığında hepsi hesabına aktarılır; paylaşım, taşeron linki ve başka cihazdan erişim de açılır.</p>
                <button className="btn primary" onClick={() => toSignup()} data-testid="more-signup">
                  Hesap aç ya da giriş yap
                </button>
              </div>
            </>
          )}
        </section>
        <section className="menu-group">
          <h4 className="section-label">GÖRÜNÜM</h4>
          <Item
            onClick={() => setThemeOpen(true)}
            icon="palette"
            title="Tema ve görünüm"
            sub={`${{ sistem: 'Sistem', acik: 'Açık', koyu: 'Koyu', gunes: 'Güneş' }[theme.mode]} tema · vurgu rengi · yazı boyutu`}
            testid="theme-item"
          />
        </section>
        <section className="menu-group">
          <h4 className="section-label">YARDIM</h4>
          <Item onClick={openTour} icon="play" title="Nasıl kullanılır" sub="1 dakikalık tanıtım videosu" testid="tour-item" />
        </section>
        <section className="menu-group">
          <h4 className="section-label">CİHAZ</h4>
          {inst.mode && <Item onClick={() => void inst.run()} icon="download" title={installLabel} sub="Uygulama gibi açılır, internetsiz de çalışır" testid="install-item" />}
          {inst.ui}
          <Item
            onClick={async () => {
              const b = await exportBackup()
              const a = document.createElement('a')
              a.href = URL.createObjectURL(b)
              a.download = `santiyepin-yedek-${new Date().toISOString().slice(0, 10)}.json`
              a.click()
              setTimeout(() => URL.revokeObjectURL(a.href), 5000)
            }}
            icon="download"
            title="Yedek indir"
            sub={device ? `Tüm verilerin kopyası · bu cihazda ${device} kullanılıyor` : 'Tüm verilerin kopyası (JSON)'}
          />
          <Item href="#/cop" icon="trash" title="Çöp kutusu" sub="Son 30 günde silinenleri geri al" testid="trash-link" />
          {checks !== undefined && <p className="muted small-text foot-note">Test şablonunu bir bölümün Testler sekmesinden düzenleyebilirsin; şablon bütün projelerde kullanılır.</p>}
        </section>
        {s.session && (
          <button
            className="btn danger wide"
            onClick={async () => {
              if (!(await askConfirm({ title: 'Çıkış yapılsın mı?', message: 'Bu cihazdaki kopyalar silinir; hepsi bulutta kalır. Tekrar giriş yapınca geri gelir.', ok: 'Çıkış yap' }))) return
              const err = await signOut()
              if (err && (await askConfirm({ title: 'Yine de çıkılsın mı?', message: `${err} Gönderilmemiş değişiklikler kaybolur.`, ok: 'Yine de çık', danger: true }))) await signOut(true)
            }}
            data-testid="signout"
          >
            <Icon name="logout" size={18} /> Çıkış yap
          </button>
        )}
        <p className="muted small-text foot-note center">ŞantiyePin · ücretsiz · çevrimdışı çalışır</p>
      </main>
      {acct && <AccountSheet onClose={() => setAcct(false)} />}
      {themeOpen && <ThemeSheet onClose={() => setThemeOpen(false)} />}
      <BottomNav active="daha" />
    </div>
  )
}

/* ---------- Genel arama (bölüm, eksik, taşeron, dosya) ---------- */

export interface SearchHit {
  kind: 'bolum' | 'is' | 'eksik' | 'taseron' | 'dosya'
  id: string
  title: string
  sub: string
  href: string
  status?: 'kirmizi' | 'sari' | 'yesil'
}

export function useGlobalSearch(data: AllData | undefined, projectId: string | null, q: string): SearchHit[] {
  const docs = useLiveQuery(() => (projectId ? db.docs.where('project_id').equals(projectId).filter(alive).toArray() : []), [projectId]) ?? []
  const tasks = useTasks(projectId) ?? []
  const ql = q.trim().toLocaleLowerCase('tr')
  if (!data || !projectId || ql.length < 2) return []
  const has = (s: string | null | undefined) => !!s && s.toLocaleLowerCase('tr').includes(ql)
  const ids = data.descendants(projectId)
  const out: SearchHit[] = []
  for (const id of ids) {
    const u = data.byId.get(id)!
    if (id !== projectId && has(u.name)) out.push({ kind: 'bolum', id, title: u.name, sub: data.path(id), href: `#/u/${id}` })
  }
  const num = ql.replace(/^#/, '')
  for (const p of data.pins) {
    const uid = data.pinUnit(p)
    if (!uid || !ids.has(uid)) continue
    const sub = p.subcontractor_id ? data.subs.get(p.subcontractor_id)?.name : null
    if (has(p.title) || has(p.note) || has(sub) || (/^\d+$/.test(num) && String(p.pin_no) === num))
      out.push({
        kind: 'eksik',
        id: p.id,
        title: `#${p.pin_no} ${p.title || 'Başlıksız eksik'}`,
        sub: [data.path(uid).split(' › ').slice(1).join(' › '), data.byId.get(uid)?.name, sub].filter(Boolean).join(' › '),
        href: `#/s/${p.sheet_id}/${p.id}`,
        status: p.status,
      })
  }
  for (const t of tasks)
    if (has(t.title) || has(t.note))
      out.push({
        kind: 'is',
        id: t.id,
        title: (t.done_at ? '✓ ' : '') + t.title,
        sub: t.due_date ? new Date(t.due_date + 'T00:00').toLocaleDateString('tr', { day: 'numeric', month: 'short' }) : 'Tarihsiz',
        href: '#/is',
      })
  for (const s of data.subs.values()) if (has(s.name) || has(s.trade)) out.push({ kind: 'taseron', id: s.id, title: s.name, sub: s.trade ?? 'Taşeron', href: `#/e/${projectId}/hepsi/${s.id}` })
  for (const d of docs)
    if (has(d.name) || has(d.body))
      out.push({
        kind: 'dosya',
        id: d.id,
        title: d.name,
        sub: d.kind === 'link' ? 'Bağlantı' : d.kind === 'note' ? 'Not' : 'Dosya',
        href: d.kind === 'file' && /pdf/i.test(d.mime ?? d.name) ? `#/r/${d.id}` : `#/d/${projectId}${d.folder_id ? '/' + d.folder_id : ''}`,
      })
  const order = ['bolum', 'is', 'eksik', 'taseron', 'dosya']
  return out.sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind) || trCompare(a.title, b.title)).slice(0, 80)
}

export const KIND_LABEL: Record<SearchHit['kind'], string> = { is: 'YAPILACAKLAR', bolum: 'BÖLÜMLER', eksik: 'EKSİKLER', taseron: 'TAŞERONLAR', dosya: 'DOSYALAR' }
export const KIND_ICON: Record<SearchHit['kind'], IconName> = { is: 'todo', bolum: 'tree', eksik: 'pin', taseron: 'users', dosya: 'folder' }

export type { SyncState }

/* ---------- Masaüstü: sol kenar menü ---------- */

export type SideKey = 'ozet' | 'is' | 'hesap' | 'yapi' | 'eksik' | 'dosya' | 'taseron' | 'tablo' | 'paylasim' | 'daha' | 'cop'

export function SideNav({ active }: { active: SideKey | null }) {
  const data = useAll()
  const s = useSync()
  const pid = useProjectId() ?? null
  const [menu, setMenu] = useState(false)
  const [picker, setPicker] = useState(false)
  const [themeOpen, setThemeOpen] = useState(false)
  const [theme] = useTheme()
  const [name, setName] = useState('')
  const [pmenu, setPmenu] = useState<string | null>(null)
  const popRef = useRef<HTMLDivElement>(null)
  const closePop = useCallback(() => {
    setMenu(false)
    setPmenu(null)
  }, [])
  useDismiss(popRef, menu, closePop)
  const own = (o: string | null | undefined) => !o || o === 'local' || o === s.session?.user.id
  const project = pid && data ? data.byId.get(pid) : null
  const roots = data?.kids(null) ?? []
  const t = project && data ? data.tally(project.id) : null
  const taskBadge = useTaskBadge(pid)
  const items: { k: SideKey; label: string; icon: IconName; href: string; badge?: number; need?: boolean }[] = [
    { k: 'ozet', label: 'Özet', icon: 'home', href: '#/' },
    { k: 'is', label: 'Yapılacaklar', icon: 'todo', href: '#/is', badge: taskBadge, need: true },
    { k: 'yapi', label: 'Yapı ağacı', icon: 'tree', href: '#/y' },
    { k: 'eksik', label: 'Eksikler', icon: 'pin', href: pid ? `#/e/${pid}/acik` : '#/', badge: t ? t.red + t.yellow : 0, need: true },
    { k: 'dosya', label: 'Dosyalar', icon: 'folder', href: pid ? `#/d/${pid}` : '#/', need: true },
    { k: 'taseron', label: 'Taşeronlar', icon: 'users', href: '#/t' },
    { k: 'tablo', label: 'Genel tablo', icon: 'table', href: pid ? `#/x/${pid}` : '#/', need: true },
    { k: 'hesap', label: 'Hesap makinesi', icon: 'calc', href: '#/hesap' },
    { k: 'paylasim', label: 'Paylaşım ve erişim', icon: 'share', href: '#/paylasim', badge: s.incoming },
    { k: 'cop', label: 'Çöp kutusu', icon: 'trash', href: '#/cop' },
  ]
  return (
    <aside className="side-nav" aria-label="Kenar menü" data-testid="side-nav">
      <a className="side-brand" href="#/">
        <svg width="34" height="34" viewBox="0 0 64 64" aria-hidden="true">
          <rect width="64" height="64" rx="14" fill="#1f2a37" />
          <path d="M32 12c-8 0-14 6-14 14 0 10 14 26 14 26s14-16 14-26c0-8-6-14-14-14z" fill="#e8590c" />
          <circle cx="32" cy="26" r="5" fill="#fff" />
        </svg>
        <span>
          <b>ŞantiyePin</b>
          <small>Eksik takip · kalite</small>
        </span>
      </a>

      <div className="side-project">
        <button className="side-proj-btn" onClick={() => setMenu((v) => !v)} aria-expanded={menu} data-testid="side-project" data-menu-toggle>
          <span className="proj-avatar small">
            {project
              ? project.name
                  .split(/\s+/)
                  .filter(Boolean)
                  .slice(0, 2)
                  .map((w) => w[0]!.toLocaleUpperCase('tr'))
                  .join('')
              : '+'}
          </span>
          <span className="grow">
            <small>Proje</small>
            <b className="ellipsis block">{project?.name ?? 'Proje seç'}</b>
          </span>
          <span className="caret">▾</span>
        </button>
        {menu && (
          <div className="side-pop" ref={popRef} data-testid="side-project-menu">
            {roots.map((r) => {
              const rt = data!.tally(r.id)
              return (
                <div key={r.id} className="side-pop-row">
                  <div className="side-pop-line">
                    <button
                      className={`side-pop-item${r.id === pid ? ' on' : ''}`}
                      onClick={() => {
                        chooseProject(r.id)
                        setMenu(false)
                        if (!/^#\/($|[ymt]\b)/.test(location.hash)) location.hash = '#/'
                      }}
                    >
                      <span className="grow ellipsis">{r.name}</span>
                      {rt.red > 0 && <span className="cnt red">{rt.red}</span>}
                      {r.id === pid && <Icon name="check" size={16} />}
                    </button>
                    {own(r.owner_id) && (
                      <button className="side-pop-more" onClick={() => setPmenu(pmenu === r.id ? null : r.id)} aria-label={`${r.name} seçenekleri`} data-testid="project-more">
                        ⋯
                      </button>
                    )}
                  </div>
                  {pmenu === r.id && (
                    <div className="side-pop-acts">
                      <button onClick={() => (setPmenu(null), void renameProject(r))}>Adını değiştir</button>
                      <button
                        className="danger-text"
                        data-testid="project-delete"
                        onClick={async () => {
                          setPmenu(null)
                          setMenu(false)
                          if (await confirmDeleteProject(r)) window.dispatchEvent(new Event('santiye:project'))
                        }}
                      >
                        Projeyi sil
                      </button>
                    </div>
                  )}
                </div>
              )
            })}
            <form
              className="side-pop-new"
              onSubmit={async (e) => {
                e.preventDefault()
                if (!name.trim()) return
                const { createUnit } = await import('./db')
                const u = await createUnit(null, 'Proje', name)
                setName('')
                chooseProject(u.id)
                setMenu(false)
                location.hash = '#/'
              }}
            >
              <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Yeni proje adı" aria-label="Yeni proje adı" />
              <button className="btn small primary" disabled={!name.trim()}>
                Ekle
              </button>
            </form>
          </div>
        )}
      </div>

      {data && pid && (
        <button className="btn primary side-add" onClick={() => setPicker(true)} data-testid="side-add-pin">
          <Icon name="plus" size={20} /> Eksik ekle
        </button>
      )}

      <nav className="side-list">
        {items.map((it) => (
          <a
            key={it.k}
            href={it.href}
            className={`side-item${active === it.k ? ' on' : ''}${it.need && !pid ? ' off' : ''}`}
            aria-current={active === it.k ? 'page' : undefined}
            data-testid={`side-${it.k}`}
          >
            <Icon name={it.icon} size={20} />
            <span className="grow">{it.label}</span>
            {!!it.badge && <span className={`cnt ${it.k === 'paylasim' ? 'red' : 'soft'}`}>{it.badge}</span>}
          </a>
        ))}
      </nav>

      <div className="side-foot">
        {!s.session && s.guest && (
          <div className="side-guest">
            <b>Deneme modu</b>
            <small>Kayıtların sadece bu cihazda.</small>
            <button className="btn small primary" onClick={() => toSignup()}>
              Hesap aç
            </button>
          </div>
        )}
        <div className="side-row">
          <a href="#/m" className={`side-account grow${active === 'daha' ? ' on' : ''}`} data-testid="side-more">
            <span className="side-avatar">
              <Icon name="user" size={18} />
            </span>
            <span className="grow">
              <b className="ellipsis block">{s.session ? (s.me ? `@${s.me}` : 'Hesabım') : 'Hesapsız'}</b>
              <small className="ellipsis block">{s.session ? 'Ayarlar' : 'Yedek, ayarlar'}</small>
            </span>
          </a>
          <button className="side-theme" onClick={() => setThemeOpen(true)} aria-label="Tema ve görünüm" title="Tema ve görünüm" data-testid="side-theme">
            <Icon name={theme.mode === 'koyu' ? 'moon' : 'sun'} size={20} />
          </button>
          <CloudButton />
        </div>
      </div>
      {themeOpen && <ThemeSheet onClose={() => setThemeOpen(false)} />}
      {picker && data && pid && <PlanPicker data={data} projectId={pid} onClose={() => setPicker(false)} />}
    </aside>
  )
}

/* ---------- Geri düğmesi ---------- */
// Uygulama içinde kaç sayfa gezildi: geri dönülecek bir sayfa varsa oraya, yoksa verilen yere gider
let navDepth = 0
if (typeof window !== 'undefined') window.addEventListener('hashchange', () => navDepth++)

export function BackButton({ fallback }: { fallback: string }) {
  return (
    <button
      className="icon-btn"
      aria-label="Geri"
      data-testid="back"
      onClick={() => {
        if (navDepth > 0) {
          navDepth = Math.max(0, navDepth - 2) // geri gitmek de bir hashchange sayılır
          history.back()
        } else location.hash = fallback
      }}
    >
      ←
    </button>
  )
}
