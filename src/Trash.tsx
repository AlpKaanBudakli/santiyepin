import type { ModuleKey } from './scopes'
import { useLiveQuery } from 'dexie-react-hooks'
import { useState } from 'react'
import { TRASH_DAYS, db, restoreDeleted } from './db'
import { Icon, type IconName } from './Icon'
import { CloudButton } from './Shell'
import { canEditOwner, purgeNow, useSync } from './sync'
import { askConfirm } from './Ask'

/*
 * Çöp kutusu: son 30 günde silinenler. Her satır bir silme işlemidir;
 * "Geri al" o işlemde birlikte silinen her şeyi (alt bölümler, paftalar, eksikler, dosyalar…) geri getirir.
 */

interface Entry {
  at: string
  kind: string
  icon: IconName
  name: string
  where: string
  owner: string
  count: number
}

const alive = (r?: { deleted_at: string | null } | null) => !!r && !r.deleted_at

async function load(): Promise<Entry[]> {
  const cutoff = new Date(Date.now() - TRASH_DAYS * 864e5).toISOString()
  const recent = (r: { deleted_at: string | null }) => !!r.deleted_at && r.deleted_at >= cutoff
  const [units, sheets, pins, checks, logs, subs, dfolders, docs, tasks, mlayers, markups] = await Promise.all([
    db.units.toArray(),
    db.sheets.toArray(),
    db.pins.toArray(),
    db.checks.toArray(),
    db.logs.toArray(),
    db.subs.toArray(),
    db.dfolders.toArray(),
    db.docs.toArray(),
    db.tasks.toArray(),
    db.mlayers.toArray(),
    db.markups.toArray(),
  ])
  const U = new Map(units.map((u) => [u.id, u]))
  const S = new Map(sheets.map((s) => [s.id, s]))
  const F = new Map(dfolders.map((f) => [f.id, f]))
  // Aynı anda silinenlerin sayısı (aynı işlem)
  const count = new Map<string, number>()
  for (const r of [...units, ...sheets, ...pins, ...checks, ...logs, ...subs, ...dfolders, ...docs, ...tasks, ...mlayers, ...markups])
    if (r.deleted_at && r.deleted_at >= cutoff) count.set(r.deleted_at, (count.get(r.deleted_at) ?? 0) + 1)
  const path = (id: string | null | undefined) => {
    const out: string[] = []
    let u = id ? U.get(id) : undefined
    let g = 0
    while (u && g++ < 40) {
      out.unshift(u.name)
      u = u.parent_id ? U.get(u.parent_id) : undefined
    }
    return out.join(' › ')
  }
  const out: Entry[] = []
  const add = (r: { deleted_at: string | null; owner_id: string }, kind: string, icon: IconName, name: string, where: string) =>
    out.push({ at: r.deleted_at!, kind, icon, name: name || 'adsız', where, owner: r.owner_id, count: count.get(r.deleted_at!) ?? 1 })

  // Yalnızca "kökü" silinenler listelenir: üstü yerinde duranlar. Üstüyle birlikte silinenler onun satırında sayılır.
  for (const u of units.filter(recent)) {
    if (!u.parent_id) add(u, 'Proje', 'home', u.name, '')
    else if (alive(U.get(u.parent_id))) add(u, 'Bölüm', 'tree', u.name, path(u.parent_id))
  }
  for (const s of sheets.filter(recent)) if (alive(U.get(s.unit_id))) add(s, 'Pafta', 'plan', `${s.code} · rev ${s.revision}`, path(s.unit_id))
  for (const p of pins.filter(recent)) {
    const s = S.get(p.sheet_id)
    if (alive(s)) add(p, 'Eksik', 'pin', `#${p.pin_no} ${p.title ?? ''}`.trim(), `${path(s!.unit_id)} · ${s!.code}`)
  }
  for (const c of checks.filter(recent)) if (alive(U.get(c.unit_id))) add(c, 'Test maddesi', 'test', c.title, path(c.unit_id))
  for (const l of logs.filter(recent)) if (l.unit_id && alive(U.get(l.unit_id))) add(l, 'Kayıt', 'report', l.title, path(l.unit_id))
  for (const f of dfolders.filter(recent)) if (alive(U.get(f.project_id)) && (!f.parent_id || alive(F.get(f.parent_id)))) add(f, 'Klasör', 'folder', f.name, path(f.project_id))
  for (const d of docs.filter(recent))
    if (alive(U.get(d.project_id)) && (!d.folder_id || alive(F.get(d.folder_id)))) add(d, d.kind === 'note' ? 'Not' : d.kind === 'link' ? 'Bağlantı' : 'Dosya', 'folder', d.name, path(d.project_id))
  for (const t of tasks.filter(recent)) if (alive(U.get(t.project_id))) add(t, 'Yapılacak', 'todo', t.title, path(t.project_id))
  for (const s of subs.filter(recent)) add(s, 'Taşeron', 'users', s.name, '')
  return out.sort((a, b) => b.at.localeCompare(a.at))
}

const ago = (iso: string) => {
  const d = Math.floor((Date.now() - new Date(iso).getTime()) / 864e5)
  const t = new Date(iso).toLocaleTimeString('tr', { hour: '2-digit', minute: '2-digit' })
  return d === 0 ? `bugün ${t}` : d === 1 ? `dün ${t}` : `${d} gün önce`
}
const left = (iso: string) => Math.max(0, TRASH_DAYS - Math.floor((Date.now() - new Date(iso).getTime()) / 864e5))

