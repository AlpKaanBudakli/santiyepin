import { createClient, navigatorLock, type Session } from '@supabase/supabase-js'
import { idbDel, idbGet, idbSet, newer } from './authStore'
import { useEffect, useState } from 'react'
import { SUPABASE_KEY, SUPABASE_URL } from './config'
import { b2Download, b2Remove, b2Upload, b2Usage, type Kind } from './b2'
import { db, expiredTrash, purgeDeleted, type Doc, type FileRow, type Sheet } from './db'
import { scopeAllows, scopeEdits, type ModuleKey, type Scope } from './scopes'

/* ---------- "Beni hatırla": oturum kalıcı mı, yalnızca bu açılışlık mı ---------- */

const remember = () => {
  try {
    return localStorage.getItem('sp:remember') !== '0'
  } catch {
    return true
  }
}
export function setRemember(v: boolean) {
  try {
    localStorage.setItem('sp:remember', v ? '1' : '0')
  } catch {
    /* yok say */
  }
}
const inPage = typeof window !== 'undefined'
const fromWebStorage = (k: string) => {
  try {
    return localStorage.getItem(k) ?? sessionStorage.getItem(k)
  } catch {
    return null // servis çalışanında localStorage yok
  }
}
const authStorage = {
  getItem: async (k: string) => newer(fromWebStorage(k), remember() ? await idbGet(k) : null),
  setItem: async (k: string, v: string) => {
    const keep = remember()
    try {
      if (keep) {
        localStorage.setItem(k, v)
        sessionStorage.removeItem(k)
      } else {
        sessionStorage.setItem(k, v)
        localStorage.removeItem(k)
      }
    } catch {
      /* yok say */
    }
    // "Beni hatırla" kapalıysa oturum cihazda kalıcı tutulmaz; arka plan eşitlemesi de olmaz
    if (keep) await idbSet(k, v)
    else await idbDel(k)
  },
  removeItem: async (k: string) => {
    try {
      localStorage.removeItem(k)
      sessionStorage.removeItem(k)
    } catch {
      /* yok say */
    }
    await idbDel(k)
  },
}

export const supabase = createClient(SUPABASE_URL, SUPABASE_KEY, {
  auth: {
    persistSession: true,
    autoRefreshToken: inPage,
    detectSessionInUrl: inPage,
    storage: authStorage,
    // Sayfa ile servis çalışanı oturumu aynı anda yenilemesin (yenileme anahtarı tek kullanımlık)
    ...(typeof navigator !== 'undefined' && navigator.locks ? { lock: navigatorLock } : {}),
  },
})

/* ---------- Durum ---------- */

export type Role = 'izleyici' | 'duzenleyici'

export interface SyncState {
  /** Oturum bilgisi okundu mu (açılışta giriş ekranı göz kırpmasın) */
  ready: boolean
  session: Session | null
  phase: 'kapali' | 'bekliyor' | 'calisiyor' | 'tamam' | 'cevrimdisi' | 'hata'
  pending: number
  message: string
  lastOk: string | null
  /** Bana erişim verenler: sahip id -> yetkim */
  access: Record<string, Role>
  /** Bana erişim verenler: sahip id -> sınırlar (projeler, bölümler, süre) */
  scopes: Record<string, Scope>
  /** Sahip id -> kullanıcı adı */
  owners: Record<string, string>
  /** Bana gelen, onay bekleyen istek sayısı */
  incoming: number
  /** Benim kullanıcı adım */
  me: string | null
  /** Şifre sıfırlama bağlantısıyla gelindi */
  recovery: boolean
  /** Hesapsız (misafir) kullanım: veriler yalnızca bu cihazda */
  guest: boolean
}

const readLS = <T>(k: string, f: T): T => {
  try {
    const v = localStorage.getItem(k)
    return v ? (JSON.parse(v) as T) : f
  } catch {
    return f
  }
}
const writeLS = (k: string, v: unknown) => {
  try {
    localStorage.setItem(k, JSON.stringify(v))
  } catch {
    /* yok say */
  }
}

