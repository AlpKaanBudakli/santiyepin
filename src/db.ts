import Dexie, { type Table } from 'dexie'
import { nowIso, todayStr, uid } from './util'

/* Tablo alanları, Supabase SQL şemasıyla aynı adlardadır (senkron kolay olsun diye). */

export type PinStatus = 'kirmizi' | 'sari' | 'yesil'
export type CheckStatus = 'beklemede' | 'devam' | 'onaylandi'
export type AnswerType = 'yuzde' | 'sayi' | 'evet_hayir' | 'metin'

interface Base {
  id: string
  owner_id: string
  created_at: string
  updated_at: string
  deleted_at: string | null
}

export interface Unit extends Base {
  parent_id: string | null
  unit_type: string
  name: string
  sort_order: number
  /** Proje konumu (hava durumu için; yalnızca proje kökünde) */
  lat?: number | null
  lon?: number | null
  place?: string | null
}
export interface Sheet extends Base {
  unit_id: string
  code: string
  title: string | null
  revision: number
  is_current: boolean
  page_width: number
  page_height: number
  file_size_bytes: number
  render_ms: number
}
export interface Pin extends Base {
  sheet_id: string
  pin_no: number
  x: number
  y: number
  status: PinStatus
  title: string | null
  note: string | null
  subcontractor_id: string | null
  photo_ids: string[]
  /** Termin (son tarih), YYYY-AA-GG */
  due_date?: string | null
  /** "Bitti" yapıldığı an */
  closed_at?: string | null
  /** Kapanış (sonra) fotoğrafları */
  close_photo_ids?: string[]
  /** Taşeron linkten "Yaptım" dedi (onay bekliyor) */
  sub_done_at?: string | null
  sub_note?: string | null
}
export interface Check extends Base {
  unit_id: string
  title: string
  status: CheckStatus
  approved_date: string | null
  approver_note: string | null
  requires_photo: boolean
  sort_order: number
}
export interface LogRow extends Base {
  unit_id: string | null
  folder: string
  title: string
  answer_type: AnswerType
  value_numeric: number | null
  value_text: string | null
  logged_on: string
}
export interface Sub extends Base {
  name: string
  trade: string | null
  phone: string | null
}
export interface FileRow {
  id: string
  kind: 'pdf' | 'photo' | 'doc'
  blob: Blob
  created_at: string
  /** Buluta yüklendi mi (ya da buluttan indirildi mi) */
  uploaded?: boolean
}
export interface Setting {
  key: string
  value: unknown
}
export type MarkKind = 'pen' | 'line' | 'arrow' | 'rect' | 'ellipse' | 'text' | 'cloud' | 'area' | 'stamp'
/** Pafta üzerindeki çizim katmanı */
export interface MarkLayer extends Base {
  sheet_id: string
  name: string
  color: string
  sort_order: number
}
/** Çizim: noktalar paftaya oransal (0–1) x,y,x,y… */
export interface Markup extends Base {
  sheet_id: string
  layer_id: string
  kind: MarkKind
  pts: number[]
  color: string
  width: number
  text: string | null
  /** metin boyu, pafta genişliğine oran */
  size: number | null
  /** çizgi tipi: düz / kesikli / noktalı */
  dash?: 'solid' | 'dash' | 'dot' | null
}

/** Proje dosyaları: klasör (iç içe olabilir) */
export interface DocFolder extends Base {
  project_id: string
  parent_id: string | null
  name: string
  color: string
  sort_order: number
}
export type DocKind = 'file' | 'link' | 'note'
/** Proje dosyaları: belge, bağlantı ya da not */
export interface Doc extends Base {
  project_id: string
  folder_id: string | null
  kind: DocKind
  name: string
  mime: string | null
  size_bytes: number
  page_count: number | null
  url: string | null
  body: string | null
  /** Yer imleri (sayfa numaraları) */
  bookmarks: number[]
}

/** Yapılacak iş (projeye bağlı, isteğe bağlı bölüm ve taşeron) */
export interface Task extends Base {
  project_id: string
  unit_id: string | null
  sub_id: string | null
  title: string
  note: string | null
  /** YYYY-AA-GG; boşsa tarihsiz */
  due_date: string | null
  done_at: string | null
  important: boolean
  sort_order: number
}

export interface OutboxRow {
  table: string
  row_id: string
  at: string
  /** Değişen alanlar. Boş/yok = satırın tamamı gönderilir (yeni kayıt, silme vb.). */
  fields?: string[] | null
}

