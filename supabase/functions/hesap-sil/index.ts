// ŞantiyePin · Hesap silme
// Yalnızca, e-postasına gelen tek kullanımlık kodu son 15 dakika içinde doğrulamış kişi kendi hesabını silebilir.
// Silinenler: kişinin kendi projeleri ve içindeki her şey (veritabanında profil silinince zincirleme),
// kendi Backblaze ve eski depo dosyaları, verdiği/aldığı erişimler, taşeron linkleri, hesabın kendisi.
// Silinmeyenler: başkasının projesinde eklediği/düzenlediği her şey. O kayıtlar ve dosyalar proje sahibine
// aittir (owner_id = proje sahibi; dosya yolu "<proje sahibi>/…") ve yerinde kalır.
import { createClient } from 'npm:@supabase/supabase-js@2'
import { AwsClient } from 'npm:aws4fetch@1.0.20'

const BUCKET = 'santiyepin-92d4125b'
const REGION = 'eu-central-003'
const HOST = `https://s3.${REGION}.backblazeb2.com`
const ORIGINS = ['https://alpkaanbudakli.github.io']
const OTP_MAX_AGE = 15 * 60 // sn

function cors(origin: string) {
  const ok = ORIGINS.includes(origin) || /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)
  return {
    'Access-Control-Allow-Origin': ok ? origin : ORIGINS[0],
    'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    Vary: 'Origin',
  }
}

// Oturum anahtarının içindeki giriş yöntemleri (amr): e-posta koduyla doğrulandıysa {method:'otp', timestamp}
function otpAge(jwt: string): number | null {
  try {
    const p = JSON.parse(atob(jwt.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')))
    const amr = (p.amr ?? []) as { method: string; timestamp: number }[]
    const otp = amr.filter((a) => a.method === 'otp' || a.method === 'magiclink').map((a) => a.timestamp)
    if (!otp.length) return null
    return Math.floor(Date.now() / 1000) - Math.max(...otp)
  } catch {
    return null
  }
}

Deno.serve(async (req) => {
  const h = cors(req.headers.get('origin') ?? '')
  const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { ...h, 'content-type': 'application/json' } })
  if (req.method === 'OPTIONS') return new Response('ok', { headers: h })
  if (req.method !== 'POST') return json({ error: 'method' }, 405)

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
  const admin = createClient(Deno.env.get('SUPABASE_URL')!, SECRET, { auth: { persistSession: false } })

  const auth = req.headers.get('authorization') ?? ''
  if (!auth.startsWith('Bearer ')) return json({ error: 'auth' }, 401)
  const jwt = auth.slice(7)
  const { data: u } = await admin.auth.getUser(jwt)
  const uid = u.user?.id
  if (!uid) return json({ error: 'auth' }, 401)

  let body: Record<string, unknown> = {}
  try {
    body = await req.json()
  } catch {
    /* boş */
  }

  // Ön bilgi: silinecek/etkilenecek şeylerin sayısı (onay ekranında gösterilir)
  if (body.op === 'info') {
    const [projects, viewers] = await Promise.all([
      admin.from('units').select('id', { count: 'exact', head: true }).eq('owner_id', uid).is('parent_id', null).is('deleted_at', null),
      admin.from('access_grants').select('id', { count: 'exact', head: true }).eq('owner_id', uid).eq('status', 'onaylandi'),
    ])
    return json({ projects: projects.count ?? 0, viewers: viewers.count ?? 0 })
  }

  if (body.op !== 'delete') return json({ error: 'op' }, 400)
  const age = otpAge(jwt)
  if (age == null || age > OTP_MAX_AGE) return json({ error: 'otp' }, 403)

  try {
    // 1) Kişinin Backblaze dosyaları (yolları kendi kimliğiyle başlar)
    const keyId = Deno.env.get('B2_KEY_ID')?.trim()
    const appKey = Deno.env.get('B2_APP_KEY')?.trim()
    const { data: objs } = await admin.from('b2_objects').select('path').eq('owner_id', uid)
    const paths = (objs ?? []).map((o: { path: string }) => o.path)
    if (paths.length && keyId && appKey) {
      const aws = new AwsClient({ accessKeyId: keyId, secretAccessKey: appKey, service: 's3', region: REGION })
      for (let i = 0; i < paths.length; i += 8) {
        await Promise.all(paths.slice(i, i + 8).map((p) => aws.fetch(`${HOST}/${BUCKET}/${p}`, { method: 'DELETE' }).catch(() => undefined)))
      }
    }
    await admin.from('b2_objects').delete().eq('owner_id', uid)

    // 2) Eski Supabase deposundaki kendi klasörü
    for (const b of ['sheets', 'photos', 'docs']) {
      for (let round = 0; round < 50; round++) {
        const { data: list } = await admin.storage.from(b).list(uid, { limit: 1000 })
        if (!list?.length) break
        await admin.storage.from(b).remove(list.map((f) => `${uid}/${f.name}`))
      }
    }

    // 3) Hesap: profil zincirleme silinir → kendi projeleri, kayıtları, linkleri, erişimleri
    const { error } = await admin.auth.admin.deleteUser(uid)
    if (error) return json({ error: 'delete', detail: error.message }, 500)
    return json({ ok: true, files: paths.length })
  } catch (e) {
    return json({ error: 'server', detail: String((e as Error)?.message ?? e) }, 500)
  }
})