let state: SyncState = {
  ready: false,
  session: null,
  phase: 'kapali',
  pending: 0,
  message: '',
  lastOk: null,
  access: readLS('sp:access', {}),
  scopes: readLS('sp:scopes', {}),
  owners: readLS('sp:owners', {}),
  incoming: 0,
  me: readLS('sp:me', null),
  recovery: false,
  guest: readLS('sp:guest', false),
}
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
export const getSyncState = () => state
export const clearRecovery = () => set({ recovery: false })

/** Kullanıcı adını değiştir. Paylaşımlar kimliğe (id) bağlı, ad değişince hiçbir erişim bozulmaz. */
export async function changeUsername(raw: string): Promise<string | null> {
  const u = raw.trim().replace(/^@/, '').toLocaleLowerCase('tr')
  if (!/^[a-z0-9_.]{3,30}$/.test(u)) return 'Kullanıcı adı 3–30 karakter olmalı; sadece harf (Türkçe karakter olmadan), rakam, _ ve . kullan.'
  const uid = state.session?.user.id
  if (!uid) return 'Önce giriş yap.'
  if (u === state.me) return null
  const { data: free } = await supabase.rpc('username_available', { p_username: u })
  if (free === false) return 'Bu kullanıcı adı alınmış.'
  const { error } = await supabase.from('profiles').update({ username: u }).eq('id', uid)
  if (error) return /duplicate|unique/i.test(error.message) ? 'Bu kullanıcı adı alınmış.' : /fetch|network/i.test(error.message) ? 'İnternet gerekiyor.' : error.message
  writeLS('sp:me', u)
  set({ me: u })
  return null
}
/** Şifre sıfırlama kodu doğrulanınca yeni şifre ekranı açılsın */
export const markRecovery = () => set({ recovery: true })

/** Hesapsız dene: giriş ekranını atla, her şey cihazda tutulur. */
export function setGuest(v: boolean) {
  writeLS('sp:guest', v)
  set({ guest: v })
}

/** Bu sahibin verisini düzenleyebilir miyim? ('local' = henüz gönderilmemiş, benim)
 *  module/project verilirse, izin sınırları (hangi bölüm, hangi proje) da kontrol edilir. */
export function canEditOwner(owner: string | null | undefined, s: SyncState = state, module?: ModuleKey | null, project?: string | null) {
  if (!owner || owner === 'local') return true
  const uid = s.session?.user.id
  if (!uid || owner === uid) return true
  const sc = s.scopes[owner]
  if (!sc) return s.access[owner] === 'duzenleyici'
  return scopeEdits(sc, module, project)
}
export function useCanEdit(owner: string | null | undefined, module?: ModuleKey | null, project?: string | null) {
  const s = useSync()
  return canEditOwner(owner, s, module, project)
}
/** Bu sahibin bu bölümü (ve projesi) benimle paylaşılmış mı? Kendi verim için her zaman evet. */
export function canSeeOwner(owner: string | null | undefined, s: SyncState, module?: ModuleKey | null, project?: string | null) {
  if (!owner || owner === 'local') return true
  const uid = s.session?.user.id
  if (!uid || owner === uid) return true
  const sc = s.scopes[owner]
  return sc ? scopeAllows(sc, module, project) : owner in s.access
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
  dfolders: 'doc_folders',
  docs: 'docs',
  tasks: 'tasks',
}
const PUSH_ORDER = ['units', 'subs', 'sheets', 'pins', 'checks', 'logs', 'mlayers', 'markups', 'dfolders', 'docs', 'tasks']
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
  { remote: 'doc_folders', local: 'dfolders' },
  { remote: 'docs', local: 'docs' },
  { remote: 'tasks', local: 'tasks' },
]
const DATA_TABLES = ['units', 'subs', 'sheets', 'pins', 'checks', 'logs', 'mlayers', 'markups', 'dfolders', 'docs', 'tasks']

/** Bulutta henüz kurulmamış tablolar: senkron bunları atlar, kayıtlar kuyrukta bekler. */
const missingTables = new Set<string>()
const isMissingTable = (msg: string, code?: string) => code === 'PGRST205' || /Could not find the table|relation .* does not exist/i.test(msg)
const isRls = (msg: string, code?: string) => code === '42501' || /row-level security/i.test(msg)

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyRow = Record<string, any>
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const localTable = (n: string) => (db as any)[n] as import('dexie').Table<AnyRow, string>

