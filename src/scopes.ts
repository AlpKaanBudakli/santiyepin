import type { Role } from './sync'

/** Erişim izninde açılıp kapatılabilen bölümler (yapı ağacı izinli projede her zaman görünür) */
export type ModuleKey = 'plan' | 'test' | 'kayit' | 'dosya' | 'yapilacak' | 'taseron'
export const MODULES: { k: ModuleKey; label: string; sub: string }[] = [
  { k: 'plan', label: 'Planlar ve eksikler', sub: 'Paftalar, çizimler, eksikler ve fotoğrafları' },
  { k: 'test', label: 'Testler', sub: 'Test maddeleri ve onayları' },
  { k: 'kayit', label: 'Kayıtlar (ilerleme)', sub: 'Yüzde, sayı ve not kayıtları' },
  { k: 'dosya', label: 'Dosyalar', sub: 'Sözleşme, şartname ve diğer belgeler' },
  { k: 'yapilacak', label: 'Yapılacaklar', sub: 'İş listesi' },
  { k: 'taseron', label: 'Taşeronlar', sub: 'Firma adları ve telefonları' },
]
export const DEFAULT_MODULES: ModuleKey[] = ['plan', 'test', 'kayit']

export interface Scope {
  role: Role
  /** null = tüm projeler (ileride açılanlar dahil) */
  projects: string[] | null
  /** null = her şey (eski, sınırsız izin) */
  modules: string[] | null
  expires_at: string | null
}

export const ROLE_LABEL: Record<Role, string> = { izleyici: 'Sadece görüntüleme', duzenleyici: 'Düzenleme' }

export function scopeAllows(s: Scope | undefined, module?: ModuleKey | null, project?: string | null) {
  if (!s) return false
  if (s.expires_at && new Date(s.expires_at).getTime() <= Date.now()) return false
  if (project && s.projects && !s.projects.includes(project)) return false
  if (module && s.modules && !s.modules.includes(module)) return false
  return true
}

export function scopeSummary(s: Scope, projectName: (id: string) => string | undefined): string[] {
  const out: string[] = [ROLE_LABEL[s.role]]
  out.push(s.projects ? (s.projects.length === 1 ? (projectName(s.projects[0]) ?? '1 proje') : `${s.projects.length} proje`) : 'Tüm projeler')
  out.push(!s.modules ? 'Her şey' : s.modules.length === MODULES.length ? 'Tüm bölümler' : MODULES.filter((m) => s.modules!.includes(m.k)).map((m) => m.label.split(' (')[0]).join(', ') || 'Sadece yapı ağacı')
  if (s.expires_at) {
    const d = new Date(s.expires_at)
    out.push(d.getTime() <= Date.now() ? 'Süresi doldu' : `${d.toLocaleDateString('tr', { day: 'numeric', month: 'long' })} tarihine kadar`)
  } else out.push('Süresiz')
  return out
}
