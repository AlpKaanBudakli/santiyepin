import { supabase } from './sync'

export interface ShareLink {
  id: string
  token: string
  project_id: string
  sub_id: string
  allow_done: boolean
  expires_at: string | null
  revoked_at: string | null
  created_at: string
}

/** Tahmin edilemez link anahtarı (24 rastgele bayt) */
export function newToken(): string {
  const b = new Uint8Array(24)
  crypto.getRandomValues(b)
  return btoa(String.fromCharCode(...b))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '')
}

export const linkUrl = (token: string) => `${location.origin}${location.pathname}#/l/${token}`

const friendly = (m: string) =>
  /share_links|Could not find the table|PGRST205/i.test(m)
    ? 'Bulut veritabanının güncellenmesi gerekiyor (göç 005).'
    : /foreign key|violates/i.test(m)
      ? 'Bu proje ya da taşeron henüz buluta gönderilmemiş. İnternete bağlanıp eşitlemenin bitmesini bekle.'
      : /fetch|network/i.test(m)
        ? 'İnternet bağlantısı gerekiyor.'
        : m

export async function listLinks(): Promise<ShareLink[]> {
  const { data, error } = await supabase.from('share_links').select('*').is('revoked_at', null).order('created_at', { ascending: false })
  if (error) throw new Error(friendly(error.message))
  return (data ?? []) as ShareLink[]
}

export async function createLink(projectId: string, subId: string): Promise<ShareLink> {
  const { data, error } = await supabase.from('share_links').insert({ token: newToken(), project_id: projectId, sub_id: subId }).select('*').single()
  if (error) throw new Error(friendly(error.message))
  return data as ShareLink
}

export async function revokeLink(id: string) {
  const { error } = await supabase.from('share_links').update({ revoked_at: new Date().toISOString() }).eq('id', id)
  if (error) throw new Error(friendly(error.message))
}

/** Türkiye cep numarasını WhatsApp biçimine çevirir: 0532… -> 90532… */
export function waNumber(phone: string | null | undefined): string | null {
  if (!phone) return null
  let d = phone.replace(/\D/g, '')
  if (d.startsWith('00')) d = d.slice(2)
  if (d.startsWith('0')) d = '90' + d.slice(1)
  if (d.length === 10 && d.startsWith('5')) d = '90' + d
  return d.length >= 11 ? d : null
}

export async function sendLink(url: string, subName: string, projectName: string, phone?: string | null) {
  const text = `Merhaba ${subName}, ${projectName} projesindeki eksiklerin listesi aşağıdaki linkte. İşi bitirdiğinde ilgili eksikte "Yaptım" deyip fotoğraf ekleyebilirsin:\n${url}`
  const wa = waNumber(phone)
  if (wa) {
    window.open(`https://wa.me/${wa}?text=${encodeURIComponent(text)}`, '_blank')
    return 'wa'
  }
  const nav = navigator as Navigator & { share?: (d: ShareData) => Promise<void> }
  if (nav.share) {
    try {
      await nav.share({ title: 'Eksik listesi', text, url })
      return 'shared'
    } catch {
      /* iptal */
    }
  }
  try {
    await navigator.clipboard.writeText(url)
    return 'copied'
  } catch {
    return 'none'
  }
}