const uidOf = () => state.session?.user.id ?? null

/** Bulut şemasında henüz olmayan sütunlar (eski şemaya karşı otomatik geri çekilme). */
const missingCols = new Set<string>()

/** Satırın bulut sahibini bul: yeni (local) satır, bağlı olduğu katmanın/paftanın sahibine aittir. */
async function ownerOf(table: string, row: AnyRow, uid: string, depth = 0): Promise<string> {
  if (row.owner_id && row.owner_id !== 'local') return row.owner_id
  if (depth > 60) return uid
  let parent: [string, string] | null = null
  if (table === 'units' && row.parent_id) parent = ['units', row.parent_id]
  else if ((table === 'sheets' || table === 'checks' || table === 'logs') && row.unit_id) parent = ['units', row.unit_id]
  else if ((table === 'pins' || table === 'mlayers' || table === 'markups') && row.sheet_id) parent = ['sheets', row.sheet_id]
  else if ((table === 'dfolders' || table === 'docs' || table === 'tasks') && row.project_id) parent = ['units', row.project_id]
  if (!parent) return uid
  const pr = await localTable(parent[0]).get(parent[1])
  return pr ? ownerOf(parent[0], pr, uid, depth + 1) : uid
}

function toRemote(table: string, row: AnyRow, owner: string): AnyRow {
  const r: AnyRow = { ...row, owner_id: owner }
  if (table === 'sheets') r.file_path = `${owner}/${row.id}.pdf`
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

async function fileOwner(f: FileRow, uid: string): Promise<string | null> {
  if (f.kind === 'doc') {
    const d = await db.docs.get(f.id)
    return d && !d.deleted_at ? ownerOf('docs', d as AnyRow, uid) : null
  }
  if (f.kind === 'pdf') {
    const s = await db.sheets.get(f.id)
    return s ? ownerOf('sheets', s as AnyRow, uid) : null
  }
  const pin = await db.pins.filter((p) => p.photo_ids.includes(f.id) || (p.close_photo_ids ?? []).includes(f.id)).first()
  return pin ? ownerOf('pins', pin as AnyRow, uid) : null
}

let noDocsBucket = false

async function uploadFiles(uid: string) {
  const files = await db.files.filter((f) => !f.uploaded).toArray()
  for (const f of files) {
    const owner = await fileOwner(f, uid)
    if (!owner) {
      // Sahipsiz (silinmiş pim/paftaya ait) dosya: yükleme
      await db.files.update(f.id, { uploaded: true })
      continue
    }
    const path = f.kind === 'pdf' ? `${owner}/${f.id}.pdf` : f.kind === 'doc' ? `${owner}/${f.id}` : `${owner}/${f.id}.jpg`
    const bucket = f.kind === 'pdf' ? 'sheets' : f.kind === 'doc' ? 'docs' : 'photos'
    const type = f.kind === 'pdf' ? 'application/pdf' : f.kind === 'doc' ? f.blob.type || 'application/octet-stream' : 'image/jpeg'
    // Önce B2 (ücretsiz 10 GB); kullanılamıyorsa ya da doluysa Supabase deposu
    const b2 = await b2Upload(bucket as Kind, path, f.blob, type)
    if (b2 === 'ok' || b2 === 'denied') {
      await db.files.update(f.id, { uploaded: true })
      continue
    }
    if (bucket === 'docs' && noDocsBucket) continue
    const { error } = await supabase.storage.from(bucket).upload(path, f.blob, { upsert: true, contentType: type })
    if (error) {
      if (bucket === 'docs' && /bucket not found/i.test(error.message)) {
        // Bulutta dosya kovası henüz kurulmadı: dosya cihazda bekler
        noDocsBucket = true
        continue
      }
      if (/row-level security|unauthorized|403/i.test(error.message)) {
        // Yetkim yok (izleyici): dosyayı bırak, döngüye girme
        await db.files.update(f.id, { uploaded: true })
        continue
      }
      throw new Error(`Dosya yüklenemedi: ${error.message}`)
    }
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
  const data = (await b2Download('sheets', `${owner}/${sheet.id}.pdf`)) ?? (await supabase.storage.from('sheets').download(`${owner}/${sheet.id}.pdf`)).data
  if (!data) return null
  await db.files.put({ id: sheet.id, kind: 'pdf', blob: data, created_at: new Date().toISOString(), uploaded: true })
  return data
}

/** Belge cihazda yoksa buluttan indirir ve çevrimdışı kullanım için saklar. */
export async function fetchDocFile(doc: Doc): Promise<Blob | null> {
  const owner = ownerFor(doc.owner_id)
  if (!owner) return null
  const data = (await b2Download('docs', `${owner}/${doc.id}`)) ?? (await supabase.storage.from('docs').download(`${owner}/${doc.id}`)).data
  if (!data) return null
  const blob = doc.mime && data.type !== doc.mime ? new Blob([data], { type: doc.mime }) : data
  await db.files.put({ id: doc.id, kind: 'doc', blob, created_at: new Date().toISOString(), uploaded: true })
  return blob
}

/** Bulutta bu hesabın kullandığı alan (kova -> bayt). Kurulu değilse null. */
export async function cloudUsage(): Promise<Record<string, number> | null> {
  if (!uidOf()) return null
  const [sb, b2] = await Promise.all([supabase.rpc('my_storage_usage'), b2Usage()])
  const { data, error } = sb
  if ((error || !Array.isArray(data)) && !b2) return null
  const out: Record<string, number> = {}
  for (const r of (Array.isArray(data) ? data : []) as { bucket: string; bytes: number }[]) out[r.bucket] = Number(r.bytes) || 0
  for (const [k, v] of Object.entries(b2?.mine ?? {})) out[k] = (out[k] ?? 0) + (Number(v) || 0)
  return out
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
        const data = (await b2Download('photos', `${o}/${id}.jpg`)) ?? (await supabase.storage.from('photos').download(`${o}/${id}.jpg`)).data
        if (data) await db.files.put({ id, kind: 'photo', blob: data, created_at: new Date().toISOString(), uploaded: true })
      })().finally(() => photoInflight.delete(id)),
    )
  }
  return photoInflight.get(id)!
}

