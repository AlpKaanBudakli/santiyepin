import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'

/** Bu sekmede yalnızca görüntüleme izni var mı (test/kayıt satırlarındaki alanlar kilitlenir) */
const RoCtx = createContext(false)
import { useDismiss } from './useDismiss'
import { TablePanel, makeAggregator, progressOf } from './Table'
import { useLiveQuery } from 'dexie-react-hooks'
import { loadPref, pushRecent, savePref, useAll } from './data'
import { Tree } from './Tree'
import { PinPanel } from './PinList'
import { canEditOwner, canSeeOwner, useSync } from './sync'
import { ShareBanner, ownerLabel } from './Home'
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
  type AnswerType,
  type Check,
  type LogRow,
  getCheckTemplate,
  saveCheckTemplate,
  type CheckStatus,
  type Sheet,
  type Unit,
} from './db'
import { inspectPdf } from './pdf'
import { fmtDate } from './PinSheet'
import { BottomSheet } from './Files'
import { AlignScreen, carried, previousRevision, sizeChanged } from './Align'
import { fmtSize, trCompare } from './util'
import { SyncBadge } from './Account'
import { askText, askConfirm, undoToast } from './Ask'
import { Typeahead } from './Suggest'

const CHECK_LABEL: Record<CheckStatus, string> = { beklemede: 'Beklemede', devam: 'Devam Ediyor', onaylandi: 'Onaylandı' }

