import { useEffect, useRef, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import {
  DEFAULT_FOLDERS,
  UNIT_TYPES,
  addCheck,
  addLog,
  addSheet,
  alive,
  createUnit,
  db,
  deleteSheet,
  deleteUnit,
  exportBackup,
  patch,
  setCheckStatus,
  softDelete,
  unitDeleteImpact,
  unitStats,
  type AnswerType,
  type Check,
  type CheckStatus,
  type Unit,
} from './db'
import { inspectPdf } from './pdf'
import { fmtSize, trCompare } from './util'

const NEXT_TYPE: Record<string, string> = { parsel: 'Blok', blok: 'Kat', kat: 'Aks' }
const CHECK_LABEL: Record<CheckStatus, string> = { beklemede: 'Beklemede', devam: 'Devam Ediyor', onaylandi: 'Onaylandı' }

function Breadcrumb({ unit }: { unit: Unit }) {
  const chain = useLiveQuery(async () => {
    const out: Unit[] = []
    let cur: Unit | undefined = unit
    let guard = 0
    while (cur && guard++ < 20) {
      out.unshift(cur)
      cur = cur.parent_id ? await db.units.get(cur.parent_id) : undefined
    }
    return out
  }, [unit.id, unit.parent_id])
  return (
    <nav className="crumbs">
      <a href="#/">Ana</a>
      {(chain ?? []).map((u) => (
        <span key={u.id}>
          {' › '}
          {u.id === unit.id ? <b>{u.name}</b> : <a href={`#/u/${u.id}`}>{u.name}</a>}
        </span>
      ))}
    </nav>
  )
}

function Stats({ unitId }: { unitId: string }) {
  const s = useLiveQuery(() => unitStats(unitId), [unitId])
  const tick = useLiveQuery(async () => (await db.pins.count()) + (await db.logs.count()) + (await db.checks.count()), [])
  void tick
  if (!s) return null
  return (
    <div className="stats" data-testid="stats">
      <div className="stat">
        <b>{s.progress === null ? '—' : `%${s.progress}`}</b>
        <small>İlerleme</small>
      </div>
      <div className="stat">
        <b>
          {s.checksDone}/{s.checksTotal}
        </b>
        <small>Test onayı</small>
      </div>
      <div className="stat">
        <b>
          <span className="dot st-kirmizi" />
          {s.red} <span className="dot st-sari" />
          {s.yellow} <span className="dot st-yesil" />
          {s.green}
        </b>
        <small>Eksikler</small>
      </div>
    </div>
  )
}

function Children({ parent }: { parent: Unit | null }) {
  const pid = parent?.id ?? null
  const kids = useLiveQuery(() => db.units.filter((u) => u.parent_id === pid && alive(u)).toArray(), [pid])
  const [adding, setAdding] = useState(false)
  const [type, setType] = useState(parent ? (NEXT_TYPE[parent.unit_type.toLocaleLowerCase('tr')] ?? 'Kat') : 'Parsel')
  const [name, setName] = useState('')
  const [custom, setCustom] = useState('')
  if (!kids) return null
  const sorted = [...kids].sort((a, b) => a.sort_order - b.sort_order || trCompare(a.name, b.name))
  const typeName = type === '__custom' ? custom : type

  const submit = async () => {
    if (!name.trim() || !typeName.trim()) return
    await createUnit(pid, typeName, name)
    setName('')
    setAdding(false)
  }

  return (
    <section className="card">
      <div className="card-head">
        <h3>{parent ? 'Alt birimler' : 'Parseller'}</h3>
        <button className="btn small primary" onClick={() => setAdding((v) => !v)} data-testid="add-unit">
          ＋ Ekle
        </button>
      </div>
      {adding && (
        <div className="add-form">
          <select value={type} onChange={(e) => setType(e.target.value)}>
            {UNIT_TYPES.map((t) => (
              <option key={t}>{t}</option>
            ))}
            <option value="__custom">Başka…</option>
          </select>
          {type === '__custom' && <input placeholder="Tür (örn. Bodrum)" value={custom} onChange={(e) => setCustom(e.target.value)} />}
          <input
            placeholder="Ad (örn. A Blok, 3. Kat)"
            value={name}
            autoFocus
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && void submit()}
            data-testid="unit-name"
          />
          <button className="btn primary" onClick={() => void submit()} data-testid="unit-save">
            Kaydet
          </button>
        </div>
      )}
      {sorted.length === 0 && !adding && <p className="muted">Henüz bir şey yok. “Ekle” ile başla.</p>}
      <ul className="rows">
        {sorted.map((u) => (
          <ChildRow key={u.id} unit={u} />
        ))}
      </ul>
    </section>
  )
}

