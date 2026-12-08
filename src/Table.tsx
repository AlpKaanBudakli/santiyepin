import { tellUser } from './Ask'
import { useMemo, useState } from 'react'
import { isOverdue, type CheckStatus } from './db'
import { loadPref, savePref, useAll, type AllData } from './data'
import { SyncBadge } from './Account'
import { shareOrDownload } from './Report'
import { trCompare } from './util'

/* ---------- Toplama motoru: her katman kendi + bütün alt katmanları ---------- */

interface TestCell {
  done: number
  prog: number
  total: number
}
interface LogCell {
  sum: number
  cnt: number
  text: string | null
  date: string
  numeric: boolean
  pct: boolean
}
export interface Agg {
  pSum: number
  pCnt: number
  tDone: number
  tProg: number
  tTotal: number
  red: number
  yellow: number
  green: number
  late: number
  tests: Map<string, TestCell>
  logs: Map<string, LogCell>
}

const empty = (): Agg => ({ pSum: 0, pCnt: 0, tDone: 0, tProg: 0, tTotal: 0, red: 0, yellow: 0, green: 0, late: 0, tests: new Map(), logs: new Map() })

export const logKey = (folder: string, title: string) => `${folder} › ${title}`

export function makeAggregator(data: AllData) {
  const own = new Map<string, Agg>()
  const get = (id: string) => {
    let a = own.get(id)
    if (!a) own.set(id, (a = empty()))
    return a
  }
  for (const p of data.pins) {
    const u = data.pinUnit(p)
    if (!u) continue
    const a = get(u)
    if (p.status === 'kirmizi') a.red++
    else if (p.status === 'sari') a.yellow++
    else a.green++
    if (isOverdue(p)) a.late++
  }
  for (const c of [...data.checks].sort((a, b) => a.sort_order - b.sort_order)) {
    const a = get(c.unit_id)
    a.tTotal++
    if (c.status === 'onaylandi') a.tDone++
    if (c.status === 'devam') a.tProg++
    const t = a.tests.get(c.title) ?? { done: 0, prog: 0, total: 0 }
    t.total++
    if (c.status === 'onaylandi') t.done++
    if (c.status === 'devam') t.prog++
    a.tests.set(c.title, t)
  }
  // Aynı başlıklı kayıttan katmanda en güncel olanı geçerli
  const latest = new Map<string, (typeof data.logs)[number]>()
  for (const l of data.logs) {
    if (!l.unit_id) continue
    const k = l.unit_id + '|' + logKey(l.folder, l.title)
    const prev = latest.get(k)
    if (!prev || l.logged_on > prev.logged_on || (l.logged_on === prev.logged_on && l.updated_at > prev.updated_at)) latest.set(k, l)
  }
  for (const l of latest.values()) {
    const a = get(l.unit_id!)
    const numeric = l.answer_type === 'yuzde' || l.answer_type === 'sayi'
    if (l.answer_type === 'yuzde' && l.value_numeric != null) {
      a.pSum += l.value_numeric
      a.pCnt++
    }
    a.logs.set(logKey(l.folder, l.title), {
      sum: numeric ? (l.value_numeric ?? 0) : 0,
      cnt: numeric && l.value_numeric != null ? 1 : 0,
      text: numeric ? null : l.value_text,
      date: l.logged_on,
      numeric,
      pct: l.answer_type === 'yuzde',
    })
  }
  const memo = new Map<string, Agg>()
  const agg = (id: string, depth = 0): Agg => {
    const m = memo.get(id)
    if (m) return m
    const o = own.get(id)
    const r = empty()
    const add = (x: Agg) => {
      r.pSum += x.pSum
      r.pCnt += x.pCnt
      r.tDone += x.tDone
      r.tProg += x.tProg
      r.tTotal += x.tTotal
      r.red += x.red
      r.yellow += x.yellow
      r.green += x.green
      r.late += x.late
      for (const [k, v] of x.tests) {
        const t = r.tests.get(k) ?? { done: 0, prog: 0, total: 0 }
        t.done += v.done
        t.prog += v.prog
        t.total += v.total
        r.tests.set(k, t)
      }
      for (const [k, v] of x.logs) {
        const t = r.logs.get(k)
        if (!t) r.logs.set(k, { ...v })
        else {
          t.sum += v.sum
          t.cnt += v.cnt
          if (v.date > t.date) {
            t.date = v.date
            if (!v.numeric) t.text = v.text
          }
        }
      }
    }
    if (o) add(o)
    if (depth < 60) for (const k of data.kids(id)) add(agg(k.id, depth + 1))
    memo.set(id, r)
    return r
  }
  return agg
}