export function TrashScreen() {
  const list = useLiveQuery(load, [])
  const sync = useSync()
  const [busy, setBusy] = useState<string | null>(null)
  const [done, setDone] = useState<string | null>(null)
  return (
    <div className="page tabbed" data-testid="trash-screen">
      <header className="topbar">
        <a className="icon-btn" href="#/m" aria-label="Geri">
          ←
        </a>
        <div className="top-title">
          <small>Son {TRASH_DAYS} gün</small>
          <strong>Çöp kutusu</strong>
        </div>
        <CloudButton />
      </header>
      <main>
        <p className="muted small-text trash-note">
          Silinenler {TRASH_DAYS} gün burada bekler; “Geri al” deyince birlikte silinen her şeyiyle eski yerine döner. Süresi dolanlar kalıcı olarak silinir ve yer açılır.
        </p>
        {list && list.some((e) => canEditOwner(e.owner, sync, trashModule(e.kind))) && (
          <div className="trash-actions">
            <button
              className="btn small danger"
              onClick={async () => {
                const mine = list.filter((e) => canEditOwner(e.owner, sync, trashModule(e.kind)))
                const n = mine.reduce((a, e) => a + e.count, 0)
                if (
                  !(await askConfirm({
                    title: 'Çöp kutusu boşaltılsın mı?',
                    message: `${mine.length} silme işlemi (toplam ${n} öğe) kalıcı olarak silinir ve dosyaları buluttan kaldırılır. Bu işlem geri alınamaz.`,
                    ok: 'Kalıcı olarak sil',
                    danger: true,
                  }))
                )
                  return
                setBusy('*')
                await purgeNow([...new Set(mine.map((e) => e.at))])
                setBusy(null)
                setDone('Çöp kutusu boşaltıldı.')
              }}
              disabled={busy === '*'}
              data-testid="trash-empty"
            >
              <Icon name="trash" size={16} /> Çöp kutusunu boşalt
            </button>
          </div>
        )}
        {done && <div className="ok-text">{done}</div>}
        {list === undefined ? null : list.length === 0 ? (
          <div className="empty-box">
            <Icon name="check" size={36} />
            <p>Çöp kutusu boş.</p>
          </div>
        ) : (
          <ul className="rows trash-list">
            {list.map((e) => {
              const can = canEditOwner(e.owner, sync, trashModule(e.kind))
              return (
                <li key={e.kind + e.at + e.name} className="row" data-testid="trash-row">
                  <span className="trash-ic">
                    <Icon name={e.icon} size={18} />
                  </span>
                  <span className="grow">
                    <b className="ellipsis block">{e.name}</b>
                    <small className="muted">
                      {e.kind}
                      {e.where ? ` · ${e.where}` : ''}
                    </small>
                    <small className="muted block">
                      {ago(e.at)} silindi{e.count > 1 ? ` · içindekilerle ${e.count} öğe` : ''} · {left(e.at)} gün sonra kalıcı silinir
                    </small>
                  </span>
                  {can && (
                    <button
                      className="icon-btn trash-del"
                      aria-label="Kalıcı olarak sil"
                      title="Kalıcı olarak sil"
                      disabled={busy === e.at}
                      onClick={async () => {
                        if (
                          !(await askConfirm({
                            title: `“${e.name}” kalıcı olarak silinsin mi?`,
                            message: `${e.count > 1 ? `İçindekilerle birlikte ${e.count} öğe` : 'Bu öğe'} kalıcı olarak silinir. Bu işlem geri alınamaz.`,
                            ok: 'Kalıcı olarak sil',
                            danger: true,
                          }))
                        )
                          return
                        setBusy(e.at)
                        await purgeNow([e.at])
                        setBusy(null)
                        setDone(`“${e.name}” kalıcı olarak silindi.`)
                      }}
                      data-testid="trash-purge"
                    >
                      <Icon name="trash" size={17} />
                    </button>
                  )}
                  {can && (
                    <button
                      className="btn small"
                      disabled={busy === e.at}
                      onClick={async () => {
                        setBusy(e.at)
                        const n = await restoreDeleted(e.at)
                        setBusy(null)
                        setDone(`“${e.name}” geri alındı${n > 1 ? ` (${n} öğe)` : ''}.`)
                      }}
                      data-testid="trash-restore"
                    >
                      Geri al
                    </button>
                  )}
                </li>
              )
            })}
          </ul>
        )}
      </main>
    </div>
  )
}

/** Çöpteki kaydın hangi bölüme ait olduğu (geri alma / kalıcı silme izni o bölümün düzenleme iznine bakar) */
function trashModule(kind: string): ModuleKey | null {
  if (kind === 'Pafta' || kind === 'Eksik') return 'plan'
  if (kind === 'Test maddesi') return 'test'
  if (kind === 'Kayıt') return 'kayit'
  if (kind === 'Klasör' || kind === 'Not' || kind === 'Bağlantı' || kind === 'Dosya') return 'dosya'
  if (kind === 'Yapılacak') return 'yapilacak'
  if (kind === 'Taşeron') return 'taseron'
  return null
}
