// ŞantiyePin · Backblaze B2 dosya köprüsü
// Tarayıcı dosyaları doğrudan B2'ye yükler/indirir; bu fonksiyon yalnızca
// kısa ömürlü imzalı adres üretir. B2 anahtarı burada kalır, tarayıcıya inmez.
// Yetki: Supabase'deki paylaşım izinleri (file_grant_ok) ve taşeron linkleri (link_can_read/upload).
import { createClient } from 'npm:@supabase/supabase-js@2'
import { AwsClient } from 'npm:aws4fetch@1.0.20'

const BUCKET = 'santiyepin-92d4125b'
const BUCKET_ID = '35647026a0704a5daa220e12'
const REGION = 'eu-central-003'
const HOST = `https://s3.${REGION}.backblazeb2.com`
const CAP = Math.floor(9.5 * 1024 ** 3) // 10 GB ücretsiz alanın altında kal
const ORIGINS = ['https://alpkaanbudakli.github.io']
const KINDS = ['sheets', 'photos', 'docs']
const NAME = /^[0-9a-f-]{36}\/[A-Za-z0-9._-]{1,200}$/

function cors(origin: string) {
  const ok = ORIGINS.includes(origin) || /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)
  return {
    'Access-Control-Allow-Origin': ok ? origin : ORIGINS[0],
    'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    Vary: 'Origin',
  }
}