/* ---------- Gönder ---------- */

let rejected = 0

async function dropOutbox(chunk: { table: string; row_id: string; at: string }[]) {
  await db.transaction('rw', db.outbox, async () => {
    for (const c of chunk) {
      const cur = await db.outbox.get([c.table, c.row_id])
      if (cur && cur.at === c.at) await db.outbox.delete([c.table, c.row_id])
    }
  })
}

/** Yetkim olmayan değişiklik: buluttaki hali geri getir (yoksa yerelden kaldır). */
async function revert(t: string, ids: string[]) {
  const { data } = await supabase.from(REMOTE[t]).select('*').in('id', ids)
  const got = new Set((data ?? []).map((r: AnyRow) => r.id))
  if (data?.length) await localTable(t).bulkPut(data as AnyRow[])
  const gone = ids.filter((id) => !got.has(id))
  if (gone.length) await localTable(t).bulkDelete(gone)
}

const SKIP_FIELDS = new Set(['id', 'owner_id', 'created_at', 'updated_at'])

/** İşleri en fazla n tanesi aynı anda olacak şekilde çalıştırır */
async function inPool(jobs: (() => Promise<void>)[], n: number) {
  let i = 0
  await Promise.all(
    Array.from({ length: Math.min(n, jobs.length) }, async () => {
      while (i < jobs.length) await jobs[i++]()
    }),
  )
}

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
        await dropOutbox(chunk)
        continue
      }
      // Kısmi değişiklikler: yalnızca değişen alanlar güncellenir (başkasının aynı kayıttaki değişikliği ezilmez)
      let full = chunk
      const partial = chunk.filter((c) => c.fields?.length)
      if (partial.length) {
        const prow = await localTable(t).bulkGet(partial.map((c) => c.row_id))
        const fallback = new Set<string>()
        const bad: string[] = []
        await inPool(
          partial.map((c, i) => async () => {
            const r = prow[i]
            if (!r) return
            if (!r.owner_id || r.owner_id === 'local') return void fallback.add(r.id)
            const body: AnyRow = {}
            for (const f of c.fields!) if (!SKIP_FIELDS.has(f) && !missingCols.has(`${t}.${f}`) && f in r) body[f] = r[f]
            if (!Object.keys(body).length) return
            const { data, error } = await supabase.from(REMOTE[t]).update(body).eq('id', r.id).select('id')
            if (error && isRls(error.message, error.code)) bad.push(r.id)
            else if (error || !data?.length) fallback.add(r.id) // bulutta yok ya da alan sorunu: satırın tamamı gönderilir
          }),
          6,
        )
        if (bad.length) {
          rejected += bad.length
          await revert(t, bad)
        }
        await dropOutbox(partial.filter((c) => !fallback.has(c.row_id)))
        full = chunk.filter((c) => !c.fields?.length || fallback.has(c.row_id))
        if (!full.length) continue
      }
      let rows = (await localTable(t).bulkGet(full.map((c) => c.row_id))).filter((r): r is AnyRow => !!r)
      if (t === 'units') rows = byDepth(rows, allUnits)
      const owners = new Map<string, string>()
      for (const r of rows) owners.set(r.id, await ownerOf(t, r, uid))
      // defaultToNull: false — satırlarda olmayan sütunlar NULL değil, tablodaki varsayılan değerle yazılır
      const send = async (list: AnyRow[]) =>
        supabase.from(REMOTE[t]).upsert(
          list.map((r) => toRemote(t, r, owners.get(r.id)!)),
          { defaultToNull: false },
        )
      let skipTable = false
      if (rows.length) {
        for (let attempt = 0; attempt < 4; attempt++) {
          const { error } = await send(rows)
          if (!error) break
          const m = error.message.match(/Could not find the '([\w]+)' column/)
          if (m && attempt < 3) {
            missingCols.add(`${t}.${m[1]}`)
            continue
          }
          if (isMissingTable(error.message, error.code)) {
            missingTables.add(REMOTE[t])
            skipTable = true
            break
          }
          if (isRls(error.message, error.code)) {
            // Tek tek dene: yetkim olmayanları geri al, olanları gönder
            const bad: string[] = []
            for (const r of rows) {
              const { error: e1 } = await send([r])
              if (e1 && isRls(e1.message, e1.code)) bad.push(r.id)
              else if (e1) throw new Error(`${REMOTE[t]}: ${e1.message}`)
            }
            if (bad.length) {
              rejected += bad.length
              await revert(t, bad)
            }
            break
          }
          throw new Error(`${REMOTE[t]}: ${error.message}`)
        }
      }
      if (skipTable) break
      // Henüz gönderilmemiş (local) satırlara bulut sahibini yaz
      for (const r of rows) if (r.owner_id === 'local') await localTable(t).update(r.id, { owner_id: owners.get(r.id) })
      await dropOutbox(full)
    }
  }
}

