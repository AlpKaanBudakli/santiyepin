import { SUPABASE_KEY, SUPABASE_URL } from './config'
import { supabase } from './sync'

/*
 * Backblaze B2 dosya deposu (ücretsiz 10 GB).
 * Supabase'deki "b2" fonksiyonu kısa ömürlü imzalı adres verir; dosya doğrudan B2'ye gider/gelir.
 * Fonksiyon kurulu değilse ya da ulaşılamıyorsa her şey eskisi gibi Supabase deposuyla çalışır.
 */

export type Kind = 'sheets' | 'photos' | 'docs'
const FN = `${SUPABASE_URL}/functions/v1/b2`
/** null: henüz denenmedi · false: kapalı (kurulu değil / ulaşılamıyor) */
let enabled: boolean | null = null
let offUntil = 0
/** Son öğrenilen B2 kapasitesi (bayt); kullanılamıyorsa 0 */
export let b2Cap = 0

async function call(body: Record<string, unknown>): Promise<{ status: number; data: Record<string, unknown> | null }> {
  const { data } = await supabase.auth.getSession()
  const token = data.session?.access_token
  const r = await fetch(FN, {
    method: 'POST',
    headers: { 'content-type': 'application/json', apikey: SUPABASE_KEY, ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(body),
  })
  let j: Record<string, unknown> | null = null
  try {
    j = await r.json()
  } catch {
    /* boş */
  }
  return { status: r.status, data: j }
}

function markOff() {
  enabled = false
  offUntil = Date.now() + 5 * 60_000 // 5 dk sonra tekrar dene
}
const usable = () => enabled !== false || Date.now() > offUntil

/** Yükler. 'ok' | 'quota' (B2 dolu) | 'denied' (yetki yok) | 'off' (B2 kullanılamıyor → Supabase'e düş) */
export async function b2Upload(kind: Kind, name: string, blob: Blob, type: string): Promise<'ok' | 'quota' | 'denied' | 'off'> {
  if (!usable() || !navigator.onLine) return 'off'
  try {
    const s = await call({ op: 'put', bucket: kind, name, size: blob.size })
    if (s.status === 413) return 'quota'
    if (s.status === 403) return 'denied'
    if (s.status !== 200 || !s.data?.url) {
      markOff()
      return 'off'
    }
    const put = await fetch(String(s.data.url), { method: 'PUT', body: blob, headers: { 'content-type': type } })
    if (!put.ok) {
      markOff()
      return 'off'
    }
    enabled = true
    await call({ op: 'done', bucket: kind, name }).catch(() => undefined)
    return 'ok'
  } catch {
    markOff()
    return 'off'
  }
}

/** İndirir; B2'de yoksa ya da B2 kullanılamıyorsa null (çağıran Supabase'e düşer). */
export async function b2Download(kind: Kind, name: string): Promise<Blob | null> {
  if (!usable() || !navigator.onLine) return null
  try {
    const s = await call({ op: 'get', bucket: kind, name })
    if (s.status === 503 || s.status === 404 || s.status >= 500) {
      if (s.status !== 404) markOff()
      return null
    }
    if (s.status !== 200 || !s.data?.url) return null
    const r = await fetch(String(s.data.url))
    if (!r.ok) return null // bu dosya B2'de değil (eski dosyalar Supabase'de)
    enabled = true
    return await r.blob()
  } catch {
    return null
  }
}

/** Siler (yetkili olunanlar). */
export async function b2Remove(items: { bucket: Kind; name: string }[]) {
  if (!items.length || !usable()) return
  for (let i = 0; i < items.length; i += 200) await call({ op: 'del', items: items.slice(i, i + 200) }).catch(() => undefined)
}

/** B2 kullanımı: toplam, üst sınır ve bu hesabın kova bazında payı. Kullanılamıyorsa null. */
export async function b2Usage(): Promise<{ total: number; cap: number; mine: Record<string, number> } | null> {
  try {
    const s = await call({ op: 'usage' })
    if (s.status !== 200 || !s.data) return null
    enabled = true
    b2Cap = Number(s.data.cap) || 0
    return { total: Number(s.data.total) || 0, cap: Number(s.data.cap) || 0, mine: (s.data.mine as Record<string, number>) ?? {} }
  } catch {
    return null
  }
}