class SantiyeDB extends Dexie {
  units!: Table<Unit, string>
  sheets!: Table<Sheet, string>
  pins!: Table<Pin, string>
  checks!: Table<Check, string>
  logs!: Table<LogRow, string>
  subs!: Table<Sub, string>
  files!: Table<FileRow, string>
  outbox!: Table<OutboxRow, [string, string]>
  settings!: Table<Setting, string>
  mlayers!: Table<MarkLayer, string>
  markups!: Table<Markup, string>
  dfolders!: Table<DocFolder, string>
  docs!: Table<Doc, string>
  tasks!: Table<Task, string>

  constructor() {
    super('santiyepin')
    this.version(1).stores({
      units: 'id,parent_id,deleted_at',
      sheets: 'id,unit_id,deleted_at',
      pins: 'id,sheet_id,deleted_at',
      checks: 'id,unit_id,deleted_at',
      logs: 'id,unit_id,deleted_at',
      subs: 'id,deleted_at',
      files: 'id,kind',
      outbox: '[table+row_id],at',
    })
    this.version(2).stores({ settings: 'key' })
    this.version(3).stores({ mlayers: 'id,sheet_id,deleted_at', markups: 'id,sheet_id,layer_id,deleted_at' })
    this.version(4).stores({ dfolders: 'id,project_id,parent_id,deleted_at', docs: 'id,project_id,folder_id,deleted_at' })
    this.version(5).stores({ tasks: 'id,project_id,deleted_at' })
  }
}

export const db = new SantiyeDB()

/** Giriş sistemi gelene kadar tüm kayıtlar bu sahibe yazılır. */
export const LOCAL_OWNER = 'local'

export const DEFAULT_CHECKS = [
  'Mekanik Tesisat Basınç / Sızdırmazlık Testi',
  'Yangın Sprinkler Sistemi Testi',
  'Havalandırma / Kanalların Sızdırmazlık Testi',
  'Asma Tavan Altı İmalat Teslimatı',
  'Kat Kaba Temizlik ve Genel Teslimat',
]

export const DEFAULT_FOLDERS = ['Mekanik', 'İSG', 'Kalite', 'Karışık']
export const DEFAULT_UNIT_TYPES = ['Blok', 'Kat', 'Daire', 'Parsel', 'Aks', 'Zon', 'Bodrum', 'Çatı']
export const PROJECT_TYPE = 'Proje'

/* ---------- Kullanıcının tür listesi ---------- */

export async function getUnitTypes(): Promise<string[]> {
  const r = await db.settings.get('unit_types')
  return Array.isArray(r?.value) ? (r!.value as string[]) : DEFAULT_UNIT_TYPES
}

async function saveUnitTypes(list: string[]) {
  const seen = new Set<string>()
  const clean = list
    .map((t) => t.trim())
    .filter((t) => t && !seen.has(t.toLocaleLowerCase('tr')) && seen.add(t.toLocaleLowerCase('tr')))
  await db.settings.put({ key: 'unit_types', value: clean })
  await mark('settings', 'unit_types')
}

export async function addUnitType(name: string) {
  const list = await getUnitTypes()
  if (!list.some((t) => t.toLocaleLowerCase('tr') === name.trim().toLocaleLowerCase('tr'))) await saveUnitTypes([...list, name])
}

export async function removeUnitType(name: string) {
  await saveUnitTypes((await getUnitTypes()).filter((t) => t !== name))
}

/** Türü yeniden adlandırır; bu türdeki tüm birimler de güncellenir. */
export async function renameUnitType(oldName: string, newName: string) {
  const n = newName.trim()
  if (!n || n === oldName) return
  await saveUnitTypes((await getUnitTypes()).map((t) => (t === oldName ? n : t)))
  const units = await db.units.filter((u) => u.unit_type === oldName && !u.deleted_at).toArray()
  for (const u of units) await patch<Unit>('units', u.id, { unit_type: n })
}
export const MAX_PDF_BYTES = 30 * 1024 * 1024

type Named = 'units' | 'sheets' | 'pins' | 'checks' | 'logs' | 'subs' | 'mlayers' | 'markups' | 'dfolders' | 'docs' | 'tasks'
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const tableOf = (n: Named): Table<any, string> => db[n] as Table<any, string>

/** Değişikliği gönderilecekler kuyruğuna yazar ve senkronu dürter.
 *  fields verilirse yalnızca o alanlar gönderilir: aynı kaydı başka biri (ya da taşeron linki) başka alanlarda
 *  değiştirdiyse onun değişikliği ezilmez. Kuyrukta "tamamı" bekleyen satır tamamı olarak kalır. */
export async function mark(table: string, row_id: string, fields?: string[]) {
  queueMicrotask(() => typeof window !== 'undefined' && window.dispatchEvent(new Event('santiye:dirty')))
  const cur = await db.outbox.get([table, row_id])
  const f = fields?.length && (!cur || cur.fields?.length) ? [...new Set([...(cur?.fields ?? []), ...fields])] : null
  return db.outbox.put({ table, row_id, at: nowIso(), fields: f })
}

