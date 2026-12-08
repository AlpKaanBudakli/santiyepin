import { createPortal } from 'react-dom'
import { useCallback, useEffect, useRef, useState } from 'react'
import { useDismiss } from './useDismiss'
import { InstallBanner } from './Install'
import { awaitingApproval, createUnit, type Unit } from './db'
import { loadPref, savePref, useAll, type AllData } from './data'
import { canEditOwner, canSeeOwner, useSync, type SyncState } from './sync'
import { Icon, StatusGlyph } from './Icon'
import { createSampleProject } from './sample'
import { TasksCard } from './Tasks'
import { WeatherLine } from './Weather'
import { trCompare } from './util'
import { placeLabel } from './PinList'
import {
  AddPinFab,
  BottomNav,
  CloudButton,
  chooseProject,
  currentProjectId,
  GuestBanner,
  GuestNudge,
  KIND_ICON,
  KIND_LABEL,
  PlanPicker,
  PlanThumb,
  openCount,
  projectSheets,
  useGlobalSearch,
  type SearchHit,
} from './Shell'
import { confirmDeleteProject, renameProject } from './projectOps'

export function Home() {
  const data = useAll()
  const sync = useSync()
  const [pid, setPid] = useState<string | null>(() => loadPref<string | null>('project', null))
  const [switcher, setSwitcher] = useState(false)
  const [picker, setPicker] = useState<'add' | 'open' | null>(null)
  const [q, setQ] = useState('')
  const projects = data?.kids(null) ?? []
  // Kenar menüyle aynı kural: seçili proje, yoksa aynı sıradaki ilk proje
  const project = data ? ((pid && data.byId.get(pid) && !data.byId.get(pid)!.parent_id ? data.byId.get(pid) : data.byId.get(currentProjectId(projects) ?? '')) ?? null) : null
  const hits = useGlobalSearch(data, project?.id ?? null, q)
  useEffect(() => {
    const on = () => setPid(loadPref<string | null>('project', null))
    window.addEventListener('santiye:project', on)
    return () => window.removeEventListener('santiye:project', on)
  }, [])
  if (!data) return <div className="center-msg">Yükleniyor…</div>

  const choose = (id: string) => {
    setPid(id)
    chooseProject(id)
    setSwitcher(false)
  }

  if (!project) return <Welcome onCreated={choose} />
  const ro = !canEditOwner(project.owner_id, sync)
  const sharedBy = ownerLabel(project.owner_id, sync)
  const ids = data.descendants(project.id)
  const sheets = projectSheets(data, project.id)
  const recentUnits = loadPref<string[]>('recent', [])
    .filter((id) => id !== project.id && ids.has(id) && data.byId.get(id))
    .slice(0, 6)
    .map((id) => data.byId.get(id)!)
  const sections = ids.size - 1
  const ql = q.trim()

  return (
    <div className={`page tabbed${ro ? ' ro' : ''}`} data-testid="home">
      <header className="topbar home-top">
        <button className="project-btn" onClick={() => setSwitcher(true)} data-testid="project-switch">
          <span className="proj-avatar" aria-hidden="true">
            {initials(project.name)}
          </span>
          <span className="proj-text">
            <small>{sharedBy ? `${sharedBy} paylaşıyor` : `${sections} bölüm · ${sheets.length} plan`}</small>
            <strong>
              {project.name} <span className="caret">▾</span>
            </strong>
          </span>
        </button>
        <CloudButton />
      </header>
      <main>
        <GuestBanner />
        <InstallBanner />
        {sharedBy && <ShareBanner ro={ro} by={sharedBy} />}
        <label className="search">
          <Icon name="search" size={18} />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Bölüm, eksik, taşeron, dosya ara" aria-label="Ara" data-testid="search" />
          {q && (
            <button className="icon-btn" onClick={() => setQ('')} aria-label="Aramayı temizle">
              ✕
            </button>
          )}
        </label>

        {ql ? (
          <SearchResults hits={hits} q={ql} />
        ) : (
          <div className="home-grid">
            <div className="home-main">
              <div className="ga-today">
                <TodayCard data={data} projectId={project.id} ro={ro} />
              </div>
              {sheets.length > 0 && (
                <div className="ga-plans">
                  <div className="section-head">
                    <h4 className="section-label">PLANLAR</h4>
                    <button className="link-btn" onClick={() => setPicker('open')} data-testid="all-plans">
                      Tümü ({sheets.length})
                    </button>
                  </div>
                  <div className="plan-cards" data-testid="plan-cards">
                    {sheets.slice(0, 8).map((s) => {
                      const n = openCount(data, s.id)
                      return (
                        <a key={s.id} className="plan-card" href={`#/s/${s.id}`} data-testid="plan-card">
                          <PlanThumb sheet={s} />
                          <span className="pc-body">
                            <b>{s.code}</b>
                            <small className="muted">{data.byId.get(s.unit_id)?.name}</small>
                          </span>
                          {n > 0 && <span className="cnt red pc-cnt">{n}</span>}
                        </a>
                      )
                    })}
                  </div>
                </div>
              )}
            </div>
            <div className="home-side">
              {canSeeOwner(project.owner_id, sync, 'yapilacak', project.id) && (
                <div className="ga-tasks">
                  <TasksCard data={data} projectId={project.id} ro={!canEditOwner(project.owner_id, sync, 'yapilacak', project.id)} />
                </div>
              )}
              <div className="ga-onb">
                <Onboarding data={data} project={project} onPick={() => setPicker('add')} ro={ro} />
              </div>
              {recentUnits.length > 0 && (
                <div className="ga-recent">
                  <h4 className="section-label">SON AÇTIĞIN BÖLÜMLER</h4>
                  <div className="recents">
                    {recentUnits.map((u) => {
                      const t = data.tally(u.id)
                      return (
                        <a key={u.id} className="recent" href={`#/u/${u.id}`}>
                          <small className="muted ellipsis">{data.path(u.id).split(' › ').slice(1).join(' › ') || project.name}</small>
                          <b>{u.name}</b>
                          {t.red + t.yellow > 0 && (
                            <span className="recent-cnt">
                              <StatusGlyph status="kirmizi" size={11} /> {t.red} <StatusGlyph status="sari" size={11} /> {t.yellow}
                            </span>
                          )}
                        </a>
                      )
                    })}
                  </div>
                </div>
              )}
              <section className="card tree-mini ga-tree" data-testid="tree-mini">
                <div className="today-head">
                  <b>Yapı ağacı</b>
                  <a className="link-btn small" href="#/y">
                    Tümünü aç ›
                  </a>
                </div>
                {data.kids(project.id).length ? (
                  <ul className="rows tight">
                    {data.kids(project.id).map((u) => {
                      const ut = data.tally(u.id)
                      const places = openPlaces(data, u.id).filter(([id]) => id !== u.id)
                      return (
                        <li key={u.id}>
                          <a className="row clickable" href={`#/u/${u.id}`}>
                            <Icon name="tree" size={16} className="muted" />
                            <span className="grow">
                              <b className="ellipsis block">{u.name}</b>
                              <small className="muted">{data.kids(u.id).length ? `${data.kids(u.id).length} alt bölüm` : 'alt bölüm yok'}</small>
                            </span>
                            {ut.red > 0 && <span className="gc st-kirmizi">{ut.red}</span>}
                            {ut.yellow > 0 && <span className="gc st-sari">{ut.yellow}</span>}
                          </a>
                          {places.length > 0 && (
                            <ul className="tm-sub">
                              {places.slice(0, 4).map(([id, c]) => (
                                <li key={id}>
                                  <a href={`#/u/${id}/eksik`}>
                                    <span className="grow ellipsis">{placeLabel(data, id, u.id)}</span>
                                    {c.r > 0 && <span className="gc sm st-kirmizi">{c.r}</span>}
                                    {c.y > 0 && <span className="gc sm st-sari">{c.y}</span>}
                                  </a>
                                </li>
                              ))}
                              {places.length > 4 && (
                                <li className="muted small-text">
                                  <a href={`#/u/${u.id}/eksik`}>+{places.length - 4} yer daha ›</a>
                                </li>
                              )}
                            </ul>
                          )}
                        </li>
                      )
                    })}
                  </ul>
                ) : (
                  <p className="muted small-text no-margin">Henüz bölüm yok. Blok, kat, daire ekleyerek başla.</p>
                )}
              </section>
            </div>
          </div>
        )}
      </main>
      {!ro && <AddPinFab data={data} projectId={project.id} />}
      <BottomNav active="ozet" />
      <GuestNudge data={data} />
      {picker && <PlanPicker data={data} projectId={project.id} mode={picker} title={picker === 'add' ? undefined : 'Planlar'} onClose={() => setPicker(null)} />}
      {switcher && <ProjectSwitcher data={data} sync={sync} current={project} onChoose={choose} onClose={() => setSwitcher(false)} />}
    </div>
  )
}