export const progressOf = (a: Agg) => (a.pCnt ? Math.round(a.pSum / a.pCnt) : null)

/* ---------- Tablo ---------- */

type Group = 'genel' | 'test' | 'kayit'
type Level = 'alt' | 'tum'
interface Col {
  key: string
  label: string
  num: (a: Agg) => number | null
  show: (a: Agg) => { text: string; cls?: string }
}

function testShow(t: TestCell | undefined): { text: string; cls?: string } {
  if (!t) return { text: '' }
  if (t.total === 1) {
    const st: CheckStatus = t.done ? 'onaylandi' : t.prog ? 'devam' : 'beklemede'
    return st === 'onaylandi' ? { text: '✓ Onaylı', cls: 'c-ok' } : st === 'devam' ? { text: 'Devam', cls: 'c-prog' } : { text: 'Bekliyor', cls: 'c-wait' }
  }
  return { text: `${t.done}/${t.total}`, cls: t.done === t.total ? 'c-ok' : t.done || t.prog ? 'c-prog' : 'c-wait' }
}

function buildCols(group: Group, root: Agg): Col[] {
  if (group === 'genel')
    return [
      { key: 'p', label: 'İlerleme', num: (a) => progressOf(a), show: (a) => ({ text: progressOf(a) == null ? '' : `%${progressOf(a)}`, cls: 'c-num' }) },
      {
        key: 't',
        label: 'Test onayı',
        num: (a) => (a.tTotal ? a.tDone / a.tTotal : null),
        show: (a) => (a.tTotal ? { text: `${a.tDone}/${a.tTotal}`, cls: a.tDone === a.tTotal ? 'c-ok' : a.tDone ? 'c-prog' : 'c-wait' } : { text: '' }),
      },
      { key: 'r', label: 'Açık', num: (a) => a.red, show: (a) => ({ text: a.red ? String(a.red) : '', cls: 'c-red' }) },
      { key: 'y', label: 'Devam', num: (a) => a.yellow, show: (a) => ({ text: a.yellow ? String(a.yellow) : '', cls: 'c-num' }) },
      { key: 'g', label: 'Bitti', num: (a) => a.green, show: (a) => ({ text: a.green ? String(a.green) : '', cls: 'c-num' }) },
      { key: 'l', label: 'Gecikmiş', num: (a) => a.late, show: (a) => ({ text: a.late ? String(a.late) : '', cls: 'c-red' }) },
    ]
  if (group === 'test')
    return [...root.tests.keys()].map((title) => ({
      key: 't:' + title,
      label: title,
      num: (a) => {
        const t = a.tests.get(title)
        return t ? t.done / t.total : null
      },
      show: (a) => testShow(a.tests.get(title)),
    }))
  return [...root.logs.keys()]
    .sort((a, b) => trCompare(a, b))
    .map((k) => ({
      key: 'l:' + k,
      label: k,
      num: (a) => {
        const v = a.logs.get(k)
        return v && v.numeric && v.cnt ? v.sum / v.cnt : null
      },
      show: (a) => {
        const v = a.logs.get(k)
        if (!v) return { text: '' }
        if (!v.numeric) return { text: v.text ?? '' }
        if (!v.cnt) return { text: '' }
        const n = Math.round((v.sum / v.cnt) * 10) / 10
        return { text: v.pct ? `%${Math.round(n)}` : String(n), cls: 'c-num' }
      },
    }))
}