function base(): Base {
  const t = nowIso()
  return { id: uid(), owner_id: LOCAL_OWNER, created_at: t, updated_at: t, deleted_at: null }
}

/** Bir satırı günceller, updated_at'i yeniler ve senkron kuyruğuna yazar. */
export async function patch<T extends { id: string }>(name: Named, id: string, changes: Partial<T>) {
  await tableOf(name).update(id, { ...changes, updated_at: nowIso() })
  await mark(name, id, Object.keys(changes))
}

export const alive = <T extends { deleted_at: string | null }>(r: T) => !r.deleted_at

/* ---------- Birimler ---------- */

export async function createUnit(parent_id: string | null, unit_type: string, name: string): Promise<Unit> {
  const siblings = await db.units.filter((u) => u.parent_id === parent_id && !u.deleted_at).toArray()
  const unit: Unit = {
    ...base(),
    parent_id,
    unit_type: unit_type.trim(),
    name: name.trim(),
    sort_order: siblings.reduce((m, u) => Math.max(m, u.sort_order), 0) + 1,
  }
  await db.transaction('rw', db.units, db.checks, db.outbox, async () => {
    await db.units.add(unit)
    await mark('units', unit.id)
  })
  return unit
}

/** Virgülle ayrılmış birden fazla adı tek seferde ekler: "Daire 1, Daire 2". */
export async function createUnits(parent_id: string | null, text: string): Promise<Unit[]> {
  const names = text
    .split(',')
    .map((n) => n.trim())
    .filter(Boolean)
  const out: Unit[] = []
  for (const n of names) out.push(await createUnit(parent_id, '', n))
  return out
}

/** Kullanıcının kendi test şablonu (yoksa varsayılan 5 madde). Bulutla eşitlenir. */
export async function getCheckTemplate(): Promise<string[]> {
  const r = await db.settings.get('check_template')
  return Array.isArray(r?.value) && (r!.value as string[]).length ? (r!.value as string[]) : DEFAULT_CHECKS
}
export async function saveCheckTemplate(titles: string[]) {
  await db.settings.put({ key: 'check_template', value: titles.map((t) => t.trim()).filter(Boolean) })
  await mark('settings', 'check_template')
}

export async function addDefaultChecks(unit_id: string) {
  const existing = await db.checks.where('unit_id').equals(unit_id).filter(alive).count()
  const template = await getCheckTemplate()
  const rows: Check[] = template.map((title, i) => ({
    ...base(),
    unit_id,
    title,
    status: 'beklemede',
    approved_date: null,
    approver_note: null,
    requires_photo: false,
    sort_order: existing + i + 1,
  }))
  await db.checks.bulkAdd(rows)
  for (const r of rows) await mark('checks', r.id)
}

export async function addCheck(unit_id: string, title: string) {
  const siblings = await db.checks.where('unit_id').equals(unit_id).filter(alive).toArray()
  const row: Check = {
    ...base(),
    unit_id,
    title: title.trim(),
    status: 'beklemede',
    approved_date: null,
    approver_note: null,
    requires_photo: false,
    sort_order: siblings.reduce((m, c) => Math.max(m, c.sort_order), 0) + 1,
  }
  await db.checks.add(row)
  await mark('checks', row.id)
}

export async function setCheckStatus(c: Check, status: CheckStatus) {
  const changes: Partial<Check> = { status }
  if (status === 'onaylandi' && !c.approved_date) changes.approved_date = todayStr()
  await patch<Check>('checks', c.id, changes)
}

/** Birimi ve altındaki her şeyi (alt birimler, paftalar, pimler, kontroller, loglar) siler (soft delete). */
export async function deleteUnit(id: string, at?: string): Promise<string> {
  const all = await db.units.filter(alive).toArray()
  const ids = new Set<string>([id])
  let grew = true
  while (grew) {
    grew = false
    for (const u of all) if (u.parent_id && ids.has(u.parent_id) && !ids.has(u.id)) (ids.add(u.id), (grew = true))
  }
  const list = [...ids]
  const t = at ?? nowIso()
  await db.transaction('rw', [db.units, db.sheets, db.pins, db.checks, db.logs, db.outbox], async () => {
    const mk = async (name: Named, rows: { id: string }[]) => {
      for (const r of rows) {
        await tableOf(name).update(r.id, { deleted_at: t, updated_at: t })
        await mark(name, r.id)
      }
    }
    await mk('units', list.map((x) => ({ id: x })))
    const sheets = await db.sheets.where('unit_id').anyOf(list).filter(alive).toArray()
    await mk('sheets', sheets)
    const pins = await db.pins.where('sheet_id').anyOf(sheets.map((s) => s.id)).filter(alive).toArray()
    await mk('pins', pins)
    await mk('checks', await db.checks.where('unit_id').anyOf(list).filter(alive).toArray())
    await mk('logs', await db.logs.where('unit_id').anyOf(list).filter(alive).toArray())
  })
  return t
}