function Sheets({ unit }: { unit: Unit }) {
  const sheets = useLiveQuery(() => db.sheets.where('unit_id').equals(unit.id).filter(alive).toArray(), [unit.id])
  const counts = useLiveQuery(async () => {
    const out: Record<string, { red: number; yellow: number; green: number }> = {}
    const ids = new Set((sheets ?? []).map((x) => x.id))
    const all = await db.pins.filter((p) => !p.deleted_at && ids.has(p.sheet_id)).toArray()
    for (const p of all) {
      const c = (out[p.sheet_id] ??= { red: 0, yellow: 0, green: 0 })
      if (p.status === 'kirmizi') c.red++
      else if (p.status === 'sari') c.yellow++
      else c.green++
    }
    return out
  }, [sheets])
  const ref = useRef<HTMLInputElement>(null)
  const revOf = useRef<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const [align, setAlign] = useState<Sheet | null>(null)
  const [checkable, setCheckable] = useState<Sheet | null>(null)
  const [showOld, setShowOld] = useState(false)
  const [menu, setMenu] = useState<string | null>(null)
  const menuRef = useRef<HTMLDivElement>(null)
  const closeMenu = useCallback(() => setMenu(null), [])
  useDismiss(menuRef, menu !== null, closeMenu)

  const pick = (code: string | null) => {
    revOf.current = code
    ref.current?.click()
  }

  const [naming, setNaming] = useState<{ f: File; r: InspectOk } | null>(null)

  const reset = () => {
    revOf.current = null
    if (ref.current) ref.current.value = ''
  }

  const upload = async (f: File | undefined) => {
    if (!f) return
    setBusy(true)
    setMsg(null)
    try {
      const r = await inspectPdf(f)
      if (!r.ok) {
        setMsg({ ok: false, text: r.error })
        reset()
        return
      }
      // Menüden "Yeni revizyon yükle" dendiyse ad zaten belli; yoksa adı sor
      if (revOf.current) await commit(f, r, revOf.current)
      else setNaming({ f, r })
    } catch {
      setMsg({ ok: false, text: 'PDF okunamadı.' })
      reset()
    } finally {
      setBusy(false)
    }
  }

  const commit = async (f: File, r: InspectOk, code: string) => {
    setBusy(true)
    try {
      const s = await addSheet(unit.id, code, f, r)
      const moved = (s as typeof s & { movedPins?: number }).movedPins ?? 0
      setCheckable(null)
      if (s.revision > 1) {
        const c = await carried(s)
        const prev = await previousRevision(s)
        if (c.pins.length + c.marks.length > 0) {
          setCheckable(s)
          // Kağıt boyutu değiştiyse oransal taşıma kayar: kontrol ekranını hemen aç
          if (prev && sizeChanged(prev, s)) setAlign(s)
        }
      }
      setMsg({
        ok: true,
        text:
          `“${code}” yüklendi` +
          (s.revision > 1 ? ` (revizyon ${s.revision}; eskisi arşivde${moved ? `, ${moved} eksik yeni revizyona taşındı` : ''})` : '') +
          '.' +
          (r.renderMs > 4000 ? ' Bu pafta çok ağır, yavaş açılabilir; CAD’den sadeleştirilmiş çıktı almayı düşün.' : ''),
      })
    } catch {
      setMsg({ ok: false, text: 'Yükleme başarısız. Cihazda yer kalmamış olabilir.' })
    } finally {
      setBusy(false)
      reset()
    }
  }

  const all = [...(sheets ?? [])].sort((a, b) => trCompare(a.code, b.code) || b.revision - a.revision)
  const current = all.filter((x) => x.is_current)
  const old = all.filter((x) => !x.is_current)
  return (
    <section className="card">
      <div className="card-head">
        <h3>Paftalar</h3>
        <button className="btn small primary edit-only" disabled={busy} onClick={() => pick(null)} data-testid="upload-pdf">
          {busy ? 'Kontrol ediliyor…' : '＋ PDF yükle'}
        </button>
        <input ref={ref} type="file" accept="application/pdf,.pdf" hidden onChange={(e) => void upload(e.target.files?.[0])} data-testid="pdf-input" />
      </div>
      {msg && (
        <div className={msg.ok ? 'ok-text' : 'err-text'}>
          {msg.text}
          {checkable && (
            <>
              {' '}
              <button className="link-btn" onClick={() => setAlign(checkable)} data-testid="align-open">
                Yerlerini kontrol et
              </button>
            </>
          )}
        </div>
      )}
      {align && <AlignScreen sheet={align} onClose={() => setAlign(null)} />}
      {naming && (
        <NameSheet
          fileName={naming.f.name}
          codes={[...new Set((sheets ?? []).filter((x) => x.is_current).map((x) => x.code))]}
          onCancel={() => {
            setNaming(null)
            reset()
          }}
          onSave={(code) => {
            const n = naming
            setNaming(null)
            void commit(n.f, n.r, code)
          }}
        />
      )}
      {all.length === 0 && (
        <p className="muted">
          AutoCAD’den aldığın tek sayfalık PDF’i yükle. Pafta üzerine dokunarak eksikleri işaretlersin.
        </p>
      )}
      <ul className="rows">
        {current.map((s) => {
          const c = counts?.[s.id]
          return (
            <li key={s.id} className="row">
              <a className="grow row-link" href={`#/s/${s.id}`}>
                <b>{s.code}</b> <small className="tag">rev {s.revision}</small>
                <br />
                <small className="muted">
                  {c ? `${c.red} açık · ${c.yellow} devam · ${c.green} bitti` : 'eksik yok'} · {fmtSize(s.file_size_bytes)}
                </small>
              </a>
              <button className="icon-btn edit-only" aria-label="Pafta menüsü" data-menu-toggle onClick={() => setMenu(menu === s.id ? null : s.id)}>
                ⋯
              </button>
              {menu === s.id && (
                <div className="row-menu" ref={menuRef}>
                  <button onClick={() => (setMenu(null), pick(s.code))}>Yeni revizyon yükle</button>
                  {s.revision > 1 && <button onClick={() => (setMenu(null), setAlign(s))}>Önceki revizyona göre hizala</button>}
                  <button
                    onClick={async () => {
                      setMenu(null)
                      const n = (await askText({ title: 'Pafta adı', initial: s.code }))?.trim()
                      if (!n || n === s.code) return
                      for (const x of all.filter((y) => y.code === s.code)) await patch<Sheet>('sheets', x.id, { code: n })
                    }}
                  >
                    Adını değiştir
                  </button>
                  <button
                    className="danger-text"
                    onClick={async () => {
                      setMenu(null)
                      if (await askConfirm({ title: `“${s.code}” silinsin mi?`, message: `Rev ${s.revision} ve üzerindeki eksikler silinir. Çöp kutusundan geri alınabilir.`, ok: 'Sil', danger: true }))
                        undoToast(`“${s.code}” silindi`, await deleteSheet(s.id))
                    }}
                  >
                    Sil
                  </button>
                </div>
              )}
            </li>
          )
        })}
      </ul>
      {old.length > 0 && (
        <>
          <button className="link-btn" onClick={() => setShowOld((v) => !v)}>
            {showOld ? 'Eski revizyonları gizle' : `Eski revizyonlar (${old.length})`}
          </button>
          {showOld && (
            <ul className="rows">
              {old.map((s) => (
                <li key={s.id} className="row">
                  <a className="grow row-link" href={`#/s/${s.id}`}>
                    {s.code} <small className="tag old">rev {s.revision}</small>
                  </a>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </section>
  )
}

type InspectOk = Extract<Awaited<ReturnType<typeof inspectPdf>>, { ok: true }>

/** Yeni pafta adı: dosya adıyla dolu gelir; aynı ad varsa revizyon olacağını söyler. */
function NameSheet({ fileName, codes, onCancel, onSave }: { fileName: string; codes: string[]; onCancel: () => void; onSave: (code: string) => void }) {
  const base = fileName.replace(/\.pdf$/i, '').trim() || 'Pafta'
  const [name, setName] = useState(base)
  const code = name.trim() || base
  const same = codes.find((c) => c === code)
  const near = same ? undefined : codes.find((c) => c.toLocaleLowerCase('tr').replace(/\s+/g, ' ') === code.toLocaleLowerCase('tr').replace(/\s+/g, ' '))
  return (
    <BottomSheet title="Pafta adı" onClose={onCancel} testid="name-sheet">
      <form
        className="name-form"
        onSubmit={(e) => {
          e.preventDefault()
          onSave(code)
        }}
      >
        <input autoFocus value={name} placeholder={base} onChange={(e) => setName(e.target.value)} onFocus={(e) => e.currentTarget.select()} data-testid="sheet-name" />
        {same ? (
          <p className="info-text" data-testid="rev-note">
            Bu adla bir pafta zaten var. <b>Revizyon olarak yüklenecek</b>; eskisi arşive gider, eksikler yenisine taşınır.
          </p>
        ) : near ? (
          <p className="warn-text">
            “{near}” ile neredeyse aynı. Aynı paftanın revizyonuysa adı birebir aynı yaz; yoksa yeni pafta olarak eklenir.
          </p>
        ) : (
          <p className="muted small-text">Yeni pafta olarak eklenecek. Adını sonra da değiştirebilirsin.</p>
        )}
        <div className="row-btns">
          <button type="button" className="btn" onClick={onCancel}>
            Vazgeç
          </button>
          <button className="btn primary" data-testid="sheet-name-save">
            {same ? 'Revizyon olarak kaydet' : 'Kaydet'}
          </button>
        </div>
      </form>
    </BottomSheet>
  )
}

function Checks({ unit }: { unit: Unit }) {
  const checks = useLiveQuery(() => db.checks.where('unit_id').equals(unit.id).filter(alive).toArray(), [unit.id])
  const [open, setOpen] = useState<string | null>(null)
  const template = useLiveQuery(getCheckTemplate, [])
  const [saved, setSaved] = useState(false)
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
          className="btn small edit-only"
          onClick={async () => {
            const t = (await askText({ title: 'Yeni test maddesi', placeholder: 'ör. Su yalıtımı göllenme testi', kind: 'check', ok: 'Ekle' }))?.trim()
            if (t) await addCheck(unit.id, t)
          }}
        >
          ＋ Madde
        </button>
      </div>
      {list.length === 0 && (
        <div className="empty-tests">
          <p className="muted">Bu bölümde test listesi yok.</p>
          <button className="btn dashed edit-only" onClick={() => void addDefaultChecks(unit.id)} data-testid="apply-template">
            Şablon uygula ({template?.length ?? 5} madde)
          </button>
          {template && <small className="muted">{template.join(' · ')}</small>}
        </div>
      )}
      <ul className="rows">
        {list.map((c) => (
          <CheckRow key={c.id} c={c} open={open === c.id} toggle={() => setOpen(open === c.id ? null : c.id)} />
        ))}
      </ul>
      {list.length > 0 && (
        <button
          className="link-btn edit-only"
          onClick={async () => {
            if (!confirm('Bu listedeki madde adları, bundan sonra “Şablon uygula” dediğinde gelecek şablon olsun mu?')) return
            await saveCheckTemplate(list.map((c) => c.title))
            setSaved(true)
          }}
          data-testid="save-template"
        >
          {saved ? 'Şablon kaydedildi ✓' : 'Bu listeyi şablon olarak kaydet'}
        </button>
      )}
    </section>
  )
}

function CheckRow({ c, open, toggle }: { c: Check; open: boolean; toggle: () => void }) {
  const ro = useContext(RoCtx)
  return (
    <li className="check">
      <div className="row clickable" onClick={toggle}>
        <span className={`dot st-chk-${c.status}`} />
        <span className="grow">{c.title}</span>
        <small className="muted" aria-hidden="true">{open ? '▴' : '▾'}</small>
        <small className="muted">{CHECK_LABEL[c.status]}</small>
      </div>
      {open && (
        <fieldset className="check-body" disabled={ro}>
          <label className="field">
            Madde adı
            <input
              defaultValue={c.title}
              onBlur={(e) => {
                const v = e.target.value.trim()
                if (v && v !== c.title) void patch<Check>('checks', c.id, { title: v })
              }}
              onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
              data-testid="check-title"
            />
          </label>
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
            className="btn danger small edit-only"
            onClick={async () => undoToast(`“${c.title}” silindi`, await softDelete('checks', c.id))}
          >
            Maddeyi sil
          </button>
        </fieldset>
      )}
    </li>
  )
}

function Logs({ unit }: { unit: Unit }) {
  const ro = useContext(RoCtx)
  const logs = useLiveQuery(() => db.logs.where('unit_id').equals(unit.id).filter(alive).toArray(), [unit.id])
  const [folder, setFolder] = useState<string>('Hepsi')
  const [editId, setEditId] = useState<string | null>(null)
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
        <button className="btn small primary edit-only" onClick={() => setAdding((v) => !v)} data-testid="add-log">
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
          {fSel === '__new' && <Typeahead kind="logFolder" value={fNew} onPick={setFNew} exclude={folders} />}
          <input placeholder="Başlık (örn. Alçıpan)" value={title} onChange={(e) => setTitle(e.target.value)} data-testid="log-title" />
          <Typeahead kind="log" value={title} onPick={setTitle} />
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
        {shown.slice(0, 100).map((l) =>
          editId === l.id ? (
            <li key={l.id}>
              <LogEdit log={l} folders={folders} onDone={() => setEditId(null)} />
            </li>
          ) : (
            <li key={l.id} className={`row${ro ? '' : ' clickable'}`} onClick={() => !ro && setEditId(l.id)} data-testid="log-row">
              <span className="grow">
                <small className="tag">{l.folder}</small> {l.title}
                <br />
                <small className="muted">{fmtDate(l.logged_on)}</small>
              </span>
              <b>{show(l)}</b>
            </li>
          ),
        )}
      </ul>
      {shown.length > 100 && <p className="muted">İlk 100 kayıt gösteriliyor.</p>}
    </section>
  )
}

type Tab = 'plan' | 'eksik' | 'test' | 'kayit' | 'alt' | 'tablo'

export function UnitScreen({ unitId, initialTab }: { unitId: string; initialTab?: string | null }) {
  const unit = useLiveQuery(async () => (await db.units.get(unitId)) ?? null, [unitId])
  const data = useAll()
  const sync = useSync()
  const [tblGroup, setTblGroup] = useState<'genel' | 'test' | 'kayit' | undefined>(undefined)
  const agg = useMemo(() => (data ? makeAggregator(data) : null), [data])
  const [tab, setTabState] = useState<Tab>(() => {
    const t = (initialTab as Tab | null) ?? loadPref<Tab>('tab', 'plan')
    return t === 'alt' ? 'plan' : t
  })
  useEffect(() => {
    if (initialTab) setTabState(initialTab as Tab)
  }, [initialTab, unitId])
  const [kidsEdit, setKidsEdit] = useState(false)
  const setTab = (t: Tab) => {
    setTabState(t)
    savePref('tab', t)
  }
  useEffect(() => pushRecent(unitId), [unitId])

  if (unit === undefined || !data) return <div className="center-msg">Yükleniyor…</div>
  if (!unit || unit.deleted_at)
    return (
      <div className="center-msg">
        Bu bölüm bulunamadı. <a href="#/">Ana ekran</a>
      </div>
    )
  const t = data.tally(unit.id)
  const kids = data.kids(unit.id)
  const proj0 = data.rootOf(unit.id)
  // her bölüm kendi iznine bakar: yapı (alt bölümler), plan, test, kayıt
  const ed = (m: 'plan' | 'test' | 'kayit' | null) => canEditOwner(unit.owner_id, sync, m, proj0)
  const ro = !ed(null) && !ed('plan') && !ed('test') && !ed('kayit')
  const roCls = (m: 'plan' | 'test' | 'kayit' | null) => (ed(m) ? '' : 'ro')
  const sharedBy = ownerLabel(unit.owner_id, sync)
  const back = unit.parent_id && data.byId.get(unit.parent_id)?.parent_id ? `#/u/${unit.parent_id}` : '#/'
  const proj = data.rootOf(unit.id)
  const see = (m: 'plan' | 'test' | 'kayit') => canSeeOwner(unit.owner_id, sync, m, proj)
  const ALL_TABS: [Tab, string, boolean][] = [
    ['plan', 'Plan', see('plan')],
    ['eksik', `Eksikler${t.red + t.yellow ? ` (${t.red + t.yellow})` : ''}`, see('plan')],
    ['test', 'Testler', see('test')],
    ['kayit', 'Kayıtlar', see('kayit')],
    ['tablo', 'Tablo', true],
  ]
  const TABS: [Tab, string][] = ALL_TABS.filter((x) => x[2]).map(([k, l]) => [k, l])
  const shownTab: Tab = TABS.some(([k]) => k === tab) ? tab : (TABS[0]?.[0] ?? 'tablo')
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
        {sharedBy && <ShareBanner ro={ro} by={sharedBy} />}
        {(() => {
          const A = agg!(unit.id)
          const pr = progressOf(A)
          const toTable = (g: 'genel' | 'test' | 'kayit') => {
            setTblGroup(g)
            setTab('tablo')
          }
          return (
            <div className="stats-line" data-testid="stats" title={kids.length ? 'Bu bölüm ve altındakilerin toplamı' : undefined}>
              <button onClick={() => toTable('kayit')} aria-label="İlerleme tablosunu aç">
                <b>{pr == null ? '—' : `%${pr}`}</b> <small>ilerleme</small>
              </button>
              <button onClick={() => toTable('test')} aria-label="Test tablosunu aç">
                <small>test</small> <b>{A.tTotal ? `${A.tDone}/${A.tTotal}` : '—'}</b>
              </button>
              <button onClick={() => setTab('eksik')} aria-label="Eksikleri aç" className="sl-pins">
                <span className="gc sm st-kirmizi">{t.red}</span>
                <span className="gc sm st-sari">{t.yellow}</span>
                <span className="gc sm st-yesil">{t.green}</span>
              </button>
            </div>
          )
        })()}
        <div className={`kids-bar ${roCls(null)}`} data-testid="kids-bar">
          {kids.map((k) => {
            const kt = data.tally(k.id)
            return (
              <a key={k.id} className="kid-chip" href={`#/u/${k.id}`}>
                {k.name}
                {kt.red > 0 && <span className="cnt red">{kt.red}</span>}
                {kt.yellow > 0 && <span className="cnt yellow">{kt.yellow}</span>}
              </a>
            )
          })}
          <button className={`kid-chip add edit-only${kidsEdit ? ' on' : ''}`} onClick={() => setKidsEdit((v) => !v)} data-testid="kids-edit">
            {kidsEdit ? 'Kapat' : kids.length ? '＋ / düzenle' : '＋ Alt bölüm ekle'}
          </button>
        </div>
        {kidsEdit && (
          <div className={roCls(null)}>
            <Tree data={data} rootId={unit.id} rootLabel={`${unit.name} içine bölüm ekle`} />
          </div>
        )}
        <nav className="tabs" role="tablist">
          {TABS.map(([k, l]) => (
            <button key={k} role="tab" aria-selected={shownTab === k} className={`tab${shownTab === k ? ' on' : ''}`} onClick={() => (setTblGroup(undefined), setTab(k))} data-testid={`tab-${k}`}>
              {l}
            </button>
          ))}
        </nav>
        {shownTab === 'plan' && (
          <div className={roCls('plan')}>
            <Sheets unit={unit} />
          </div>
        )}
        {shownTab === 'eksik' && <PinPanel data={data} rootId={unit.id} title={data.byId.get(data.rootOf(unit.id))?.name ?? ''} />}
        {shownTab === 'test' && (
          <div className={roCls('test')}>
            <RoCtx.Provider value={!ed('test')}>
              <Checks unit={unit} />
            </RoCtx.Provider>
          </div>
        )}
        {shownTab === 'kayit' && (
          <div className={roCls('kayit')}>
            <RoCtx.Provider value={!ed('kayit')}>
              <Logs unit={unit} />
            </RoCtx.Provider>
          </div>
        )}
        {shownTab === 'tablo' && <TablePanel key={tblGroup ?? 'x'} data={data} rootId={unit.id} initialGroup={tblGroup} />}
      </main>
    </div>
  )
}


function LogEdit({ log, folders, onDone }: { log: LogRow; folders: string[]; onDone: () => void }) {
  const [title, setTitle] = useState(log.title)
  const [folder, setFolder] = useState(log.folder)
  const [date, setDate] = useState(log.logged_on)
  const [val, setVal] = useState(log.answer_type === 'yuzde' || log.answer_type === 'sayi' ? String(log.value_numeric ?? '') : (log.value_text ?? ''))
  const save = async () => {
    if (!title.trim()) return
    const p: Partial<LogRow> = { title: title.trim(), folder: folder.trim() || 'Karışık', logged_on: date || log.logged_on }
    if (log.answer_type === 'yuzde' || log.answer_type === 'sayi') {
      let n = parseFloat(val.replace(',', '.'))
      if (Number.isNaN(n)) return
      if (log.answer_type === 'yuzde') n = Math.min(100, Math.max(0, n))
      p.value_numeric = n
    } else p.value_text = val
    await patch<LogRow>('logs', log.id, p)
    onDone()
  }
  return (
    <div className="add-form edit-box">
      <input value={title} onChange={(e) => setTitle(e.target.value)} aria-label="Başlık" data-testid="log-edit-title" />
      {title.trim() !== log.title.trim() && <Typeahead kind="log" value={title} onPick={setTitle} />}
      <div className="inline-add no-margin">
        <select value={folder} onChange={(e) => setFolder(e.target.value)} aria-label="Klasör">
          {[...new Set([...folders, folder])].map((f) => (
            <option key={f}>{f}</option>
          ))}
        </select>
        <input type="date" value={date} onChange={(e) => setDate(e.target.value)} aria-label="Tarih" />
      </div>
      {log.answer_type === 'evet_hayir' ? (
        <select value={val} onChange={(e) => setVal(e.target.value)} aria-label="Değer">
          <option>Evet</option>
          <option>Hayır</option>
        </select>
      ) : (
        <input
          value={val}
          onChange={(e) => setVal(e.target.value)}
          inputMode={log.answer_type === 'metin' ? 'text' : 'decimal'}
          placeholder={log.answer_type === 'yuzde' ? '0–100' : 'Değer'}
          aria-label="Değer"
          data-testid="log-edit-value"
        />
      )}
      <div className="inline-add no-margin">
        <button className="btn primary grow" onClick={() => void save()} data-testid="log-edit-save">
          Kaydet
        </button>
        <button
          className="btn danger"
          onClick={async () => {
            undoToast(`“${log.title}” kaydı silindi`, await softDelete('logs', log.id))
            onDone()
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