function ChildRow({ unit }: { unit: Unit }) {
  const [menu, setMenu] = useState(false)
  return (
    <li className="row">
      <a className="grow row-link" href={`#/u/${unit.id}`}>
        <small className="tag">{unit.unit_type}</small> {unit.name}
      </a>
      <button className="icon-btn" onClick={() => setMenu((v) => !v)} aria-label="Menü">
        ⋯
      </button>
      {menu && (
        <div className="row-menu">
          <button
            onClick={async () => {
              const n = prompt('Yeni ad?', unit.name)?.trim()
              if (n) await patch<Unit>('units', unit.id, { name: n })
              setMenu(false)
            }}
          >
            Adını değiştir
          </button>
          <button
            className="danger-text"
            onClick={async () => {
              const i = await unitDeleteImpact(unit.id)
              const extra =
                i.units + i.sheets + i.pins > 0 ? `\n\nBununla birlikte ${i.units} alt birim, ${i.sheets} pafta, ${i.pins} pim de silinir.` : ''
              if (confirm(`“${unit.name}” silinsin mi?${extra}`)) await deleteUnit(unit.id)
              setMenu(false)
            }}
          >
            Sil
          </button>
        </div>
      )}
    </li>
  )
}

function Sheets({ unit }: { unit: Unit }) {
  const sheets = useLiveQuery(() => db.sheets.where('unit_id').equals(unit.id).filter(alive).toArray(), [unit.id])
  const pinCounts = useLiveQuery(async () => {
    const out: Record<string, number> = {}
    const all = await db.pins.filter(alive).toArray()
    for (const p of all) out[p.sheet_id] = (out[p.sheet_id] ?? 0) + 1
    return out
  }, [])
  const ref = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)

  const upload = async (f: File | undefined) => {
    if (!f) return
    setBusy(true)
    setMsg(null)
    try {
      const r = await inspectPdf(f)
      if (!r.ok) {
        setMsg({ ok: false, text: r.error })
        return
      }
      const code = f.name.replace(/\.pdf$/i, '').trim() || 'Pafta'
      const s = await addSheet(unit.id, code, f, r)
      setMsg({
        ok: true,
        text: `“${code}” yüklendi${s.revision > 1 ? ` (revizyon ${s.revision}, eskisi arşive alındı)` : ''}.${r.renderMs > 4000 ? ' Bu pafta çok ağır; yavaş açılabilir.' : ''}`,
      })
    } catch {
      setMsg({ ok: false, text: 'Yükleme başarısız. Cihazda yer kalmamış olabilir.' })
    } finally {
      setBusy(false)
      if (ref.current) ref.current.value = ''
    }
  }

  const list = [...(sheets ?? [])].sort((a, b) => trCompare(a.code, b.code) || b.revision - a.revision)
  return (
    <section className="card">
      <div className="card-head">
        <h3>Paftalar</h3>
        <button className="btn small primary" disabled={busy} onClick={() => ref.current?.click()} data-testid="upload-pdf">
          {busy ? 'Kontrol ediliyor…' : '＋ PDF yükle'}
        </button>
        <input ref={ref} type="file" accept="application/pdf,.pdf" hidden onChange={(e) => void upload(e.target.files?.[0])} data-testid="pdf-input" />
      </div>
      {msg && <div className={msg.ok ? 'ok-text' : 'err-text'}>{msg.text}</div>}
      {list.length === 0 && <p className="muted">AutoCAD’den aldığın tek sayfalık PDF’i yükle.</p>}
      <ul className="rows">
        {list.map((s) => (
          <li key={s.id} className="row">
            <a className="grow row-link" href={`#/s/${s.id}`}>
              <b>{s.code}</b> <small className="tag">rev {s.revision}</small>
              {!s.is_current && <small className="tag old">eski</small>}
              <br />
              <small className="muted">
                {fmtSize(s.file_size_bytes)} · {pinCounts?.[s.id] ?? 0} pim
              </small>
            </a>
            <button
              className="icon-btn"
              aria-label="Sil"
              onClick={async () => {
                if (confirm(`“${s.code}” (rev ${s.revision}) ve üzerindeki pimler silinsin mi?`)) await deleteSheet(s.id)
              }}
            >
              🗑
            </button>
          </li>
        ))}
      </ul>
    </section>
  )
}