export async function unitDeleteImpact(id: string) {
  const all = await db.units.filter(alive).toArray()
  const ids = new Set<string>([id])
  let grew = true
  while (grew) {
    grew = false
    for (const u of all) if (u.parent_id && ids.has(u.parent_id) && !ids.has(u.id)) (ids.add(u.id), (grew = true))
  }
  const list = [...ids]
  const sheets = await db.sheets.where('unit_id').anyOf(list).filter(alive).toArray()
  const pins = await db.pins.where('sheet_id').anyOf(sheets.map((s) => s.id)).filter(alive).count()
  return { units: list.length - 1, sheets: sheets.length, pins }
}

/* ---------- Paftalar ---------- */

export async function addSheet(
  unit_id: string,
  code: string,
  blob: Blob,
  info: { pageWidth: number; pageHeight: number; renderMs: number },
): Promise<Sheet> {
  const same = await db.sheets.where('unit_id').equals(unit_id).filter((s) => s.code === code).toArray()
  const sheet: Sheet = {
    ...base(),
    unit_id,
    code,
    title: null,
    revision: same.reduce((m, s) => Math.max(m, s.revision), 0) + 1,
    is_current: true,
    page_width: info.pageWidth,
    page_height: info.pageHeight,
    file_size_bytes: blob.size,
    render_ms: info.renderMs,
  }
  let moved = 0
  await db.transaction('rw', [db.sheets, db.files, db.pins, db.mlayers, db.markups, db.outbox], async () => {
    await db.sheets.add(sheet)
    await db.files.put({ id: sheet.id, kind: 'pdf', blob, created_at: nowIso() })
    await mark('sheets', sheet.id)
    for (const s of same) {
      if (!s.is_current || s.deleted_at) continue
      await db.sheets.update(s.id, { is_current: false, updated_at: nowIso() })
      await mark('sheets', s.id)
      // Pimler yeni revizyona taşınır: eksikler kaybolmaz, yerleri (oransal) aynı kalır.
      const pins = await db.pins.where('sheet_id').equals(s.id).filter(alive).toArray()
      for (const p of pins) {
        await db.pins.update(p.id, { sheet_id: sheet.id, updated_at: nowIso() })
        await mark('pins', p.id)
        moved++
      }
      // Çizim katmanları ve çizimler de yeni revizyona geçer
      for (const l of await db.mlayers.where('sheet_id').equals(s.id).filter(alive).toArray()) {
        await db.mlayers.update(l.id, { sheet_id: sheet.id, updated_at: nowIso() })
        await mark('mlayers', l.id)
      }
      for (const m of await db.markups.where('sheet_id').equals(s.id).filter(alive).toArray()) {
        await db.markups.update(m.id, { sheet_id: sheet.id, updated_at: nowIso() })
        await mark('markups', m.id)
      }
    }
  })
  return Object.assign(sheet, { movedPins: moved })
}

export async function deleteSheet(id: string): Promise<string> {
  const t = nowIso()
  await db.transaction('rw', db.sheets, db.pins, db.outbox, async () => {
    await db.sheets.update(id, { deleted_at: t, updated_at: t })
    await mark('sheets', id)
    const pins = await db.pins.where('sheet_id').equals(id).filter(alive).toArray()
    for (const p of pins) {
      await db.pins.update(p.id, { deleted_at: t, updated_at: t })
      await mark('pins', p.id)
    }
  })
  return t
}

/* ---------- Pimler ---------- */

export async function addPin(sheet_id: string, x: number, y: number): Promise<Pin> {
  const all = await db.pins.where('sheet_id').equals(sheet_id).toArray()
  const pin: Pin = {
    ...base(),
    sheet_id,
    pin_no: all.filter((p) => p.deleted_at !== PURGED_AT).reduce((m, p) => Math.max(m, p.pin_no), 0) + 1, // boş diye atılan pimin numarası yeniden kullanılır
    x: Math.min(1, Math.max(0, x)),
    y: Math.min(1, Math.max(0, y)),
    status: 'kirmizi',
    title: null,
    note: null,
    subcontractor_id: null,
    photo_ids: [],
    due_date: null,
    closed_at: null,
    close_photo_ids: [],
  }
  await db.pins.add(pin)
  await mark('pins', pin.id)
  return pin
}