Deno.serve(async (req) => {
  const h = cors(req.headers.get('origin') ?? '')
  const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { ...h, 'content-type': 'application/json' } })
  if (req.method === 'OPTIONS') return new Response('ok', { headers: h })
  if (req.method !== 'POST') return json({ error: 'method' }, 405)

  const keyId = Deno.env.get('B2_KEY_ID')?.trim()
  const appKey = Deno.env.get('B2_APP_KEY')?.trim()
  if (!keyId || !appKey) return json({ error: 'not_configured' }, 503)
  const URL_ = Deno.env.get('SUPABASE_URL')!
  // Yeni (sb_secret/sb_publishable) ya da eski (service_role/anon) anahtar adları
  const pickKey = (one: string, many: string) => {
    const a = Deno.env.get(one)?.trim()
    if (a) return a
    try {
      const o = JSON.parse(Deno.env.get(many) ?? '{}') as Record<string, string>
      return o.default ?? Object.values(o)[0]
    } catch {
      return undefined
    }
  }
  const SECRET = pickKey('SUPABASE_SECRET_KEY', 'SUPABASE_SECRET_KEYS') ?? Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
  const PUBLIC = pickKey('SUPABASE_PUBLISHABLE_KEY', 'SUPABASE_PUBLISHABLE_KEYS') ?? Deno.env.get('SUPABASE_ANON_KEY')!
  const admin = createClient(URL_, SECRET, { auth: { persistSession: false } })
  const aws = new AwsClient({ accessKeyId: keyId, secretAccessKey: appKey, service: 's3', region: REGION })

  let body: Record<string, unknown>
  try {
    body = await req.json()
  } catch {
    return json({ error: 'body' }, 400)
  }

  // Oturum (taşeron linkinde yok)
  const auth = req.headers.get('authorization') ?? ''
  let uid: string | null = null
  if (auth.startsWith('Bearer ')) {
    const { data } = await admin.auth.getUser(auth.slice(7))
    uid = data.user?.id ?? null
  }
  const asUser = uid
    ? createClient(URL_, PUBLIC, { global: { headers: { Authorization: auth } }, auth: { persistSession: false } })
    : null

  const allowed = async (kind: string, name: string, edit: boolean) => {
    if (!KINDS.includes(kind) || !NAME.test(name)) return false
    if (uid && name.startsWith(uid + '/')) return true
    if (asUser) {
      const { data } = await asUser.rpc('file_grant_ok', { p_bucket: kind, p_name: name, p_edit: edit })
      if (data === true) return true
    }
    const { data } = await admin.rpc(edit ? 'link_can_upload' : 'link_can_read', { p_bucket: kind, p_name: name })
    return data === true
  }
  const objUrl = (kind: string, name: string) => `${HOST}/${BUCKET}/${kind}/${name}`
  const presign = async (method: string, kind: string, name: string) => {
    const u = new URL(objUrl(kind, name))
    u.searchParams.set('X-Amz-Expires', '900')
    const s = await aws.sign(u.toString(), { method, aws: { signQuery: true } })
    return s.url
  }
  const used = async () => {
    const { data } = await admin.from('b2_objects').select('bytes')
    return (data ?? []).reduce((a: number, r: { bytes: number }) => a + Number(r.bytes || 0), 0)
  }

  const op = String(body.op ?? '')
  const kind = String(body.bucket ?? '')
  const name = String(body.name ?? '')

  try {
    if (op === 'ping') return json({ ok: true })

    if (op === 'get') {
      if (!(await allowed(kind, name, false))) return json({ error: 'denied' }, 403)
      return json({ url: await presign('GET', kind, name) })
    }

    if (op === 'put') {
      if (!(await allowed(kind, name, true))) return json({ error: 'denied' }, 403)
      const size = Math.max(0, Number(body.size) || 0)
      if ((await used()) + size > CAP) return json({ error: 'quota' }, 413)
      return json({ url: await presign('PUT', kind, name) })
    }

    if (op === 'done') {
      if (!(await allowed(kind, name, true))) return json({ error: 'denied' }, 403)
      const r = await aws.fetch(objUrl(kind, name), { method: 'HEAD' })
      if (!r.ok) return json({ error: 'missing' }, 404)
      const bytes = Number(r.headers.get('content-length') ?? 0)
      const { error: ue } = await admin.from('b2_objects').upsert({ path: `${kind}/${name}`, owner_id: name.split('/')[0], bytes })
      if (ue) return json({ error: 'db', detail: ue.message }, 500)
      return json({ ok: true, bytes })
    }

    if (op === 'del') {
      const items = (Array.isArray(body.items) ? body.items : []) as { bucket: string; name: string }[]
      let n = 0
      for (const it of items.slice(0, 200)) {
        if (!(await allowed(String(it.bucket), String(it.name), true))) continue
        await aws.fetch(objUrl(it.bucket, it.name), { method: 'DELETE' })
        await admin.from('b2_objects').delete().eq('path', `${it.bucket}/${it.name}`)
        n++
      }
      return json({ ok: true, deleted: n })
    }

    if (op === 'usage') {
      const { data } = await admin.from('b2_objects').select('path, owner_id, bytes')
      const rows = (data ?? []) as { path: string; owner_id: string; bytes: number }[]
      const mine: Record<string, number> = {}
      let total = 0
      for (const r of rows) {
        total += Number(r.bytes || 0)
        if (uid && r.owner_id === uid) {
          const k = r.path.split('/')[0]
          mine[k] = (mine[k] ?? 0) + Number(r.bytes || 0)
        }
      }
      return json({ total, cap: CAP, mine })
    }

    if (op === 'setup') {
      // Tarayıcıdan imzalı yükleme için CORS kuralı (bir kez; panelden yapılamıyor)
      if (!uid) return json({ error: 'auth' }, 401)
      const a = await fetch('https://api.backblazeb2.com/b2api/v3/b2_authorize_account', {
        headers: { Authorization: 'Basic ' + btoa(`${keyId}:${appKey}`) },
      }).then((r) => r.json())
      const api = a?.apiInfo?.storageApi?.apiUrl
      if (!api) return json({ error: 'authorize', detail: a }, 500)
      const r = await fetch(`${api}/b2api/v3/b2_update_bucket`, {
        method: 'POST',
        headers: { Authorization: a.authorizationToken, 'content-type': 'application/json' },
        body: JSON.stringify({
          accountId: a.accountId,
          bucketId: BUCKET_ID,
          corsRules: [
            {
              corsRuleName: 'santiyepin',
              allowedOrigins: [...ORIGINS, 'http://localhost:4173', 'http://127.0.0.1:4173'],
              allowedHeaders: ['*'],
              allowedOperations: ['s3_get', 's3_head', 's3_put'],
              exposeHeaders: ['etag', 'content-length', 'content-type'],
              maxAgeSeconds: 3600,
            },
          ],
        }),
      }).then((x) => x.json())
      return json({ ok: !r.status, result: r.corsRules ?? r })
    }

    return json({ error: 'op' }, 400)
  } catch (e) {
    return json({ error: 'server', detail: String((e as Error)?.message ?? e) }, 500)
  }
})