/* ---------- Erişimler ---------- */

let purgedThisSession = false

async function refreshAccess(uid: string) {
  let res = await supabase.from('access_grants').select('owner_id, requester_id, status, role, projects, modules, edit_modules, expires_at')
  if (res.error && /edit_modules/.test(res.error.message)) res = await supabase.from('access_grants').select('owner_id, requester_id, status, role, projects, modules, expires_at')
  if (res.error && /projects|modules|expires_at/.test(res.error.message)) res = await supabase.from('access_grants').select('owner_id, requester_id, status, role')
  if (res.error && /role/.test(res.error.message)) res = await supabase.from('access_grants').select('owner_id, requester_id, status')
  if (res.error) return
  const access: Record<string, Role> = {}
  const scopes: Record<string, Scope> = {}
  let incoming = 0
  const now = Date.now()
  for (const g of (res.data ?? []) as AnyRow[]) {
    if (g.requester_id === uid && g.status === 'onaylandi' && !(g.expires_at && new Date(g.expires_at).getTime() <= now)) {
      access[g.owner_id] = (g.role as Role) ?? 'izleyici'
      scopes[g.owner_id] = { role: access[g.owner_id], projects: g.projects ?? null, modules: g.modules ?? null, edit_modules: g.edit_modules ?? null, expires_at: g.expires_at ?? null }
    }
    if (g.owner_id === uid && g.status === 'bekliyor') incoming++
  }
  const prev = state.access
  const prevScopes = state.scopes
  const added = Object.keys(access).filter((k) => !(k in prev))
  const removed = Object.keys(prev).filter((k) => !(k in access))
  // Sınırları değişen sahipler: cihazdaki kopyaları silinir, izin verilenler baştan çekilir
  const changed = Object.keys(scopes).filter((k) => k in prevScopes && JSON.stringify(prevScopes[k]) !== JSON.stringify(scopes[k]))
  writeLS('sp:access', access)
  writeLS('sp:scopes', scopes)
  set({ access, scopes, incoming })
  if (changed.length) {
    for (const t of DATA_TABLES) {
      const stale = await localTable(t)
        .filter((r: AnyRow) => changed.includes(r.owner_id))
        .primaryKeys()
      if (stale.length) {
        await localTable(t).bulkDelete(stale as string[])
        await db.outbox.bulkDelete(stale.map((id) => [t, id as string] as [string, string]))
      }
    }
    await dropOrphanFiles()
    added.push(...changed)
  }

  // Sahiplerin kullanıcı adları
  const ids = Object.keys(access)
  if (ids.length) {
    const { data } = await supabase.from('profiles').select('id, username').in('id', ids)
    const owners: Record<string, string> = {}
    for (const p of (data ?? []) as AnyRow[]) owners[p.id] = p.username
    writeLS('sp:owners', owners)
    set({ owners })
  }
  if (!state.me) {
    const { data } = await supabase.from('profiles').select('username').eq('id', uid).maybeSingle()
    if (data?.username) {
      writeLS('sp:me', data.username)
      set({ me: data.username })
    }
  }

  // Yeni erişim: o sahibin eski kayıtları da gelsin diye baştan çek
  if (added.length) {
    const keys = (await db.settings.toArray()).map((s) => s.key).filter((k) => k.startsWith(`cursor:${uid}:`))
    await db.settings.bulkDelete(keys)
  }
  // Erişimi kalkan sahiplerin verisini cihazdan sil
  if (removed.length || !purgedThisSession) {
    purgedThisSession = true
    const allowed = new Set([uid, 'local', ...Object.keys(access)])
    let purged = false
    for (const t of DATA_TABLES) {
      const stale = await localTable(t)
        .filter((r: AnyRow) => !allowed.has(r.owner_id))
        .primaryKeys()
      if (stale.length) {
        purged = true
        await localTable(t).bulkDelete(stale as string[])
        await db.outbox.bulkDelete(stale.map((id) => [t, id as string] as [string, string]))
      }
    }
    if (purged) await dropOrphanFiles()
  }
}

