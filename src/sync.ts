import { createClient, type Session } from '@supabase/supabase-js'
import { useEffect, useState } from 'react'
import { SUPABASE_KEY, SUPABASE_URL } from './config'
import { db, type FileRow, type Sheet } from './db'

export const supabase = createClient(SUPABASE_URL, SUPABASE_KEY, {
  auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
})

/* ---------- Durum ---------- */

export interface SyncState {
  session: Session | null
  phase: 'kapali' | 'bekliyor' | 'calisiyor' | 'tamam' | 'cevrimdisi' | 'hata'
  pending: number
  message: string
  lastOk: string | null
}

let state: SyncState = { session: null, phase: 'kapali', pending: 0, message: '', lastOk: null }
const subs = new Set<(s: SyncState) => void>()
function set(p: Partial<SyncState>) {
  state = { ...state, ...p }
  subs.forEach((f) => f(state))
}
export function useSync(): SyncState {
  const [s, setS] = useState(state)
  useEffect(() => {
    subs.add(setS)
    setS(state)
    return () => void subs.delete(setS)
  }, [])
  return s
}

/* ---------- Tablo eşlemesi (yerel -> bulut) ---------- */

const REMOTE: Record<string, string> = {
  units: 'units',
  subs: 'subcontractors',
  sheets: 'sheets',
  pins: 'pins',
  checks: 'unit_checks',
  logs: 'logs',
  mlayers: 'markup_layers',
  markups: 'markups',
}
const PUSH_ORDER = ['units', 'subs', 'sheets', 'pins', 'checks', 'logs', 'mlayers', 'markups']
const PULL: { remote: string; local: string }[] = [
  { remote: 'units', local: 'units' },
  { remote: 'subcontractors', local: 'subs' },
  { remote: 'sheets', local: 'sheets' },
  { remote: 'pins', local: 'pins' },
  { remote: 'unit_checks', local: 'checks' },
  { remote: 'logs', local: 'logs' },
  { remote: 'user_settings', local: 'settings' },
  { remote: 'markup_layers', local: 'mlayers' },
  { remote: 'markups', local: 'markups' },
]

/** Bulutta henüz kurulmamış tablolar: senkron bunları atlar, kayıtlar kuyrukta bekler. */
const missingTables = new Set<string>()
const isMissingTable = (msg: string) => /Could not find the table|relation .* does not exist|PGRST205/i.test(msg)

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyRow = Record<string, any>
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const localTable = (n: string) => (db as any)[n] as import('dexie').Table<AnyRow, string>

const uidOf = () => state.session?.user.id ?? null

/** Bulut şemasında henüz olmayan sütunlar (eski şemaya karşı otomatik geri çekilme). */
const missingCols = new Set<string>() // her açılışta sıfırlanır; şema güncellenince alanlar kendiliğinden gitmeye başlar

function toRemote(table: string, row: AnyRow, uid: string): AnyRow {
  const r: AnyRow = { ...row, owner_id: uid }
  if (table === 'sheets') r.file_path = `${uid}/${row.id}.pdf`
  delete r.movedPins
  for (const c of missingCols) {
    const [t, col] = c.split('.')
    if (t === table) delete r[col]
  }
  return r
}

/** Unit satırlarını önce üst, sonra alt olacak şekilde sıralar (yabancı anahtar hatası olmasın). */
function byDepth(rows: AnyRow[], all: Map<string, AnyRow>): AnyRow[] {
  const depth = (r: AnyRow) => {
    let d = 0
    let p = r.parent_id
    while (p && d < 50) {
      d++
      p = all.get(p)?.parent_id
    }
    return d
  }
  return [...rows].sort((a, b) => depth(a) - depth(b))
}

/* ---------- Dosyalar ---------- */

function filePath(f: FileRow, uid: string) {
  return f.kind === 'pdf' ? { bucket: 'sheets', path: `${uid}/${f.id}.pdf` } : { bucket: 'photos', path: `${uid}/${f.id}.jpg` }
}

