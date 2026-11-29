import { useEffect, useRef, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { loadPref, pushRecent, savePref, useAll } from './data'
import { Tree } from './Tree'
import { PinRows } from './PinList'
import {
  DEFAULT_FOLDERS,
  addCheck,
  addDefaultChecks,
  addLog,
  addSheet,
  alive,
  db,
  deleteSheet,
  patch,
  setCheckStatus,
  softDelete,
  unitStats,
  type AnswerType,
  type Check,
  type CheckStatus,
  type Unit,
} from './db'
import { inspectPdf } from './pdf'
import { fmtSize, trCompare } from './util'
import { SyncBadge } from './Account'

const CHECK_LABEL: Record<CheckStatus, string> = { beklemede: 'Beklemede', devam: 'Devam Ediyor', onaylandi: 'Onaylandı' }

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
      {list.length === 0 && (
        <div className="empty-tests">
          <p className="muted">Bu katmanda test listesi yok.</p>
          <button className="btn dashed" onClick={() => void addDefaultChecks(unit.id)} data-testid="apply-template">
            Şablon uygula: Kat teslim testleri (5 madde)
          </button>
        </div>
      )}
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

type Tab = 'plan' | 'eksik' | 'test' | 'kayit' | 'alt'

export function UnitScreen({ unitId }: { unitId: string }) {
  const unit = useLiveQuery(async () => (await db.units.get(unitId)) ?? null, [unitId])
  const data = useAll()
  const stats = useLiveQuery(() => unitStats(unitId), [unitId])
  const [tab, setTabState] = useState<Tab>(() => loadPref<Tab>('tab', 'plan'))
  const setTab = (t: Tab) => {
    setTabState(t)
    savePref('tab', t)
  }
  useEffect(() => pushRecent(unitId), [unitId])

  if (unit === undefined || !data) return <div className="center-msg">Yükleniyor…</div>
  if (!unit || unit.deleted_at)
    return (
      <div className="center-msg">
        Bu katman bulunamadı. <a href="#/">Ana ekran</a>
      </div>
    )
  const t = data.tally(unit.id)
  const kids = data.kids(unit.id)
  const ids = data.descendants(unit.id)
  const pins = data.pins.filter((p) => {
    const u = data.pinUnit(p)
    return u && ids.has(u)
  })
  const back = unit.parent_id && data.byId.get(unit.parent_id)?.parent_id ? `#/u/${unit.parent_id}` : '#/'
  const TABS: [Tab, string][] = [
    ['plan', 'Plan'],
    ['eksik', `Eksikler${t.red + t.yellow ? ` (${t.red + t.yellow})` : ''}`],
    ['test', 'Testler'],
    ['kayit', 'Kayıtlar'],
    ['alt', `Alt katmanlar${kids.length ? ` (${kids.length})` : ''}`],
  ]
  return (
    <div className="page">
      <header className="topbar">
        <a className="icon-btn" href={back} aria-label="Geri">
          ←
        </a>
        <div className="top-title">
          <small className="ellipsis">{data.path(unit.id) || 'Proje'}</small>
          <strong>{unit.name}</strong>
        </div>
        <SyncBadge />
      </header>
      <main>
        <div className="stats" data-testid="stats">
          <div className="stat">
            <b>{stats?.progress == null ? '—' : `%${stats.progress}`}</b>
            <small>İlerleme</small>
          </div>
          <div className="stat">
            <b>{stats && stats.checksTotal ? `${stats.checksDone}/${stats.checksTotal}` : '—'}</b>
            <small>Test onayı</small>
          </div>
          <div className="stat">
            <b>
              <span className="dot st-kirmizi" /> {t.red} <span className="dot st-sari" /> {t.yellow} <span className="dot st-yesil" /> {t.green}
            </b>
            <small>Eksikler</small>
          </div>
        </div>
        <nav className="tabs" role="tablist">
          {TABS.map(([k, l]) => (
            <button key={k} role="tab" aria-selected={tab === k} className={`tab${tab === k ? ' on' : ''}`} onClick={() => setTab(k)} data-testid={`tab-${k}`}>
              {l}
            </button>
          ))}
        </nav>
        {tab === 'plan' && <Sheets unit={unit} />}
        {tab === 'eksik' && (
          <section className="card">
            <PinRows pins={pins} data={data} empty="Bu katmanda ve altında eksik yok." />
          </section>
        )}
        {tab === 'test' && <Checks unit={unit} />}
        {tab === 'kayit' && <Logs unit={unit} />}
        {tab === 'alt' && <Tree data={data} rootId={unit.id} rootLabel={`${unit.name} içine katman ekle`} />}
      </main>
    </div>
  )
}