/** Artık hiçbir kayda bağlı olmayan (erişimi kalkmış) pafta, fotoğraf ve belge kopyalarını cihazdan siler */
async function dropOrphanFiles() {
  const keep = new Set<string>()
  for (const s of await db.sheets.toArray()) keep.add(s.id)
  for (const d of await db.docs.toArray()) keep.add(d.id)
  for (const p of await db.pins.toArray()) for (const id of [...p.photo_ids, ...(p.close_photo_ids ?? [])]) keep.add(id)
  const gone = (await db.files.toArray()).filter((f) => f.uploaded && !keep.has(f.id)).map((f) => f.id)
  if (gone.length) await db.files.bulkDelete(gone)
}

/* ---------- Al ---------- */

async function pull(uid: string) {
  for (const { remote, local } of PULL) {
    if (missingTables.has(remote)) continue
    const ck = `cursor:${uid}:${remote}`
    let cursor = ((await db.settings.get(ck))?.value as string) ?? '1970-01-01T00:00:00Z'
    for (let guard = 0; guard < 100; guard++) {
      // İlk sayfada imleç 15 sn geriden başlar: aynı anda yazılıp geç onaylanan kayıtlar kaçmasın (tekrar gelenler zararsız)
      const from = guard === 0 ? new Date(Math.max(0, Date.parse(cursor) - 15_000)).toISOString() : cursor
      let q = supabase.from(remote).select('*').gt('updated_at', from)
      // Ayarlar kişiseldir: paylaşan kişinin ayarları benimkilerin üstüne yazılmasın
      if (remote === 'user_settings') q = q.eq('owner_id', uid)
      const { data, error } = await q.order('updated_at', { ascending: true }).limit(1000)
      if (error) {
        if (isMissingTable(error.message, error.code)) {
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

/** Kendi dosyalarını buluttan siler (çöp kutusu temizliği) */
async function removeCloud(uid: string, x: { sheets: { id: string; owner_id: string }[]; docs: { id: string; owner_id: string }[]; photos: { owner: string; ids: string[] }[] }) {
  const mine = (o: string) => o === uid || o === 'local'
  const rm = async (bucket: string, paths: string[]) => {
    for (let i = 0; i < paths.length; i += 100) await supabase.storage.from(bucket).remove(paths.slice(i, i + 100))
  }
  const sheets = x.sheets.filter((s) => mine(s.owner_id)).map((s) => `${uid}/${s.id}.pdf`)
  const docs = x.docs.filter((d) => mine(d.owner_id)).map((d) => `${uid}/${d.id}`)
  const photos = x.photos.filter((p) => mine(p.owner)).flatMap((p) => p.ids.map((id) => `${uid}/${id}.jpg`))
  await rm('sheets', sheets)
  await rm('docs', docs)
  await rm('photos', photos)
  await b2Remove([
    ...sheets.map((name) => ({ bucket: 'sheets' as Kind, name })),
    ...docs.map((name) => ({ bucket: 'docs' as Kind, name })),
    ...photos.map((name) => ({ bucket: 'photos' as Kind, name })),
  ])
}

/** Çöp kutusundan kalıcı sil (bir ya da birkaç silme işlemi) */
export async function purgeNow(ats: string[]) {
  const x = await purgeDeleted(ats)
  const uid = uidOf()
  if (uid && navigator.onLine) await removeCloud(uid, x).catch(() => undefined)
  syncSoon(300)
}

let trashDone = false
/** Çöp kutusunda süresi (30 gün) dolanların dosyalarını cihazdan ve buluttan kalıcı olarak siler. Oturum başına bir kez. */
export async function purgeTrash(uid: string | null) {
  if (trashDone) return
  trashDone = true
  try {
    const since = (await db.settings.get('trashPurgedTo'))?.value as string | undefined
    const x = await expiredTrash(since ?? null)
    if (uid) await removeCloud(uid, x)
    await db.settings.put({ key: 'trashPurgedTo', value: x.cutoff })
  } catch {
    trashDone = false // sonra tekrar denenir
  }
}

export async function syncNow() {
  const uid = uidOf()
  if (!uid) {
    set({ phase: 'kapali', pending: await db.outbox.count() })
    await purgeTrash(null) // misafir: yalnızca cihazdaki kopyalar
    return
  }
  if (!navigator.onLine) {
    set({ phase: 'cevrimdisi', pending: await db.outbox.count() })
    requestBackgroundSync()
    return
  }
  if (running) {
    again = true
    return
  }
  running = true
  rejected = 0
  set({ phase: 'calisiyor', message: '' })
  try {
    await withSyncLock(async () => {
      do {
        again = false
        await refreshAccess(uid)
        await push(uid)
        await pull(uid)
      } while (again)
    })
    await purgeTrash(uid)
    set({
      phase: 'tamam',
      pending: await db.outbox.count(),
      lastOk: new Date().toISOString(),
      message: rejected ? `${rejected} değişiklik yetkin olmadığı için geri alındı.` : '',
    })
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e)
    const offline = !navigator.onLine || /fetch|network|Failed/i.test(msg)
    if (offline) requestBackgroundSync()
    set({ phase: offline ? 'cevrimdisi' : 'hata', message: offline ? '' : msg, pending: await db.outbox.count() })
  } finally {
    running = false
  }
}

/** Aynı anda tek gönderim: açık sekme(ler) ile arka plandaki servis çalışanı birbirini beklesin */
function withSyncLock<T>(fn: () => Promise<T>): Promise<T> {
  const locks = typeof navigator !== 'undefined' ? navigator.locks : undefined
  return locks ? (locks.request('santiyepin-sync', fn) as Promise<T>) : fn()
}

/** Servis çalışanından (uygulama kapalıyken, internet gelince) çağrılır: bekleyenleri buluta gönderir.
 *  Ağ hatasında hata fırlatır; tarayıcı daha sonra yeniden dener. */
export async function backgroundPush(): Promise<void> {
  const waiting = (await db.outbox.count()) + (await db.files.filter((f) => !f.uploaded).count())
  if (!waiting) return
  const { data, error } = await supabase.auth.getSession()
  if (error) throw error
  const uid = data.session?.user.id
  if (!uid) return
  state = { ...state, session: data.session }
  await withSyncLock(() => push(uid))
}

/** Android/Chrome: internet gelince (uygulama kapalı olsa bile) gönderimi tarayıcıya bırak */
function requestBackgroundSync() {
  if (!state.session || typeof navigator === 'undefined' || !navigator.serviceWorker) return
  void navigator.serviceWorker.ready.then((r) => (r as ServiceWorkerRegistration & { sync?: { register: (t: string) => Promise<void> } }).sync?.register('sp-push')).catch(() => undefined)
}

let timer = 0
export function syncSoon(ms = 1500) {
  window.clearTimeout(timer)
  timer = window.setTimeout(() => void syncNow(), ms)
}

let started = false
export function startSync() {
  if (started) return
  started = true
  window.addEventListener('santiye:dirty', () => {
    void db.outbox.count().then((n) => set({ pending: n, phase: state.session ? (navigator.onLine ? 'bekliyor' : 'cevrimdisi') : 'kapali' }))
    requestBackgroundSync()
    syncSoon()
  })
  window.addEventListener('online', () => syncSoon(300))
  window.addEventListener('offline', () => set({ phase: 'cevrimdisi' }))
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') syncSoon(300)
    // Uygulamadan çıkılırken bekleyen varsa hemen gönder (iPhone arka planda eşitlemeye izin vermez; bu son fırsat)
    else if (state.pending > 0 && navigator.onLine) void syncNow()
  })
  window.setInterval(() => void syncNow(), 60_000)

  supabase.auth.onAuthStateChange((ev, session) => {
    const prevUid = state.session?.user.id
    set({ session, ...(ev === 'PASSWORD_RECOVERY' ? { recovery: true } : {}) })
    // Hesaba geçti: misafir verisi ilk senkronda hesaba yüklenir
    if (session && state.guest) setGuest(false)
    if (session) writeLS('sp:wasGuest', false)
    if (session && /access_token|error_description/.test(location.hash)) history.replaceState(null, '', location.pathname + (ev === 'PASSWORD_RECOVERY' ? '#/sifre' : '#/'))
    if (session && session.user.id !== prevUid) {
      purgedThisSession = false
      writeLS('sp:me', null)
      set({ me: null })
    }
    syncSoon(200)
  })
  void supabase.auth
    .getSession()
    .then(({ data }) => {
      set({ session: data.session, ready: true })
      void syncNow()
      // Eski sürümden gelen oturumun arka plan kopyası yoksa oluştur (bir saat beklemeden)
      const key = (supabase.auth as unknown as { storageKey?: string }).storageKey
      if (data.session && key && remember()) {
        const cur = fromWebStorage(key)
        void idbGet(key).then((v) => {
          if (!v && cur) void idbSet(key, cur)
        })
      }
    })
    .catch(() => set({ ready: true }))
}

/** Çıkış: bekleyen kayıt yoksa bu cihazdaki verileri temizler (bulutta kalır). */
export async function signOut(force = false): Promise<string | null> {
  const n = await db.outbox.count()
  if (n > 0 && !force) return `${n} kayıt henüz buluta gönderilmedi. İnternete bağlanıp senkronun bitmesini bekle.`
  await supabase.auth.signOut().catch(() => undefined)
  await Promise.all([db.units, db.sheets, db.pins, db.checks, db.logs, db.subs, db.files, db.settings, db.mlayers, db.markups, db.dfolders, db.docs, db.tasks, db.outbox].map((t) => t.clear()))
  for (const k of ['sp:access', 'sp:scopes', 'sp:owners', 'sp:me', 'sp:project', 'sp:recent']) {
    try {
      localStorage.removeItem(k)
    } catch {
      /* yok say */
    }
  }
  writeLS('sp:guest', false)
  set({ session: null, phase: 'kapali', pending: 0, access: {}, scopes: {}, owners: {}, me: null, incoming: 0, guest: false })
  return null
}