async function uploadFiles(uid: string) {
  const files = await db.files.filter((f) => !f.uploaded).toArray()
  for (const f of files) {
    const { bucket, path } = filePath(f, uid)
    const { error } = await supabase.storage.from(bucket).upload(path, f.blob, {
      upsert: true,
      contentType: f.kind === 'pdf' ? 'application/pdf' : 'image/jpeg',
    })
    if (error) throw new Error(`Dosya yüklenemedi: ${error.message}`)
    await db.files.update(f.id, { uploaded: true })
  }
}

function ownerFor(owner: string | undefined) {
  return !owner || owner === 'local' ? uidOf() : owner
}

/** Pafta PDF'i cihazda yoksa buluttan indirir ve saklar. */
export async function fetchSheetFile(sheet: Sheet): Promise<Blob | null> {
  const owner = ownerFor(sheet.owner_id)
  if (!owner) return null
  const { data, error } = await supabase.storage.from('sheets').download(`${owner}/${sheet.id}.pdf`)
  if (error || !data) return null
  await db.files.put({ id: sheet.id, kind: 'pdf', blob: data, created_at: new Date().toISOString(), uploaded: true })
  return data
}

const photoInflight = new Map<string, Promise<void>>()
/** Fotoğraf cihazda yoksa buluttan indirir. */
export function fetchPhoto(id: string, owner: string): Promise<void> {
  const o = ownerFor(owner)
  if (!o) return Promise.resolve()
  if (!photoInflight.has(id)) {
    photoInflight.set(
      id,
      (async () => {
        const { data } = await supabase.storage.from('photos').download(`${o}/${id}.jpg`)
        if (data) await db.files.put({ id, kind: 'photo', blob: data, created_at: new Date().toISOString(), uploaded: true })
      })().finally(() => photoInflight.delete(id)),
    )
  }
  return photoInflight.get(id)!
}

/* ---------- Gönder ---------- */

async function push(uid: string) {
  await uploadFiles(uid)
  const outbox = await db.outbox.toArray()
  const allUnits = new Map((await db.units.toArray()).map((u) => [u.id, u as AnyRow]))
  for (const t of [...PUSH_ORDER, 'settings']) {
    const entries = outbox.filter((o) => o.table === t)
    if (!entries.length || missingTables.has(REMOTE[t])) continue
    for (let i = 0; i < entries.length; i += 200) {
      const chunk = entries.slice(i, i + 200)
      if (t === 'settings') {
        const rows = (await db.settings.bulkGet(chunk.map((c) => c.row_id)))
          .filter((r): r is NonNullable<typeof r> => !!r)
          .map((r) => ({ owner_id: uid, key: r.key, value: r.value, deleted_at: null }))
        if (rows.length) {
          const { error } = await supabase.from('user_settings').upsert(rows, { onConflict: 'owner_id,key' })
          if (error) throw new Error(error.message)
        }
      } else {
        let rows = (await localTable(t).bulkGet(chunk.map((c) => c.row_id))).filter((r): r is AnyRow => !!r)
        if (t === 'units') rows = byDepth(rows, allUnits)
        if (rows.length) {
          for (let attempt = 0; attempt < 4; attempt++) {
            const { error } = await supabase.from(REMOTE[t]).upsert(rows.map((r) => toRemote(t, r, uid)))
            if (!error) break
            const m = error.message.match(/Could not find the '([\w]+)' column/)
            if (m && attempt < 3) {
              missingCols.add(`${t}.${m[1]}`)
              continue
            }
            if (isMissingTable(error.message) || error.code === 'PGRST205') {
              missingTables.add(REMOTE[t])
              break
            }
            throw new Error(`${REMOTE[t]}: ${error.message}`)
          }
          if (missingTables.has(REMOTE[t])) break
        }
      }
      // Gönderim sırasında yeniden değişmeyenleri kuyruktan sil
      await db.transaction('rw', db.outbox, async () => {
        for (const c of chunk) {
          const cur = await db.outbox.get([c.table, c.row_id])
          if (cur && cur.at === c.at) await db.outbox.delete([c.table, c.row_id])
        }
      })
    }
  }
}