function Checks({ unit }: { unit: Unit }) {
  const checks = useLiveQuery(() => db.checks.where('unit_id').equals(unit.id).filter(alive).toArray(), [unit.id])
  const [open, setOpen] = useState<string | null>(null)
  if (!checks) return null
  const list = [...checks].sort((a, b) => a.sort_order - b.sort_order)
  const done = list.filter((c) => c.status === 'onaylandi').length
  return (
    <section className="card">
      <div className="card-head">
        <h3>
          Test ve onay <small className="muted">{done}/{list.length}</small>
        </h3>
        <button
          className="btn small"
          onClick={async () => {
            const t = prompt('Yeni madde?')?.trim()
            if (t) await addCheck(unit.id, t)
          }}
        >
          ＋ Madde
        </button>
      </div>
      {list.length === 0 && <p className="muted">Madde yok.</p>}
      <ul className="rows">
        {list.map((c) => (
          <CheckRow key={c.id} c={c} open={open === c.id} toggle={() => setOpen(open === c.id ? null : c.id)} />
        ))}
      </ul>
    </section>
  )
}

function CheckRow({ c, open, toggle }: { c: Check; open: boolean; toggle: () => void }) {
  return (
    <li className="check">
      <div className="row clickable" onClick={toggle}>
        <span className={`dot st-chk-${c.status}`} />
        <span className="grow">{c.title}</span>
        <small className="muted">{CHECK_LABEL[c.status]}</small>
      </div>
      {open && (
        <div className="check-body">
          <select value={c.status} onChange={(e) => void setCheckStatus(c, e.target.value as CheckStatus)}>
            {(Object.keys(CHECK_LABEL) as CheckStatus[]).map((k) => (
              <option key={k} value={k}>
                {CHECK_LABEL[k]}
              </option>
            ))}
          </select>
          <label className="field">
            Onay tarihi
            <input type="date" value={c.approved_date ?? ''} onChange={(e) => void patch<Check>('checks', c.id, { approved_date: e.target.value || null })} />
          </label>
          <label className="field">
            Onaylayan / not
            <input defaultValue={c.approver_note ?? ''} onBlur={(e) => e.target.value !== (c.approver_note ?? '') && void patch<Check>('checks', c.id, { approver_note: e.target.value })} />
          </label>
          <button
            className="btn danger small"
            onClick={() => confirm('Madde silinsin mi?') && void softDelete('checks', c.id)}
          >
            Maddeyi sil
          </button>
        </div>
      )}
    </li>
  )
}

