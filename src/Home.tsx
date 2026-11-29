import { useEffect, useState } from 'react'
import { awaitingApproval, createUnit, deleteUnit, exportBackup, patch, unitDeleteImpact, type Unit } from './db'
import { loadPref, savePref, useAll, type AllData } from './data'
import { SyncBadge } from './Account'
import { canEditOwner, useSync, type SyncState } from './sync'
import { Tree } from './Tree'
import { fmtSize } from './util'

export function Home() {
  const data = useAll()
  const sync = useSync()
  const [pid, setPid] = useState<string | null>(() => loadPref<string | null>('project', null))
  const [switcher, setSwitcher] = useState(false)
  const [q, setQ] = useState('')
  if (!data) return <div className="center-msg">Yükleniyor…</div>

  const projects = data.kids(null)
  const project = (pid && data.byId.get(pid) && !data.byId.get(pid)!.parent_id ? data.byId.get(pid) : projects[0]) ?? null
  const choose = (id: string) => {
    setPid(id)
    savePref('project', id)
    setSwitcher(false)
  }

  if (!project) return <Welcome onCreated={choose} />
  const ro = !canEditOwner(project.owner_id, sync)
  const sharedBy = ownerLabel(project.owner_id, sync)

  const t = data.tally(project.id)
  const waiting = data.waiting(project.id)
  const overdue = data.overdue(project.id)
  const ids = data.descendants(project.id)
  const approvals = data.pins.filter((p) => awaitingApproval(p) && ids.has(data.pinUnit(p) ?? '')).length
  const recent = loadPref<string[]>('recent', [])
    .filter((id) => id !== project.id && ids.has(id))
    .slice(0, 5)
    .map((id) => data.byId.get(id)!)
  const ql = q.trim().toLocaleLowerCase('tr')
  const results = ql
    ? [...ids]
        .map((id) => data.byId.get(id)!)
        .filter((u) => u.id !== project.id && u.name.toLocaleLowerCase('tr').includes(ql))
        .slice(0, 40)
    : []

  return (
    <div className={`page${ro ? ' ro' : ''}`}>
      <header className="topbar">
        <button className="project-btn" onClick={() => setSwitcher(true)} data-testid="project-switch">
          <small>{sharedBy ? `${sharedBy} paylaşıyor` : 'Proje'}</small>
          <strong>{project.name} ▾</strong>
        </button>
        <SyncBadge />
      </header>
      <main>
        {sharedBy && <ShareBanner ro={ro} by={sharedBy} />}
        <label className="search">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
            <circle cx="11" cy="11" r="7" />
            <path d="M20 20l-4-4" />
          </svg>
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Ara: oda, daire, kat…" aria-label="Ara" data-testid="search" />
          {q && (
            <button className="icon-btn" onClick={() => setQ('')} aria-label="Aramayı temizle">
              ✕
            </button>
          )}
        </label>

        {ql ? (
          <section className="card">
            {results.length === 0 && <p className="muted">Sonuç yok.</p>}
            <ul className="rows">
              {results.map((u) => (
                <li key={u.id}>
                  <a className="row clickable" href={`#/u/${u.id}`}>
                    <span className="grow">
                      <b>{u.name}</b>
                      <br />
                      <small className="muted">{data.path(u.id)}</small>
                    </span>
                  </a>
                </li>
              ))}
            </ul>
          </section>
        ) : (
          <>
            <div className="summary">
              <a href={`#/e/${project.id}/kirmizi`} className="sum red" data-testid="sum-red">
                <b>{t.red}</b>
                <small>Açık</small>
              </a>
              <a href={`#/e/${project.id}/sari`} className="sum yellow">
                <b>{t.yellow}</b>
                <small>Devam</small>
              </a>
              <a href={`#/e/${project.id}/yesil`} className="sum green">
                <b>{t.green}</b>
                <small>Bitti</small>
              </a>
            </div>
            {overdue > 0 && (
              <a className="notice late" href={`#/e/${project.id}/gecikmis`} data-testid="overdue">
                {overdue} eksiğin termini geçti — listeyi aç
              </a>
            )}
            {approvals > 0 && (
              <a className="notice info" href={`#/e/${project.id}/onay`} data-testid="approvals">
                {approvals} eksik için taşeron “yaptım” dedi — onayla
              </a>
            )}
            {waiting > 0 && <div className="notice">{waiting} test maddesi onay bekliyor</div>}
            <div className="quick">
              <a className="btn" href={`#/e/${project.id}/acik`}>
                Eksikler · rapor
              </a>
              <a className="btn" href={`#/x/${project.id}`} data-testid="table-link">
                Genel tablo
              </a>
              <a className="btn" href="#/t" data-testid="subs-link">
                Taşeronlar
              </a>
              <a className="btn" href={`#/d/${project.id}`} data-testid="files-link">
                Dosyalar
              </a>
            </div>

            {recent.length > 0 && (
              <>
                <h4 className="section-label">SON AÇTIKLARIN</h4>
                <div className="recents">
                  {recent.map((u) => (
                    <a key={u.id} className="recent" href={`#/u/${u.id}`}>
                      <small className="muted">{data.path(u.id) || project.name}</small>
                      <b>{u.name}</b>
                    </a>
                  ))}
                </div>
              </>
            )}

            <div className="section-head">
              <h4 className="section-label">YAPI</h4>
              <small className="muted">eksik: açık / devam</small>
            </div>
            <Tree data={data} rootId={project.id} rootLabel="Blok / ana katman ekle" />
            <Footer />
          </>
        )}
      </main>
      {switcher && <ProjectSwitcher data={data} sync={sync} current={project} onChoose={choose} onClose={() => setSwitcher(false)} />}
    </div>
  )
}