/* ---------- Al ---------- */

async function pull(uid: string) {
  for (const { remote, local } of PULL) {
    const ck = `cursor:${uid}:${remote}`
    let cursor = ((await db.settings.get(ck))?.value as string) ?? '1970-01-01T00:00:00Z'
    for (let guard = 0; guard < 100; guard++) {
      const { data, error } = await supabase
        .from(remote)
        .select('*')
        .gt('updated_at', cursor)
        .order('updated_at', { ascending: true })
        .limit(1000)
      if (error) {
        if (isMissingTable(error.message) || error.code === 'PGRST205') {
          missingTables.add(remote)
          break
        }
        throw new Error(`${remote}: ${error.message}`)
      }
      if (!data?.length) break
      const pendingKeys = new Set((await db.outbox.filter((o) => o.table === local).toArray()).map((o) => o.row_id))
      if (local === 'settings') {
        for (const r of data as AnyRow[]) {
          if (String(r.key).startsWith('cursor:') || pendingKeys.has(r.key)) continue
          await db.settings.put({ key: r.key, value: r.value })
        }
      } else {
        const rows = (data as AnyRow[]).filter((r) => !pendingKeys.has(r.id))
        if (rows.length) await localTable(local).bulkPut(rows)
      }
      cursor = (data[data.length - 1] as AnyRow).updated_at
      await db.settings.put({ key: ck, value: cursor })
      if (data.length < 1000) break
    }
  }
}

/* ---------- Ana döngü ---------- */

let running = false
let again = false

export async function syncNow() {
  const uid = uidOf()
  if (!uid) {
    set({ phase: 'kapali', pending: await db.outbox.count() })
    return
  }
  if (!navigator.onLine) {
    set({ phase: 'cevrimdisi', pending: await db.outbox.count() })
    return
  }
  if (running) {
    again = true
    return
  }
  running = true
  set({ phase: 'calisiyor', message: '' })
  try {
    do {
      again = false
      await push(uid)
      await pull(uid)
    } while (again)
    set({ phase: 'tamam', pending: await db.outbox.count(), lastOk: new Date().toISOString(), message: '' })
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e)
    const offline = !navigator.onLine || /fetch|network|Failed/i.test(msg)
    set({ phase: offline ? 'cevrimdisi' : 'hata', message: offline ? '' : msg, pending: await db.outbox.count() })
  } finally {
    running = false
  }
}

let timer = 0
function soon(ms = 1500) {
  window.clearTimeout(timer)
  timer = window.setTimeout(() => void syncNow(), ms)
}

let started = false
export function startSync() {
  if (started) return
  started = true
  window.addEventListener('santiye:dirty', () => {
    void db.outbox.count().then((n) => set({ pending: n, phase: state.session ? (navigator.onLine ? 'bekliyor' : 'cevrimdisi') : 'kapali' }))
    soon()
  })
  window.addEventListener('online', () => soon(300))
  window.addEventListener('offline', () => set({ phase: 'cevrimdisi' }))
  document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && soon(300))
  window.setInterval(() => void syncNow(), 60_000)

  supabase.auth.onAuthStateChange((_ev, session) => {
    set({ session })
    if (session && /access_token|error_description/.test(location.hash)) history.replaceState(null, '', location.pathname + '#/')
    soon(200)
  })
  void supabase.auth.getSession().then(({ data }) => {
    set({ session: data.session })
    void syncNow()
  })
}

/** Çıkış: bekleyen kayıt yoksa bu cihazdaki verileri temizler (bulutta kalır). */
export async function signOut(): Promise<string | null> {
  const n = await db.outbox.count()
  if (n > 0) return `${n} kayıt henüz buluta gönderilmedi. İnternete bağlanıp senkronun bitmesini bekle.`
  await supabase.auth.signOut()
  await Promise.all([db.units, db.sheets, db.pins, db.checks, db.logs, db.subs, db.files, db.settings].map((t) => t.clear()))
  set({ session: null, phase: 'kapali', pending: 0 })
  return null
}