const initials = (n: string) =>
  n
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toLocaleUpperCase('tr'))
    .join('')

function SearchResults({ hits, q }: { hits: SearchHit[]; q: string }) {
  if (q.length < 2) return <p className="muted small-text">En az 2 harf yaz.</p>
  if (!hits.length) return <p className="muted small-text">“{q}” ile eşleşen bölüm, eksik, taşeron ya da dosya yok.</p>
  const groups = (['bolum', 'is', 'eksik', 'taseron', 'dosya'] as const).map((k) => [k, hits.filter((h) => h.kind === k)] as const).filter(([, l]) => l.length)
  return (
    <div data-testid="search-results">
      {groups.map(([k, list]) => (
        <section key={k}>
          <h4 className="section-label">
            {KIND_LABEL[k]} · {list.length}
          </h4>
          <ul className="card rows tight">
            {list.slice(0, 20).map((h) => (
              <li key={h.id}>
                <a className="row clickable" href={h.href}>
                  {h.status ? <StatusGlyph status={h.status} size={16} /> : <Icon name={KIND_ICON[k]} size={18} className="muted" />}
                  <span className="grow">
                    <b className="ellipsis block">{h.title}</b>
                    <small className="muted ellipsis block">{h.sub}</small>
                  </span>
                  <Icon name="chevron" size={16} className="muted" />
                </a>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  )
}

/** Sabah sorusu: ne gecikti, kim onay bekliyor, bu hafta ne oldu? */
function TodayCard({ data, projectId, ro }: { data: AllData; projectId: string; ro: boolean }) {
  const ids = data.descendants(projectId)
  const pins = data.pins.filter((p) => ids.has(data.pinUnit(p) ?? ''))
  const t = data.tally(projectId)
  const total = t.red + t.yellow + t.green
  const overdue = data.overdue(projectId)
  const approvals = pins.filter(awaitingApproval).length
  const waiting = data.waiting(projectId)
  const weekAgo = new Date(Date.now() - 7 * 864e5).toISOString()
  const opened = pins.filter((p) => p.created_at >= weekAgo).length
  const closed = pins.filter((p) => p.closed_at && p.closed_at >= weekAgo).length
  const pct = total ? Math.round((t.green / total) * 100) : 0
  // Dar ekranda saat aynı satıra sığsın diye gün adı kısa
  const today = new Date().toLocaleDateString('tr', { day: 'numeric', month: 'long', weekday: window.matchMedia('(max-width: 520px)').matches ? 'short' : 'long' })
  const alerts: { href: string; icon: 'clock' | 'inbox' | 'test'; text: string; cls: string; testid: string }[] = []
  if (overdue) alerts.push({ href: `#/e/${projectId}/gecikmis`, icon: 'clock', text: `${overdue} eksiğin termini geçti`, cls: 'late', testid: 'overdue' })
  if (approvals) alerts.push({ href: `#/e/${projectId}/onay`, icon: 'inbox', text: `${approvals} eksik için taşeron “yaptım” dedi`, cls: 'info', testid: 'approvals' })
  if (waiting) alerts.push({ href: `#/x/${projectId}`, icon: 'test', text: `${waiting} test maddesi onay bekliyor`, cls: 'neutral', testid: 'waiting' })
  return (
    <section className="today card" data-testid="today">
      <div className="today-head with-wx">
        <span className="today-title">
          <b>Bugün</b>
          <small className="muted">{today}</small>
          <Clock />
        </span>
        {data.byId.get(projectId) && <WeatherLine project={data.byId.get(projectId)!} canEdit={!ro} compact />}
      </div>
      {alerts.length > 0 && (
        <div className="alerts">
          {alerts.map((a) => (
            <a key={a.testid} className={`alert ${a.cls}`} href={a.href} data-testid={a.testid}>
              <Icon name={a.icon} size={18} />
              <span className="grow">{a.text}</span>
              <Icon name="chevron" size={16} />
            </a>
          ))}
        </div>
      )}
      {total > 0 ? (
        <>
          <div className="status-row">
            <a href={`#/e/${projectId}/kirmizi`} className="st-cell" data-testid="sum-red">
              <StatusGlyph status="kirmizi" size={16} />
              <b>{t.red}</b>
              <small>Açık</small>
            </a>
            <a href={`#/e/${projectId}/sari`} className="st-cell">
              <StatusGlyph status="sari" size={16} />
              <b>{t.yellow}</b>
              <small>Devam</small>
            </a>
            <a href={`#/e/${projectId}/yesil`} className="st-cell">
              <StatusGlyph status="yesil" size={16} />
              <b>{t.green}</b>
              <small>Bitti</small>
            </a>
          </div>
          <div className="progress" role="img" aria-label={`Eksiklerin yüzde ${pct}'i kapandı`}>
            <span style={{ width: `${pct}%` }} />
          </div>
          <small className="muted">
            %{pct} kapandı · bu hafta {opened} yeni, {closed} kapanan
          </small>
          <OpenPlaces data={data} projectId={projectId} />
        </>
      ) : (
        !alerts.length && <p className="muted small-text no-margin">Henüz eksik yok. “+ Eksik” ile bir plana ilk eksiği işaretle.</p>
      )}
    </section>
  )
}

/** Bir bölümün altındaki bitmeyen eksiklerin yerleri: [bölüm id, sayılar], en çok açığı olan üstte */
function openPlaces(data: AllData, rootId: string): [string, { r: number; y: number }][] {
  const ids = data.descendants(rootId)
  const by = new Map<string, { r: number; y: number }>()
  for (const p of data.pins) {
    if (p.status === 'yesil') continue
    const uid = data.pinUnit(p)
    if (!uid || !ids.has(uid)) continue
    const c = by.get(uid) ?? { r: 0, y: 0 }
    if (p.status === 'kirmizi') c.r++
    else c.y++
    by.set(uid, c)
  }
  return [...by.entries()].sort((a, b) => b[1].r - a[1].r || b[1].y - a[1].y || trCompare(placeLabel(data, a[0], rootId), placeLabel(data, b[0], rootId)))
}

/** Saat: dakika başında güncellenir */
function Clock() {
  const [now, setNow] = useState(() => new Date())
  useEffect(() => {
    let t = 0
    const tick = () => {
      setNow(new Date())
      t = window.setTimeout(tick, 60000 - (Date.now() % 60000) + 50)
    }
    t = window.setTimeout(tick, 60000 - (Date.now() % 60000) + 50)
    const vis = () => document.visibilityState === 'visible' && setNow(new Date())
    document.addEventListener('visibilitychange', vis)
    return () => {
      window.clearTimeout(t)
      document.removeEventListener('visibilitychange', vis)
    }
  }, [])
  return (
    <span className="today-clock" data-testid="clock">
      {now.toLocaleTimeString('tr', { hour: '2-digit', minute: '2-digit' })}
    </span>
  )
}

/** Bitmeyen eksikler nerede: bölüm bölüm, en çok açığı olan üstte */
function OpenPlaces({ data, projectId }: { data: AllData; projectId: string }) {
  const list = openPlaces(data, projectId)
  if (!list.length) return null
  const MAX = 5
  return (
    <div className="open-places" data-testid="open-places">
      <small className="muted">Bitmeyen eksikler nerede?</small>
      <ul>
        {list.slice(0, MAX).map(([uid, c]) => (
          <li key={uid}>
            <a href={`#/u/${uid}/eksik`} className="op-row">
              <span className="grow ellipsis">{placeLabel(data, uid, projectId) || data.byId.get(uid)?.name}</span>
              {c.r > 0 && <span className="gc st-kirmizi">{c.r}</span>}
              {c.y > 0 && <span className="gc st-sari">{c.y}</span>}
              <Icon name="chevron" size={14} />
            </a>
          </li>
        ))}
      </ul>
      {list.length > MAX && (
        <a className="link-btn" href={`#/e/${projectId}/acik`}>
          Tüm bölümler ({list.length}) ›
        </a>
      )}
    </div>
  )
}

/** Yeni projede ilk üç adım */
function Onboarding({ data, project, onPick, ro }: { data: AllData; project: Unit; onPick: () => void; ro: boolean }) {
  const [hidden, setHidden] = useState(() => loadPref<boolean>(`onb:${project.id}`, false))
  if (ro || hidden) return null
  const ids = data.descendants(project.id)
  const hasKids = data.kids(project.id).length > 0
  const hasSheet = [...data.sheetsById.values()].some((s) => ids.has(s.unit_id))
  const hasPin = data.pins.some((p) => ids.has(data.pinUnit(p) ?? ''))
  if (hasKids && hasSheet && hasPin) return null
  // Plan yüklenecek bölüm: ilk yaprak bölüm
  let leaf = data.kids(project.id)[0]
  for (let g = 0; leaf && data.kids(leaf.id).length && g < 20; g++) leaf = data.kids(leaf.id)[0]
  const steps = [
    { done: hasKids, title: 'Yapı ağacını kur', sub: 'Blok, kat, daire… istediğin kadar iç içe', href: '#/y' },
    { done: hasSheet, title: 'Plan yükle', sub: 'AutoCAD’den aldığın PDF; çok sayfalı da olur', href: leaf ? `#/u/${leaf.id}` : '#/y' },
    { done: hasPin, title: 'İlk eksiği işaretle', sub: 'Plana dokun, fotoğraf çek, taşerona ata', onClick: onPick },
  ]
  const next = steps.findIndex((s) => !s.done)
  return (
    <section className="card onboarding" data-testid="onboarding">
      <div className="today-head">
        <b>Başlarken</b>
        <button className="link-btn small" onClick={() => (savePref(`onb:${project.id}`, true), setHidden(true))}>
          Gizle
        </button>
      </div>
      <ol className="steps">
        {steps.map((s, i) => {
          const body = (
            <>
              <span className={`step-no${s.done ? ' done' : ''}`}>{s.done ? <Icon name="check" size={16} /> : i + 1}</span>
              <span className="grow">
                <b>{s.title}</b>
                <small className="muted">{s.sub}</small>
              </span>
              {i === next && <Icon name="chevron" size={18} />}
            </>
          )
          return (
            <li key={i} className={`${s.done ? 'done' : ''}${i === next ? ' next' : ''}`}>
              {s.onClick ? (
                <button className="step" onClick={s.onClick} disabled={s.done || (i > 0 && !steps[i - 1].done && !hasSheet)}>
                  {body}
                </button>
              ) : (
                <a className="step" href={s.href}>
                  {body}
                </a>
              )}
            </li>
          )
        })}
      </ol>
    </section>
  )
}

function Welcome({ onCreated }: { onCreated: (id: string) => void }) {
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  const sync = useSync()
  const create = async () => {
    if (!name.trim()) return
    const u = await createUnit(null, 'Proje', name)
    onCreated(u.id)
  }
  return (
    <div className="page tabbed">
      <header className="topbar">
        <div className="top-title">
          <strong>ŞantiyePin</strong>
          <small>Eksik takip ve kalite kontrol</small>
        </div>
        <CloudButton />
      </header>
      <main>
        <GuestBanner />
        <section className="card welcome">
          <h2>Hoş geldin</h2>
          <p className="muted">İlk projeni oluştur. Sonra yapı ağacına bloklarını, katlarını, dairelerini istediğin kadar iç içe eklersin.</p>
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && void create()}
            placeholder="Proje adı (örn. Kartal Konut Projesi)"
            aria-label="Proje adı"
            data-testid="project-name"
          />
          <button className="btn primary" onClick={() => void create()} data-testid="project-create">
            Projeyi oluştur
          </button>
          <div className="or-line">
            <span>ya da</span>
          </div>
          <button
            className="btn"
            disabled={busy}
            onClick={async () => {
              setBusy(true)
              onCreated(await createSampleProject())
            }}
            data-testid="sample-create"
          >
            <Icon name="sparkle" size={18} /> {busy ? 'Hazırlanıyor…' : 'Örnek projeyle dene'}
          </button>
          {sync.session && (
            <p className="muted small-text">
              Başkasının projesine bakacaksan <a href="#/paylasim">Paylaşım ve erişim</a> ekranından onun kullanıcı adına istek gönder.
            </p>
          )}
        </section>
      </main>
      <BottomNav active="ozet" />
    </div>
  )
}

export function ownerLabel(owner: string | null | undefined, sync: SyncState): string | null {
  const uid = sync.session?.user.id
  if (!owner || owner === 'local' || owner === uid) return null
  return sync.owners[owner] ? `@${sync.owners[owner]}` : 'Başka hesap'
}

export function ShareBanner({ ro, by }: { ro: boolean; by: string }) {
  return (
    <div className={`share-banner${ro ? ' ro-banner' : ''}`} data-testid="share-banner">
      {by} hesabının projesi · {ro ? 'sadece görüntüleme' : 'düzenleme yetkin var'}
    </div>
  )
}

function ProjectSwitcher({ data, sync, current, onChoose, onClose }: { data: AllData; sync: SyncState; current: Unit; onChoose: (id: string) => void; onClose: () => void }) {
  const [name, setName] = useState('')
  const [pm, setPm] = useState<string | null>(null)
  const pmRef = useRef<HTMLDivElement>(null)
  const closePm = useCallback(() => setPm(null), [])
  useDismiss(pmRef, pm !== null, closePm)
  const all = data.kids(null)
  const mine = all.filter((p) => !ownerLabel(p.owner_id, sync))
  const shared = all.filter((p) => !!ownerLabel(p.owner_id, sync))
  const row = (p: Unit) => {
    const t = data.tally(p.id)
    const by = ownerLabel(p.owner_id, sync)
    return (
      <li key={p.id} className="proj-li">
        <div className="row clickable" onClick={() => onChoose(p.id)}>
          <span className="grow">
            {p.id === current.id ? <b>{p.name} ✓</b> : p.name}
            {by && (
              <>
                <br />
                <small className="muted">
                  {by} · {canEditOwner(p.owner_id, sync) ? 'düzenleme' : 'görüntüleme'}
                </small>
              </>
            )}
          </span>
          {t.red > 0 && <span className="cnt red">{t.red}</span>}
          {!by && (
            <button
              className="icon-btn"
              onClick={(e) => {
                e.stopPropagation()
                setPm(pm === p.id ? null : p.id)
              }}
              aria-label={`${p.name} seçenekleri`}
              data-testid="project-more"
              data-menu-toggle
            >
              ⋯
            </button>
          )}
        </div>
        {pm === p.id && (
          <div className="inline-add proj-acts" ref={pmRef}>
            <button className="btn grow" onClick={() => (setPm(null), void renameProject(p))}>
              Adını değiştir
            </button>
            <button
              className="btn danger"
              data-testid="project-delete"
              onClick={async () => {
                setPm(null)
                await confirmDeleteProject(p)
              }}
            >
              Projeyi sil
            </button>
          </div>
        )}
      </li>
    )
  }
  return createPortal(
    <div className="sheet-back" onClick={onClose}>
      <div className="bottom-sheet" onClick={(e) => e.stopPropagation()} data-testid="project-sheet">
        <div className="sheet-head">
          <strong>Projeler</strong>
          <button className="icon-btn" onClick={onClose} aria-label="Kapat">
            ✕
          </button>
        </div>
        <h4 className="section-label">PROJELERİM</h4>
        {mine.length === 0 && <p className="muted small-text">Henüz kendi projen yok.</p>}
        <ul className="rows">{mine.map(row)}</ul>
        <div className="inline-add">
          <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Yeni proje adı" aria-label="Yeni proje adı" />
          <button
            className="btn primary"
            onClick={async () => {
              if (!name.trim()) return
              const u = await createUnit(null, 'Proje', name)
              onChoose(u.id)
            }}
          >
            Ekle
          </button>
        </div>
        <h4 className="section-label">BANA PAYLAŞILANLAR</h4>
        {shared.length === 0 ? (
          <p className="muted small-text">
            Başkasının projelerini görmek için{' '}
            <a href="#/paylasim" onClick={onClose}>
              Paylaşım ve erişim
            </a>{' '}
            ekranından istek gönder.
          </p>
        ) : (
          <ul className="rows">{shared.map(row)}</ul>
        )}
      </div>
    </div>,
    document.body,
  )
}