/** Durumu değiştirir; "Bitti" olunca kapanış zamanını yazar, geri açılınca siler. */
export async function setPinStatus(pin: Pin, status: PinStatus) {
  await patch<Pin>('pins', pin.id, { status, closed_at: status === 'yesil' ? (pin.closed_at ?? nowIso()) : null })
}

/** Termini geçmiş ve bitmemiş mi? */
export const isOverdue = (p: Pin, today = todayStr()) => p.status !== 'yesil' && !!p.due_date && p.due_date < today

export async function deletePin(id: string): Promise<string> {
  const t = nowIso()
  await db.pins.update(id, { deleted_at: t, updated_at: t })
  await mark('pins', id)
  return t
}

export async function addPinPhoto(pin: Pin, blob: Blob) {
  const id = uid()
  await db.files.put({ id, kind: 'photo', blob, created_at: nowIso() })
  await patch<Pin>('pins', pin.id, { photo_ids: [...pin.photo_ids, id] })
}

export async function removePinPhoto(pin: Pin, photoId: string) {
  await patch<Pin>('pins', pin.id, { photo_ids: pin.photo_ids.filter((x) => x !== photoId), close_photo_ids: (pin.close_photo_ids ?? []).filter((x) => x !== photoId) })
  await db.files.delete(photoId)
}

/** Kapanış (sonra) fotoğrafı ekler */
export async function addClosePhoto(pin: Pin, blob: Blob) {
  const id = uid()
  await db.files.put({ id, kind: 'photo', blob, created_at: nowIso() })
  const cur = (await db.pins.get(pin.id)) ?? pin
  await patch<Pin>('pins', pin.id, { close_photo_ids: [...(cur.close_photo_ids ?? []), id] })
}

/** Var olan fotoğrafın içeriğini değiştirir (üzerine çizim); buluta yeniden yüklenir */
export async function replacePhoto(photoId: string, blob: Blob) {
  await db.files.put({ id: photoId, kind: 'photo', blob, created_at: nowIso(), uploaded: false })
  queueMicrotask(() => typeof window !== 'undefined' && window.dispatchEvent(new Event('santiye:dirty')))
}

/** Taşeronun "Yaptım" bildirimini onayla (eksik kapanır) ya da reddet (açık kalır) */
export async function approveSubDone(pin: Pin) {
  await patch<Pin>('pins', pin.id, { status: 'yesil', closed_at: pin.closed_at ?? nowIso() })
}
export async function rejectSubDone(pin: Pin) {
  await patch<Pin>('pins', pin.id, { sub_done_at: null })
}
export const awaitingApproval = (p: Pin) => !!p.sub_done_at && p.status !== 'yesil'

/* ---------- Taşeronlar ---------- */

export async function addSub(name: string, trade: string | null = null, phone: string | null = null): Promise<Sub> {
  const sub: Sub = { ...base(), name: name.trim(), trade: trade?.trim() || null, phone: phone?.trim() || null }
  await db.subs.add(sub)
  await mark('subs', sub.id)
  return sub
}

/* ---------- Loglar ---------- */

export async function addLog(
  unit_id: string | null,
  folder: string,
  title: string,
  answer_type: AnswerType,
  value_numeric: number | null,
  value_text: string | null,
) {
  const row: LogRow = {
    ...base(),
    unit_id,
    folder: folder.trim() || 'Karışık',
    title: title.trim(),
    answer_type,
    value_numeric,
    value_text,
    logged_on: todayStr(),
  }
  await db.logs.add(row)
  await mark('logs', row.id)
}

export async function softDelete(name: Named, id: string): Promise<string> {
  const t = nowIso()
  await tableOf(name).update(id, { deleted_at: t, updated_at: t })
  await mark(name, id)
  return t
}

/* ---------- Özet (kat panosu) ---------- */

export interface UnitStats {
  progress: number | null
  checksTotal: number
  checksDone: number
  red: number
  yellow: number
  green: number
  sheets: number
}

export async function unitStats(unit_id: string): Promise<UnitStats> {
  const logs = await db.logs.where('unit_id').equals(unit_id).filter(alive).toArray()
  const pct = logs.filter((l) => l.answer_type === 'yuzde' && l.value_numeric !== null).map((l) => l.value_numeric as number)
  const checks = await db.checks.where('unit_id').equals(unit_id).filter(alive).toArray()
  const sheets = await db.sheets.where('unit_id').equals(unit_id).filter((s) => !s.deleted_at && s.is_current).toArray()
  const pins = await db.pins.where('sheet_id').anyOf(sheets.map((s) => s.id)).filter(alive).toArray()
  return {
    progress: pct.length ? Math.round((pct.reduce((a, b) => a + b, 0) / pct.length) * 10) / 10 : null,
    checksTotal: checks.length,
    checksDone: checks.filter((c) => c.status === 'onaylandi').length,
    red: pins.filter((p) => p.status === 'kirmizi').length,
    yellow: pins.filter((p) => p.status === 'sari').length,
    green: pins.filter((p) => p.status === 'yesil').length,
    sheets: sheets.length,
  }
}

