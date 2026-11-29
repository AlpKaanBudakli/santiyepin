import { useState } from 'react'
import { addSub, patch, softDelete, type Sub } from './db'
import { loadPref, useAll } from './data'
import { SyncBadge } from './Account'
import { trCompare } from './util'
import { ReportButton } from './Report'
import { getSyncState } from './sync'

/** Taşeronlar: iletişim bilgisi, açık iş sayısı ve kendine özel rapor. */
export function SubsScreen() {
  const data = useAll()
  const [name, setName] = useState('')
  const [trade, setTrade] = useState('')
  const [phone, setPhone] = useState('')
  const [edit, setEdit] = useState<string | null>(null)
  if (!data) return <div className="center-msg">Yükleniyor…</div>
  const projectId = loadPref<string | null>('project', null) ?? data.kids(null)[0]?.id
  const project = projectId ? data.byId.get(projectId) : undefined
  const me = getSyncState().session?.user.id
  const subs = [...data.subs.values()].filter((x) => x.owner_id === 'local' || x.owner_id === me).sort((a, b) => trCompare(a.name, b.name))
  const ids = projectId ? data.descendants(projectId) : new Set<string>()
  const projPins = data.pins.filter((p) => ids.has(data.pinUnit(p) ?? ''))
  const stat = (id: string) => {
    const ps = projPins.filter((p) => p.subcontractor_id === id)
    return { open: ps.filter((p) => p.status === 'kirmizi').length, prog: ps.filter((p) => p.status === 'sari').length, done: ps.filter((p) => p.status === 'yesil').length }
  }
  const add = async () => {
    if (!name.trim()) return
    await addSub(name, trade, phone)
    setName('')
    setTrade('')
    setPhone('')
  }
  return (
    <div className="page">
      <header className="topbar">
        <a className="icon-btn" href="#/" aria-label="Geri">
          ←
        </a>
        <div className="top-title">
          <small className="ellipsis">{project?.name}</small>
          <strong>Taşeronlar</strong>
        </div>
        <SyncBadge />
      </header>
      <main>
        <section className="card">
          <h3>Yeni taşeron</h3>
          <div className="add-form">
            <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Firma / ekip adı" aria-label="Taşeron adı" data-testid="sub-name" />
            <div className="inline-add no-margin">
              <input value={trade} onChange={(e) => setTrade(e.target.value)} placeholder="Branş (alçı, elektrik…)" aria-label="Branş" />
              <input value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="Telefon" inputMode="tel" aria-label="Telefon" />
            </div>
            <button className="btn primary" onClick={() => void add()} data-testid="sub-add">
              Ekle
            </button>
          </div>
        </section>
        {subs.length === 0 && <p className="muted">Henüz taşeron yok. Eksik kaydederken de ekleyebilirsin.</p>}
        {subs.map((s) => {
          const st = stat(s.id)
          return (
            <section key={s.id} className="card sub-card">
              {edit === s.id ? (
                <SubEdit sub={s} onDone={() => setEdit(null)} />
              ) : (
                <>
                  <div className="card-head">
                    <div className="grow">
                      <h3>{s.name}</h3>
                      <small className="muted">{[s.trade, s.phone].filter(Boolean).join(' · ') || 'branş / telefon yok'}</small>
                    </div>
                    <button className="btn small" onClick={() => setEdit(s.id)}>
                      Düzenle
                    </button>
                  </div>
                  <p className="sub-stats">
                    <span className="cnt red">{st.open}</span> açık <span className="cnt yellow">{st.prog}</span> devam · {st.done} bitti
                  </p>
                  <div className="inline-add no-margin wrap">
                    {projectId && (
                      <a className="btn small" href={`#/e/${projectId}/acik/${s.id}`}>
                        Eksiklerini gör
                      </a>
                    )}
                    {projectId && st.open + st.prog > 0 && (
                      <ReportButton data={data} rootId={projectId} filter={{ status: 'acik', sub: s.id }} title={project?.name ?? ''} />
                    )}
                    {s.phone && (
                      <a className="btn small" href={`tel:${s.phone.replace(/\s/g, '')}`}>
                        Ara
                      </a>
                    )}
                  </div>
                </>
              )}
            </section>
          )
        })}
      </main>
    </div>
  )
}

function SubEdit({ sub, onDone }: { sub: Sub; onDone: () => void }) {
  const [name, setName] = useState(sub.name)
  const [trade, setTrade] = useState(sub.trade ?? '')
  const [phone, setPhone] = useState(sub.phone ?? '')
  return (
    <div className="add-form">
      <input value={name} onChange={(e) => setName(e.target.value)} aria-label="Taşeron adı" />
      <input value={trade} onChange={(e) => setTrade(e.target.value)} placeholder="Branş" aria-label="Branş" />
      <input value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="Telefon" inputMode="tel" aria-label="Telefon" />
      <div className="inline-add no-margin">
        <button
          className="btn primary grow"
          onClick={async () => {
            if (name.trim()) await patch<Sub>('subs', sub.id, { name: name.trim(), trade: trade.trim() || null, phone: phone.trim() || null })
            onDone()
          }}
        >
          Kaydet
        </button>
        <button
          className="btn danger"
          onClick={async () => {
            if (confirm(`“${sub.name}” silinsin mi? Atandığı eksikler taşeronsuz kalır.`)) {
              await softDelete('subs', sub.id)
              onDone()
            }
          }}
        >
          Sil
        </button>
        <button className="btn" onClick={onDone}>
          Vazgeç
        </button>
      </div>
    </div>
  )
}