export function TablePanel({ data, rootId, initialGroup }: { data: AllData; rootId: string; initialGroup?: Group }) {
  const [group, setGroupState] = useState<Group>(() => initialGroup ?? loadPref<Group>('tblGroup', 'genel'))
  const [level, setLevelState] = useState<Level>(() => loadPref<Level>('tblLevel', 'tum'))
  const [q, setQ] = useState('')
  const [sort, setSort] = useState<{ key: string; dir: 1 | -1 } | null>(null)
  const [busy, setBusy] = useState(false)
  const setGroup = (g: Group) => (setGroupState(g), savePref('tblGroup', g), setSort(null))
  const setLevel = (l: Level) => (setLevelState(l), savePref('tblLevel', l))

  const agg = useMemo(() => makeAggregator(data), [data])
  const root = data.byId.get(rootId)!
  const rootAgg = agg(rootId)
  const cols = buildCols(group, rootAgg)

  // Ağaç sırasıyla satırlar
  const rows: { id: string; depth: number }[] = []
  const walk = (id: string, d: number) => {
    for (const k of data.kids(id)) {
      rows.push({ id: k.id, depth: d })
      if (level === 'tum' && d < 60) walk(k.id, d + 1)
    }
  }
  walk(rootId, 0)
  const ql = q.trim().toLocaleLowerCase('tr')
  let shown = ql ? rows.filter((r) => data.byId.get(r.id)!.name.toLocaleLowerCase('tr').includes(ql)) : rows
  const sortCol = sort && cols.find((c) => c.key === sort.key)
  if (sort && (sortCol || sort.key === 'name')) {
    shown = [...shown].sort((a, b) => {
      if (sort.key === 'name') return trCompare(data.byId.get(a.id)!.name, data.byId.get(b.id)!.name) * sort.dir
      const va = sortCol!.num(agg(a.id))
      const vb = sortCol!.num(agg(b.id))
      if (va == null && vb == null) return 0
      if (va == null) return 1
      if (vb == null) return -1
      return (va - vb) * sort.dir
    })
  }
  const flat = !!sort || !!ql
  const clickSort = (key: string) => setSort((s) => (s?.key === key ? (s.dir === -1 ? { key, dir: 1 } : null) : { key, dir: -1 }))

  const exportXlsx = async () => {
    setBusy(true)
    try {
      const XLSX = await import('xlsx')
      const sheets: [string, Group][] = [
        ['Genel', 'genel'],
        ['Testler', 'test'],
        ['Kayıtlar', 'kayit'],
      ]
      const wb = XLSX.utils.book_new()
      const all: { id: string; depth: number }[] = []
      const walkAll = (id: string, d: number) => {
        for (const k of data.kids(id)) {
          all.push({ id: k.id, depth: d })
          walkAll(k.id, d + 1)
        }
      }
      walkAll(rootId, 0)
      for (const [name, g] of sheets) {
        const cs = buildCols(g, rootAgg)
        const pctKeys = new Set([...rootAgg.logs.entries()].filter(([, v]) => v.pct).map(([k]) => 'l:' + k))
        const header = ['Bölüm', 'Yol', 'Düzey', ...cs.map((c) => (c.key === 'p' || pctKeys.has(c.key) ? c.label + ' (%)' : c.label))]
        const line = (id: string, depth: number) => {
          const a = agg(id)
          return [
            data.byId.get(id)!.name,
            data.path(id),
            depth,
            ...cs.map((c) => {
              const n = c.num(a)
              if (g === 'genel' && (c.key === 'r' || c.key === 'y' || c.key === 'g' || c.key === 'l')) return n ?? 0
              if (g === 'genel' && c.key === 'p') return n
              if (g === 'kayit' && n != null) return Math.round(n * 10) / 10
              return c.show(a).text || null
            }),
          ]
        }
        const aoa = [header, ['TOPLAM: ' + root.name, data.path(rootId), 0, ...line(rootId, 0).slice(3)], ...all.map((r) => line(r.id, r.depth + 1))]
        const ws = XLSX.utils.aoa_to_sheet(aoa)
        ws['!cols'] = header.map((h, i) => ({ wch: i === 0 ? 28 : i === 1 ? 36 : Math.max(10, Math.min(30, h.length + 2)) }))
        ws['!autofilter'] = { ref: XLSX.utils.encode_range({ s: { r: 0, c: 0 }, e: { r: aoa.length - 1, c: header.length - 1 } }) }
        XLSX.utils.book_append_sheet(wb, ws, name)
      }
      const out = XLSX.write(wb, { bookType: 'xlsx', type: 'array' }) as ArrayBuffer
      const safe = root.name.replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '')
      const file = new File([out], `santiyepin-tablo-${safe}-${new Date().toISOString().slice(0, 10)}.xlsx`, {
        type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      })
      await shareOrDownload(file)
    } catch (e) {
      void tellUser('Excel oluşturulamadı', (e as Error)?.message ?? 'Bilinmeyen hata')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="tbl-panel" data-testid="table-panel">
      <div className="filters flush">
        {(
          [
            ['genel', 'Genel'],
            ['test', `Testler (${rootAgg.tests.size})`],
            ['kayit', `Kayıtlar (${rootAgg.logs.size})`],
          ] as [Group, string][]
        ).map(([k, l]) => (
          <button key={k} className={`chip${group === k ? ' on' : ''}`} onClick={() => setGroup(k)} data-testid={`grp-${k}`}>
            {l}
          </button>
        ))}
        <span className="chip-sep" />
        <button className={`chip${level === 'alt' ? ' on' : ''}`} onClick={() => setLevel('alt')}>
          Bir alt düzey
        </button>
        <button className={`chip${level === 'tum' ? ' on' : ''}`} onClick={() => setLevel('tum')}>
          Tüm bölümler
        </button>
      </div>
      <div className="tbl-tools">
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Satır ara…" aria-label="Satırlarda ara" />
        <button className="btn small primary" disabled={busy} onClick={() => void exportXlsx()} data-testid="xlsx">
          {busy ? 'Hazırlanıyor…' : 'Excel’e aktar'}
        </button>
      </div>
      {cols.length === 0 ? (
        <p className="muted card">
          {group === 'test'
            ? 'Bu bölümde ve altında henüz test maddesi yok. Bir bölümün Testler sekmesinden şablon uygulayabilirsin.'
            : 'Bu bölümde ve altında henüz kayıt yok. Kayıtlar sekmesinden ekleyebilirsin.'}
        </p>
      ) : (
        <div className="tbl-wrap">
          <table className="tbl">
            <thead>
              <tr>
                <th className="sticky" onClick={() => clickSort('name')} aria-sort={sort?.key === 'name' ? (sort.dir === 1 ? 'ascending' : 'descending') : 'none'}>
                  Bölüm {sort?.key === 'name' ? (sort.dir === 1 ? '▲' : '▼') : ''}
                </th>
                {cols.map((c) => (
                  <th key={c.key} onClick={() => clickSort(c.key)} title={c.label} aria-sort={sort?.key === c.key ? (sort.dir === 1 ? 'ascending' : 'descending') : 'none'}>
                    {c.label} {sort?.key === c.key ? (sort.dir === 1 ? '▲' : '▼') : ''}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              <tr className="tot">
                <td className="sticky">Toplam · {root.name}</td>
                {cols.map((c) => {
                  const v = c.show(rootAgg)
                  return (
                    <td key={c.key} className={v.cls}>
                      {v.text}
                    </td>
                  )
                })}
              </tr>
              {shown.map((r) => {
                const u = data.byId.get(r.id)!
                const a = agg(r.id)
                return (
                  <tr key={r.id} onClick={() => (location.hash = `#/u/${r.id}`)} className="clickable">
                    <td className="sticky" style={{ paddingLeft: flat ? 10 : 10 + r.depth * 14 }}>
                      <a href={`#/u/${r.id}`} onClick={(e) => e.stopPropagation()}>
                        {u.name}
                      </a>
                      {flat && <small className="muted tbl-path">{data.path(r.id)}</small>}
                    </td>
                    {cols.map((c) => {
                      const v = c.show(a)
                      return (
                        <td key={c.key} className={v.cls}>
                          {v.text}
                        </td>
                      )
                    })}
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
      {shown.length === 0 && rows.length > 0 && <p className="muted">Aramayla eşleşen satır yok.</p>}
      {rows.length === 0 && <p className="muted">Bu bölümün alt bölümü yok; toplam satırı yalnızca bu bölümü gösterir.</p>}
      <p className="muted small-text">
        Her satır o bölümün kendisi ve altındaki bütün bölümlerin toplamıdır. İlerleme, yüzde kayıtlarının ortalamasıdır. Başlığa dokunarak sırala, satıra dokunarak o bölüme gir.
      </p>
    </div>
  )
}

/** Proje düzeyinde tablo ekranı. */
export function TableScreen({ rootId }: { rootId: string }) {
  const data = useAll()
  if (!data) return <div className="center-msg">Yükleniyor…</div>
  const root = data.byId.get(rootId)
  if (!root)
    return (
      <div className="center-msg">
        Bulunamadı. <a href="#/">Ana ekran</a>
      </div>
    )
  return (
    <div className="page wide">
      <header className="topbar">
        <a className="icon-btn" href="#/" aria-label="Geri">
          ←
        </a>
        <div className="top-title">
          <small className="ellipsis">{root.name}</small>
          <strong>Genel tablo</strong>
        </div>
        <SyncBadge />
      </header>
      <main>
        <TablePanel data={data} rootId={rootId} />
      </main>
    </div>
  )
}