/* ---------- Yedek ---------- */

export async function exportBackup(): Promise<Blob> {
  const data = {
    app: 'santiyepin',
    exported_at: nowIso(),
    units: await db.units.toArray(),
    sheets: await db.sheets.toArray(),
    pins: await db.pins.toArray(),
    checks: await db.checks.toArray(),
    logs: await db.logs.toArray(),
    subs: await db.subs.toArray(),
    doc_folders: await db.dfolders.toArray(),
    docs: await db.docs.toArray(),
    tasks: await db.tasks.toArray(),
  }
  return new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' })
}

/* ---------- Çizim katmanları ---------- */

export const MARK_COLORS = ['#d92d20', '#e8590c', '#1d4ed8', '#237a36', '#111827', '#9333ea']

export async function addMarkLayer(sheet_id: string, name: string, color = MARK_COLORS[0]): Promise<MarkLayer> {
  const n = await db.mlayers.where('sheet_id').equals(sheet_id).filter(alive).count()
  const l: MarkLayer = { ...base(), sheet_id, name: name.trim() || `Katman ${n + 1}`, color, sort_order: n + 1 }
  await db.mlayers.add(l)
  await mark('mlayers', l.id)
  return l
}

export async function deleteMarkLayer(id: string) {
  const t = nowIso()
  await db.transaction('rw', [db.mlayers, db.markups, db.outbox], async () => {
    await db.mlayers.update(id, { deleted_at: t, updated_at: t })
    await mark('mlayers', id)
    for (const m of await db.markups.where('layer_id').equals(id).filter(alive).toArray()) {
      await db.markups.update(m.id, { deleted_at: t, updated_at: t })
      await mark('markups', m.id)
    }
  })
}

export async function addMarkup(m: Omit<Markup, keyof Base>): Promise<Markup> {
  const row: Markup = { ...base(), ...m, pts: m.pts.map((v) => Math.round(v * 100000) / 100000) }
  await db.markups.add(row)
  await mark('markups', row.id)
  return row
}

/* ---------- Kullanıcı ayarları (bulutla eşitlenir) ---------- */

export async function getSetting<T>(key: string, fallback: T): Promise<T> {
  const r = await db.settings.get(key)
  return r && r.value !== undefined && r.value !== null ? (r.value as T) : fallback
}
export async function saveSetting(key: string, value: unknown) {
  await db.settings.put({ key, value })
  await mark('settings', key)
}

/* ---------- Proje dosyaları ---------- */

/** Ücretsiz bulut planında tek dosya sınırı */
export const MAX_DOC_BYTES = 50 * 1024 * 1024
export const FOLDER_COLORS = ['#c2410c', '#1d4ed8', '#7c3aed', '#237a36', '#b45309', '#475569', '#be185d', '#0e7490']
export const SUGGESTED_FOLDERS = ['Sözleşmeler', 'Şartnameler', 'Yönetmelikler', 'Tutanaklar', 'Hakedişler', 'Proje çizimleri', 'Yazışmalar']

export async function addFolder(project_id: string, parent_id: string | null, name: string, color?: string): Promise<DocFolder> {
  const sib = await db.dfolders.where('project_id').equals(project_id).filter((f) => !f.deleted_at && f.parent_id === parent_id).toArray()
  const f: DocFolder = {
    ...base(),
    project_id,
    parent_id,
    name: name.trim(),
    color: color ?? FOLDER_COLORS[sib.length % FOLDER_COLORS.length],
    sort_order: sib.reduce((m, x) => Math.max(m, x.sort_order), 0) + 1,
  }
  await db.dfolders.add(f)
  await mark('dfolders', f.id)
  return f
}

/** Klasörü, alt klasörlerini ve içindeki her şeyi siler (çöp: bulutta deleted_at) */
export async function deleteFolder(id: string): Promise<string> {
  const all = await db.dfolders.filter(alive).toArray()
  const ids = new Set([id])
  let grew = true
  while (grew) {
    grew = false
    for (const f of all) if (f.parent_id && ids.has(f.parent_id) && !ids.has(f.id)) (ids.add(f.id), (grew = true))
  }
  const t = nowIso()
  await db.transaction('rw', [db.dfolders, db.docs, db.files, db.outbox], async () => {
    for (const fid of ids) {
      await db.dfolders.update(fid, { deleted_at: t, updated_at: t })
      await mark('dfolders', fid)
    }
    const docs = await db.docs.where('folder_id').anyOf([...ids]).filter(alive).toArray()
    for (const d of docs) {
      await db.docs.update(d.id, { deleted_at: t, updated_at: t })
      await mark('docs', d.id)
    }
  })
  return t
}

