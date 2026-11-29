import { useLiveQuery } from 'dexie-react-hooks'
import { alive, db, isOverdue, type Check, type LogRow, type Pin, type Sheet, type Sub, type Unit } from './db'
import { trCompare } from './util'

export interface Tally {
  red: number
  yellow: number
  green: number
}

export interface AllData {
  units: Unit[]
  byId: Map<string, Unit>
  sheetsById: Map<string, Sheet>
  pins: Pin[]
  kids: (id: string | null) => Unit[]
  tally: (id: string) => Tally
  waiting: (id: string) => number
  path: (id: string) => string
  rootOf: (id: string) => string
  descendants: (id: string) => Set<string>
  pinUnit: (p: Pin) => string | undefined
  subs: Map<string, Sub>
  /** Bu katman ve altındaki termini geçmiş, bitmemiş eksik sayısı */
  overdue: (id: string) => number
  checks: Check[]
  logs: LogRow[]
}

function build(units: Unit[], sheets: Sheet[], pins: Pin[], checks: Check[], subs: Sub[], logs: LogRow[]): AllData {
  const byId = new Map(units.map((u) => [u.id, u]))
  const kidsMap = new Map<string, Unit[]>()
  for (const u of units) {
    const k = u.parent_id ?? ''
    if (u.parent_id && !byId.has(u.parent_id)) continue
    if (!kidsMap.has(k)) kidsMap.set(k, [])
    kidsMap.get(k)!.push(u)
  }
  for (const list of kidsMap.values()) list.sort((a, b) => a.sort_order - b.sort_order || trCompare(a.name, b.name))
  const kids = (id: string | null) => kidsMap.get(id ?? '') ?? []

  const sheetsById = new Map(sheets.map((s) => [s.id, s]))
  const pinUnit = (p: Pin) => {
    const s = sheetsById.get(p.sheet_id)
    return s && s.is_current ? s.unit_id : undefined
  }
  const own = new Map<string, Tally>()
  const livePins: Pin[] = []
  for (const p of pins) {
    const uid = pinUnit(p)
    if (!uid) continue
    livePins.push(p)
    const t = own.get(uid) ?? { red: 0, yellow: 0, green: 0 }
    if (p.status === 'kirmizi') t.red++
    else if (p.status === 'sari') t.yellow++
    else t.green++
    own.set(uid, t)
  }
  const ownWait = new Map<string, number>()
  for (const c of checks) if (c.status !== 'onaylandi') ownWait.set(c.unit_id, (ownWait.get(c.unit_id) ?? 0) + 1)

  const tallyMemo = new Map<string, Tally>()
  const tally = (id: string, depth = 0): Tally => {
    const m = tallyMemo.get(id)
    if (m) return m
    const t = { ...(own.get(id) ?? { red: 0, yellow: 0, green: 0 }) }
    if (depth < 60)
      for (const k of kids(id)) {
        const c = tally(k.id, depth + 1)
        t.red += c.red
        t.yellow += c.yellow
        t.green += c.green
      }
    tallyMemo.set(id, t)
    return t
  }
  const waitMemo = new Map<string, number>()
  const waiting = (id: string, depth = 0): number => {
    if (waitMemo.has(id)) return waitMemo.get(id)!
    let n = ownWait.get(id) ?? 0
    if (depth < 60) for (const k of kids(id)) n += waiting(k.id, depth + 1)
    waitMemo.set(id, n)
    return n
  }
  const chain = (id: string) => {
    const out: Unit[] = []
    let u = byId.get(id)
    let g = 0
    while (u && g++ < 60) {
      out.unshift(u)
      u = u.parent_id ? byId.get(u.parent_id) : undefined
    }
    return out
  }
  const path = (id: string) =>
    chain(id)
      .slice(0, -1)
      .map((u) => u.name)
      .join(' › ')
  const rootOf = (id: string) => chain(id)[0]?.id ?? id
  const descendants = (id: string) => {
    const out = new Set<string>()
    const walk = (x: string, d: number) => {
      out.add(x)
      if (d < 60) for (const k of kids(x)) walk(k.id, d + 1)
    }
    walk(id, 0)
    return out
  }
  const overdue = (id: string) => {
    const ids = descendants(id)
    return livePins.filter((p) => isOverdue(p) && ids.has(pinUnit(p) ?? '')).length
  }
  return {
    units,
    byId,
    sheetsById,
    pins: livePins,
    kids,
    tally: (id) => tally(id),
    waiting: (id) => waiting(id),
    path,
    rootOf,
    descendants,
    pinUnit,
    subs: new Map(subs.map((x) => [x.id, x])),
    overdue,
    checks: checks.filter((c) => byId.has(c.unit_id)),
    logs: logs.filter((l) => !l.unit_id || byId.has(l.unit_id)),
  }
}

/** Bütün yapı, pafta, pim ve test bilgisini tek seferde okur; toplamlar alt katmanlardan yukarı toplanır. */
export function useAll(): AllData | undefined {
  return useLiveQuery(async () => {
    const [units, sheets, pins, checks, subs, logs] = await Promise.all([
      db.units.filter(alive).toArray(),
      db.sheets.filter(alive).toArray(),
      db.pins.filter(alive).toArray(),
      db.checks.filter(alive).toArray(),
      db.subs.filter(alive).toArray(),
      db.logs.filter(alive).toArray(),
    ])
    return build(units, sheets, pins, checks, subs, logs)
  }, [])
}

/* ---------- Cihaza özel küçük tercihler (açık katmanlar, son açılanlar…) ---------- */

export function loadPref<T>(key: string, fallback: T): T {
  try {
    const v = localStorage.getItem('sp:' + key)
    return v === null ? fallback : (JSON.parse(v) as T)
  } catch {
    return fallback
  }
}
export function savePref(key: string, value: unknown) {
  try {
    localStorage.setItem('sp:' + key, JSON.stringify(value))
  } catch {
    /* yok say */
  }
}

export function pushRecent(id: string) {
  const r = loadPref<string[]>('recent', []).filter((x) => x !== id)
  savePref('recent', [id, ...r].slice(0, 8))
}
