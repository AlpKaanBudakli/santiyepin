import { useCallback, useEffect, useState } from 'react'
import { createLink, linkUrl, listLinks, revokeLink, sendLink, type ShareLink } from './links'
import { addSub, patch, softDelete, type Sub } from './db'
import { loadPref, useAll } from './data'
import { SyncBadge } from './Account'
import { trCompare } from './util'
import { ReportButton } from './Report'
import { getSyncState } from './sync'
import { Typeahead } from './Suggest'
import { askConfirm, undoToast } from './Ask'

/** Taşeronlar: iletişim bilgisi, açık iş sayısı ve kendine özel rapor. */
export function SubsScreen() {
  const data = useAll()
  const [name, setName] = useState('')
  const [trade, setTrade] = useState('')
  const [phone, setPhone] = useState('')
  const [edit, setEdit] = useState<string | null>(null)
  const [adding, setAdding] = useState(false)
  const [links, setLinks] = useState<ShareLink[] | null>(null)
  const [linkMsg, setLinkMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const loadLinks = useCallback(async () => {
    try {
      setLinks(await listLinks())
    } catch (e) {
      setLinks([])
      setLinkMsg({ ok: false, text: (e as Error).message })
    }
  }, [])
  useEffect(() => {
    void loadLinks()
  }, [loadLinks])
  if (!data) return <div className="center-msg">Yükleniyor…</div>
  const projectId = loadPref<string | null>('project', null) ?? data.kids(null)[0]?.id
  const project = projectId ? data.byId.get(projectId) : undefined
  const isShared = !!project && project.owner_id !== 'local' && project.owner_id !== getSyncState().session?.user.id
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
    setAdding(false)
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
        {projectId && project && !isShared && !me && subs.length > 0 && (
          <p className="muted small-text">Taşerona kendi eksik listesini link olarak göndermek için hesap gerekli (Daha fazla › Hesap oluştur).</p>
        )}
        {!adding && subs.length > 0 ? (
          <button className="btn dashed full" onClick={() => setAdding(true)} data-testid="sub-open-add">
            ＋ Yeni taşeron
          </button>
        ) : (
          <section className="card">
            <div className="card-head">
              <h3>Yeni taşeron</h3>
              {subs.length > 0 && (
                <button className="icon-btn" onClick={() => setAdding(false)} aria-label="Kapat">
                  ✕
                </button>
              )}
            </div>
            <form
              className="add-form"
              onSubmit={(e) => {
                e.preventDefault()
                void add()
              }}
            >
              <input autoFocus={adding} value={name} onChange={(e) => setName(e.target.value)} placeholder="Firma / ekip adı" aria-label="Taşeron adı" data-testid="sub-name" />
              {subs.some((x) => x.name.toLocaleLowerCase('tr') === name.trim().toLocaleLowerCase('tr')) && <p className="warn-text small-text">“{name.trim()}” zaten listede.</p>}
              <div className="inline-add no-margin">
                <input value={trade} onChange={(e) => setTrade(e.target.value)} placeholder="Branş (ör. elektrik)" aria-label="Branş" />
                <input value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="Telefon" inputMode="tel" aria-label="Telefon" />
              </div>
              <Typeahead kind="trade" value={trade} onPick={setTrade} min={1} />
              <button className="btn primary" disabled={!name.trim()} data-testid="sub-add">
                Ekle
              </button>
            </form>
          </section>
        )}
        {linkMsg && <p className={linkMsg.ok ? 'ok-text' : 'err-text'}>{linkMsg.text}</p>}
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
                    {projectId && st.open + st.prog > 0 && <ReportButton data={data} rootId={projectId} filter={{ status: 'acik', sub: s.id }} title={project?.name ?? ''} quiet />}
                    {s.phone && (
                      <a className="btn small" href={`tel:${s.phone.replace(/\s/g, '')}`}>
                        Ara
                      </a>
                    )}
                  </div>
                  {projectId && project && !isShared && me && (
                    <SubLink
                      link={links?.find((l) => l.sub_id === s.id && l.project_id === projectId) ?? null}
                      loading={links === null}
                      onCreate={async () => {
                        setLinkMsg(null)
                        try {
                          const l = await createLink(projectId, s.id)
                          await loadLinks()
                          const r = await sendLink(linkUrl(l.token), s.name, project.name, s.phone)
                          if (r === 'copied') setLinkMsg({ ok: true, text: 'Link kopyalandı; WhatsApp’a yapıştırabilirsin.' })
                        } catch (e) {
                          setLinkMsg({ ok: false, text: (e as Error).message })
                        }
                      }}
                      onSend={async (l) => {
                        const r = await sendLink(linkUrl(l.token), s.name, project.name, s.phone)
                        if (r === 'copied') setLinkMsg({ ok: true, text: 'Link kopyalandı.' })
                      }}
                      onRevoke={async (l) => {
                        if (
                          !(await askConfirm({
                            title: 'Link iptal edilsin mi?',
                            message: `${s.name} artık eksik listesini göremez. İstersen sonra yeni link gönderebilirsin.`,
                            ok: 'İptal et',
                            danger: true,
                          }))
                        )
                          return
                        try {
                          await revokeLink(l.id)
                          await loadLinks()
                        } catch (e) {
                          setLinkMsg({ ok: false, text: (e as Error).message })
                        }
                      }}
                    />
                  )}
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
      {trade.trim() !== (sub.trade ?? '') && <Typeahead kind="trade" value={trade} onPick={setTrade} min={1} />}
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
            if (await askConfirm({ title: `“${sub.name}” silinsin mi?`, message: 'Atandığı eksiklerde taşeron görünmez olur; geri alınca yine görünür.', ok: 'Sil', danger: true })) {
              undoToast(`“${sub.name}” silindi`, await softDelete('subs', sub.id))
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

function SubLink({
  link,
  loading,
  onCreate,
  onSend,
  onRevoke,
}: {
  link: ShareLink | null
  loading: boolean
  onCreate: () => Promise<void>
  onSend: (l: ShareLink) => Promise<void>
  onRevoke: (l: ShareLink) => Promise<void>
}) {
  const [busy, setBusy] = useState(false)
  const run = async (f: () => Promise<void>) => {
    setBusy(true)
    try {
      await f()
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="sub-link">
      {link ? (
        <>
          <small className="ok-text">Taşeron linki aktif · {new Date(link.created_at).toLocaleDateString('tr')}</small>
          <div className="inline-add no-margin wrap">
            <button className="btn small primary" disabled={busy} onClick={() => void run(() => onSend(link))}>
              Linki gönder
            </button>
            <button className="btn small" onClick={() => void navigator.clipboard?.writeText(linkUrl(link.token))}>
              Kopyala
            </button>
            <button className="btn small danger" disabled={busy} onClick={() => void run(() => onRevoke(link))}>
              İptal et
            </button>
          </div>
        </>
      ) : (
        <button className="btn small primary" disabled={busy || loading} onClick={() => void run(onCreate)} data-testid="sub-link-create">
          {busy ? 'Hazırlanıyor…' : '🔗 Taşerona link gönder'}
        </button>
      )}
      <small className="muted">Taşeron hesap açmadan sadece kendi eksiklerini görür, “Yaptım” deyip fotoğraf gönderebilir; sen onaylayınca kapanır.</small>
    </div>
  )
}