function Welcome({ onCreated }: { onCreated: (id: string) => void }) {
  const [name, setName] = useState('')
  const create = async () => {
    if (!name.trim()) return
    const u = await createUnit(null, 'Proje', name)
    onCreated(u.id)
  }
  return (
    <div className="page">
      <header className="topbar">
        <div className="top-title">
          <strong>ŞantiyePin</strong>
          <small>Eksik takip ve kalite kontrol</small>
        </div>
        <SyncBadge />
      </header>
      <main>
        <section className="card welcome">
          <h2>Hoş geldin</h2>
          <p className="muted">İlk projeni oluştur. Sonra içine bloklarını, katlarını, dairelerini istediğin kadar katmanla eklersin.</p>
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
          <p className="muted small-text">
            Başkasının projesine bakacaksan <a href="#/paylasim">Paylaşım ve erişim</a> ekranından onun kullanıcı adına istek gönder.
          </p>
        </section>
      </main>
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

function ProjectSwitcher({
  data,
  sync,
  current,
  onChoose,
  onClose,
}: {
  data: AllData
  sync: SyncState
  current: Unit
  onChoose: (id: string) => void
  onClose: () => void
}) {
  const [name, setName] = useState('')
  const all = data.kids(null)
  const mine = all.filter((p) => !ownerLabel(p.owner_id, sync))
  const shared = all.filter((p) => !!ownerLabel(p.owner_id, sync))
  const canEditCurrent = !ownerLabel(current.owner_id, sync)
  const row = (p: Unit) => {
    const t = data.tally(p.id)
    const by = ownerLabel(p.owner_id, sync)
    return (
      <li key={p.id} className="row clickable" onClick={() => onChoose(p.id)}>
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
      </li>
    )
  }
  return (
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
            Başkasının projelerini görmek için <a href="#/paylasim" onClick={onClose}>Paylaşım ve erişim</a> ekranından istek gönder.
          </p>
        ) : (
          <ul className="rows">{shared.map(row)}</ul>
        )}
        {canEditCurrent && (
          <div className="inline-add">
            <button
              className="btn grow"
              onClick={async () => {
                const n = prompt('Projenin yeni adı?', current.name)?.trim()
                if (n) await patch<Unit>('units', current.id, { name: n })
              }}
            >
              “{current.name}” adını değiştir
            </button>
            <button
              className="btn danger"
              onClick={async () => {
                const i = await unitDeleteImpact(current.id)
                if (confirm(`“${current.name}” projesi ve içindeki ${i.units} katman, ${i.sheets} pafta, ${i.pins} pim silinsin mi?`)) {
                  await deleteUnit(current.id)
                  onClose()
                }
              }}
            >
              Sil
            </button>
          </div>
        )}
      </div>
    </div>
  )
}

function Footer() {
  const [info, setInfo] = useState('')
  useEffect(() => {
    void (async () => {
      try {
        const e = await navigator.storage?.estimate?.()
        if (e?.usage !== undefined) setInfo(`Cihazda ${fmtSize(e.usage)} kullanılıyor`)
        if (navigator.storage?.persist && !(await navigator.storage.persisted())) await navigator.storage.persist()
      } catch {
        /* yok say */
      }
    })()
  }, [])
  return (
    <footer className="page-foot">
      <small className="muted">{info}</small>
      <button
        className="btn small"
        onClick={async () => {
          const b = await exportBackup()
          const a = document.createElement('a')
          a.href = URL.createObjectURL(b)
          a.download = `santiyepin-yedek-${new Date().toISOString().slice(0, 10)}.json`
          a.click()
          setTimeout(() => URL.revokeObjectURL(a.href), 5000)
        }}
      >
        Yedek indir
      </button>
    </footer>
  )
}