function Logs({ unit }: { unit: Unit }) {
  const logs = useLiveQuery(() => db.logs.where('unit_id').equals(unit.id).filter(alive).toArray(), [unit.id])
  const [folder, setFolder] = useState<string>('Hepsi')
  const [adding, setAdding] = useState(false)
  const [title, setTitle] = useState('')
  const [kind, setKind] = useState<AnswerType>('yuzde')
  const [val, setVal] = useState('')
  const [fSel, setFSel] = useState('Mekanik')
  const [fNew, setFNew] = useState('')
  if (!logs) return null
  const folders = [...new Set([...DEFAULT_FOLDERS, ...logs.map((l) => l.folder)])]
  const shown = (folder === 'Hepsi' ? logs : logs.filter((l) => l.folder === folder)).sort((a, b) => b.created_at.localeCompare(a.created_at))
  const fname = fSel === '__new' ? fNew : fSel

  const save = async () => {
    if (!title.trim()) return
    let num: number | null = null
    let txt: string | null = null
    if (kind === 'yuzde') {
      num = Math.min(100, Math.max(0, parseFloat(val.replace(',', '.'))))
      if (Number.isNaN(num)) return
    } else if (kind === 'sayi') {
      num = parseFloat(val.replace(',', '.'))
      if (Number.isNaN(num)) return
    } else txt = val
    await addLog(unit.id, fname, title, kind, num, txt)
    setTitle('')
    setVal('')
    setAdding(false)
  }

  const show = (l: (typeof logs)[number]) =>
    l.answer_type === 'yuzde' ? `%${l.value_numeric}` : l.answer_type === 'sayi' ? String(l.value_numeric) : l.value_text

  return (
    <section className="card">
      <div className="card-head">
        <h3>Kayıtlar</h3>
        <button className="btn small primary" onClick={() => setAdding((v) => !v)} data-testid="add-log">
          ＋ Kayıt
        </button>
      </div>
      <div className="filters">
        {['Hepsi', ...folders].map((f) => (
          <button key={f} className={`chip${folder === f ? ' on' : ''}`} onClick={() => setFolder(f)}>
            {f}
          </button>
        ))}
      </div>
      {adding && (
        <div className="add-form">
          <select value={fSel} onChange={(e) => setFSel(e.target.value)}>
            {folders.map((f) => (
              <option key={f}>{f}</option>
            ))}
            <option value="__new">+ Yeni klasör…</option>
          </select>
          {fSel === '__new' && <input placeholder="Klasör adı (örn. Yangın Testi)" value={fNew} onChange={(e) => setFNew(e.target.value)} />}
          <input placeholder="Başlık (örn. Alçıpan)" value={title} onChange={(e) => setTitle(e.target.value)} data-testid="log-title" />
          <select value={kind} onChange={(e) => setKind(e.target.value as AnswerType)}>
            <option value="yuzde">Yüzde (ilerlemeye katılır)</option>
            <option value="sayi">Sayı</option>
            <option value="metin">Metin</option>
            <option value="evet_hayir">Evet / Hayır</option>
          </select>
          {kind === 'evet_hayir' ? (
            <select value={val} onChange={(e) => setVal(e.target.value)}>
              <option value="">Seç…</option>
              <option>Evet</option>
              <option>Hayır</option>
            </select>
          ) : (
            <input
              placeholder={kind === 'yuzde' ? '0–100' : kind === 'sayi' ? 'Sayı' : 'Metin'}
              inputMode={kind === 'metin' ? 'text' : 'decimal'}
              value={val}
              onChange={(e) => setVal(e.target.value)}
              data-testid="log-value"
            />
          )}
          <button className="btn primary" onClick={() => void save()} data-testid="log-save">
            Kaydet
          </button>
        </div>
      )}
      {shown.length === 0 && !adding && <p className="muted">Kayıt yok.</p>}
      <ul className="rows">
        {shown.slice(0, 100).map((l) => (
          <li key={l.id} className="row">
            <span className="grow">
              <small className="tag">{l.folder}</small> {l.title}
              <br />
              <small className="muted">{l.logged_on}</small>
            </span>
            <b>{show(l)}</b>
            <button className="icon-btn" aria-label="Sil" onClick={() => confirm('Kayıt silinsin mi?') && void softDelete('logs', l.id)}>
              🗑
            </button>
          </li>
        ))}
      </ul>
      {shown.length > 100 && <p className="muted">İlk 100 kayıt gösteriliyor.</p>}
    </section>
  )
}

function Footer() {
  const [info, setInfo] = useState('')
  const [persisted, setPersisted] = useState<boolean | null>(null)
  useEffect(() => {
    void (async () => {
      try {
        const e = await navigator.storage?.estimate?.()
        if (e?.usage !== undefined) setInfo(`Cihazda ${fmtSize(e.usage)} kullanılıyor`)
        setPersisted((await navigator.storage?.persisted?.()) ?? null)
        if (navigator.storage?.persist && !(await navigator.storage.persisted())) setPersisted(await navigator.storage.persist())
      } catch {
        /* yok say */
      }
    })()
  }, [])
  return (
    <footer className="page-foot">
      <small className="muted">
        {info} {persisted === false && '· Tarayıcı verileri silebilir, yedek al'}
      </small>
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

export function UnitScreen({ unitId }: { unitId: string | null }) {
  const unit = useLiveQuery(async () => (unitId ? ((await db.units.get(unitId)) ?? null) : null), [unitId])
  if (unitId && unit === undefined) return <div className="center-msg">Yükleniyor…</div>
  if (unitId && (!unit || unit.deleted_at))
    return (
      <div className="center-msg">
        Bu birim bulunamadı. <a href="#/">Ana ekran</a>
      </div>
    )
  const u = unit ?? null
  return (
    <div className="page">
      <header className="topbar">
        {u ? (
          <a className="icon-btn" href={u.parent_id ? `#/u/${u.parent_id}` : '#/'} aria-label="Geri">
            ←
          </a>
        ) : null}
        <div className="top-title">
          <strong>{u ? u.name : 'ŞantiyePin'}</strong>
          <small>{u ? u.unit_type : 'Eksik takip ve kalite'}</small>
        </div>
      </header>
      <main>
        {u && <Breadcrumb unit={u} />}
        {u && <Stats unitId={u.id} />}
        <Children parent={u} />
        {u && <Sheets unit={u} />}
        {u && <Checks unit={u} />}
        {u && <Logs unit={u} />}
        {!u && <Footer />}
      </main>
    </div>
  )
}