export async function folderImpact(id: string) {
  const all = await db.dfolders.filter(alive).toArray()
  const ids = new Set([id])
  let grew = true
  while (grew) {
    grew = false
    for (const f of all) if (f.parent_id && ids.has(f.parent_id) && !ids.has(f.id)) (ids.add(f.id), (grew = true))
  }
  const docs = await db.docs.where('folder_id').anyOf([...ids]).filter(alive).count()
  return { folders: ids.size - 1, docs }
}

function newDoc(project_id: string, folder_id: string | null, kind: DocKind, name: string): Doc {
  return { ...base(), project_id, folder_id, kind, name: name.trim(), mime: null, size_bytes: 0, page_count: null, url: null, body: null, bookmarks: [] }
}

/** Dosya ekler: cihaza kaydedilir, internet olunca buluta yüklenir */
export async function addDocFile(project_id: string, folder_id: string | null, blob: Blob, name: string, pageCount: number | null): Promise<Doc> {
  const d: Doc = { ...newDoc(project_id, folder_id, 'file', name), mime: blob.type || null, size_bytes: blob.size, page_count: pageCount }
  await db.transaction('rw', [db.docs, db.files, db.outbox], async () => {
    await db.docs.add(d)
    await db.files.put({ id: d.id, kind: 'doc', blob, created_at: nowIso() })
    await mark('docs', d.id)
  })
  return d
}

export async function addDocLink(project_id: string, folder_id: string | null, name: string, url: string): Promise<Doc> {
  const d: Doc = { ...newDoc(project_id, folder_id, 'link', name), url: url.trim() }
  await db.docs.add(d)
  await mark('docs', d.id)
  return d
}

export async function addDocNote(project_id: string, folder_id: string | null, name: string, body: string): Promise<Doc> {
  const d: Doc = { ...newDoc(project_id, folder_id, 'note', name), body, size_bytes: new Blob([body]).size }
  await db.docs.add(d)
  await mark('docs', d.id)
  return d
}

export async function deleteDoc(id: string): Promise<string> {
  // Dosyanın kendisi 30 gün çöp kutusunda kalır (purgeTrash siler)
  return softDelete('docs', id)
}

/* ---------- Proje silme ---------- */

/** Projeyle birlikte silinecekler (onay ekranında gösterilir) */
export async function projectDeleteImpact(id: string) {
  const u = await unitDeleteImpact(id)
  const docs = await db.docs.where('project_id').equals(id).filter(alive).count()
  const folders = await db.dfolders.where('project_id').equals(id).filter(alive).count()
  const tasks = await db.tasks.where('project_id').equals(id).filter((t) => alive(t) && !t.done_at).count()
  return { ...u, docs, folders, tasks, empty: u.units + u.sheets + u.pins + docs + folders + tasks === 0 }
}

/** Projeyi bütün içeriğiyle siler: bölümler, paftalar, eksikler, çizimler, testler, kayıtlar, dosyalar, yapılacaklar */
export async function deleteProject(id: string): Promise<string> {
  // Paftaların çizim katmanları ve çizimleri (bölüm silinmeden önce topla)
  const all = await db.units.filter(alive).toArray()
  const ids = new Set<string>([id])
  let grew = true
  while (grew) {
    grew = false
    for (const u of all) if (u.parent_id && ids.has(u.parent_id) && !ids.has(u.id)) (ids.add(u.id), (grew = true))
  }
  const sheetIds = (await db.sheets.where('unit_id').anyOf([...ids]).filter(alive).toArray()).map((s) => s.id)
  // Hepsi aynı silinme zamanını taşır: çöp kutusundan tek seferde geri alınabilsin
  const t = nowIso()
  await deleteUnit(id, t)
  await db.transaction('rw', [db.mlayers, db.markups, db.dfolders, db.docs, db.tasks, db.files, db.outbox], async () => {
    const mk = async (name: Named, rows: { id: string }[]) => {
      for (const r of rows) {
        await tableOf(name).update(r.id, { deleted_at: t, updated_at: t })
        await mark(name, r.id)
      }
    }
    if (sheetIds.length) {
      await mk('mlayers', await db.mlayers.where('sheet_id').anyOf(sheetIds).filter(alive).toArray())
      await mk('markups', await db.markups.where('sheet_id').anyOf(sheetIds).filter(alive).toArray())
    }
    await mk('dfolders', await db.dfolders.where('project_id').equals(id).filter(alive).toArray())
    await mk('docs', await db.docs.where('project_id').equals(id).filter(alive).toArray())
    await mk('tasks', await db.tasks.where('project_id').equals(id).filter(alive).toArray())
  })
  return t
}

/* ---------- Çöp kutusu ---------- */

/** Silinenler bu kadar gün geri alınabilir; sonra dosyaları kalıcı olarak temizlenir */
export const TRASH_DAYS = 30

const TRASH_TABLES: Named[] = ['units', 'sheets', 'pins', 'checks', 'logs', 'subs', 'mlayers', 'markups', 'dfolders', 'docs', 'tasks']

/** Aynı anda (aynı işlemle) silinen her şeyi geri getirir */
export async function restoreDeleted(at: string): Promise<number> {
  const t = nowIso()
  let n = 0
  await db.transaction('rw', [...TRASH_TABLES.map((x) => tableOf(x)), db.outbox], async () => {
    for (const name of TRASH_TABLES) {
      const rows = await tableOf(name)
        .filter((r: { deleted_at: string | null }) => r.deleted_at === at)
        .toArray()
      for (const r of rows as { id: string }[]) {
        await tableOf(name).update(r.id, { deleted_at: null, updated_at: t })
        await mark(name, r.id)
        n++
      }
    }
  })
  return n
}

/** Kalıcı silinenlerin işareti: çöp kutusunda görünmez, geri alınamaz */
export const PURGED_AT = '1970-01-01T00:00:00.000Z'

/**
 * Çöp kutusundan kalıcı siler: verilen silme işlemlerinin kayıtları geri alınamaz hale gelir,
 * dosya kopyaları cihazdan silinir. Bulutta silinecek dosyalar döner.
 */
export async function purgeDeleted(ats: string[]) {
  const set = new Set(ats)
  const hit = (r: { deleted_at: string | null }) => !!r.deleted_at && set.has(r.deleted_at)
  const sheets = await db.sheets.filter(hit).toArray()
  const docs = await db.docs.filter(hit).toArray()
  const pins = await db.pins.filter(hit).toArray()
  const photos = pins.map((p) => ({ owner: p.owner_id, ids: [...p.photo_ids, ...(p.close_photo_ids ?? [])] }))
  const t = nowIso()
  await db.transaction('rw', [...TRASH_TABLES.map((x) => tableOf(x)), db.files, db.outbox], async () => {
    await db.files.bulkDelete([...sheets.map((s) => s.id), ...docs.map((d) => d.id), ...photos.flatMap((p) => p.ids)])
    for (const name of TRASH_TABLES) {
      const rows = (await tableOf(name).filter(hit).toArray()) as { id: string }[]
      for (const r of rows) {
        await tableOf(name).update(r.id, { deleted_at: PURGED_AT, updated_at: t })
        await mark(name, r.id)
      }
    }
  })
  return { sheets, docs: docs.filter((d) => d.kind === 'file'), photos }
}

/** Süresi dolan silinmişlerin cihazdaki dosya kopyalarını temizler; bulutta silinecek dosya yollarını döndürür */
export async function expiredTrash(sinceIso: string | null) {
  const cutoff = new Date(Date.now() - TRASH_DAYS * 864e5).toISOString()
  const old = (r: { deleted_at: string | null }) => !!r.deleted_at && r.deleted_at < cutoff && (!sinceIso || r.deleted_at >= sinceIso)
  const sheets = await db.sheets.filter(old).toArray()
  const docs = await db.docs.filter(old).toArray()
  const pins = await db.pins.filter(old).toArray()
  const photos = pins.flatMap((p) => [...p.photo_ids, ...(p.close_photo_ids ?? [])])
  await db.files.bulkDelete([...sheets.map((s) => s.id), ...docs.map((d) => d.id), ...photos])
  return { cutoff, sheets, docs: docs.filter((d) => d.kind === 'file'), photos: pins.map((p) => ({ owner: p.owner_id, ids: [...p.photo_ids, ...(p.close_photo_ids ?? [])] })) }
}

/* ---------- Yapılacaklar ---------- */

export async function addTask(project_id: string, title: string, due_date: string | null, extra: Partial<Pick<Task, 'unit_id' | 'sub_id' | 'note' | 'important'>> = {}): Promise<Task> {
  const n = await db.tasks.where('project_id').equals(project_id).count()
  const t: Task = { ...base(), project_id, unit_id: null, sub_id: null, note: null, important: false, ...extra, title: title.trim(), due_date, done_at: null, sort_order: n + 1 }
  await db.tasks.add(t)
  await mark('tasks', t.id)
  return t
}

export async function toggleTask(t: Task, done: boolean) {
  await patch<Task>('tasks', t.id, { done_at: done ? nowIso() : null })
}
