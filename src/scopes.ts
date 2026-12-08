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

/** Düzenleme izni verilebilen bölümler: yukarıdakiler + yapı ağacı (bölüm ekleme, adlandırma) */
export type EditKey = ModuleKey | 'yapi'
export const EDIT_ROWS: { k: EditKey; label: string; sub: string }[] = [{ k: 'yapi', label: 'Yapı ağacı', sub: 'Blok, kat, daire; bölüm ekleme ve adlandırma' }, ...MODULES]
/** Bir bölüm için seviye: görmez / görür / düzenler */
export type Level = 'yok' | 'gor' | 'duzenle'

export interface Scope {
  role: Role
  /** null = tüm projeler (ileride açılanlar dahil) */
  projects: string[] | null
  /** null = her şey (eski, sınırsız izin) */
  modules: string[] | null
  /** Düzenleyebildiği bölümler. null = eski izin: rol belirler */
  edit_modules?: string[] | null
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

/** Bu sınırla bu bölümü (projede) düzenleyebilir mi? module boş = yapı ağacı */
export function scopeEdits(s: Scope | undefined, module?: ModuleKey | null, project?: string | null) {
  if (!s || !scopeAllows(s, module, project)) return false
  if (s.edit_modules == null) return s.role === 'duzenleyici'
  return s.edit_modules.includes(module ?? 'yapi')
}

/** İzin kaydından her bölümün seviyesi */
export function levelsOf(s: Pick<Scope, 'role' | 'modules' | 'edit_modules'>): Record<EditKey, Level> {
  const out = {} as Record<EditKey, Level>
  for (const r of EDIT_ROWS) {
    const sees = r.k === 'yapi' || !s.modules || s.modules.includes(r.k)
    const edits = s.edit_modules == null ? s.role === 'duzenleyici' && sees : s.edit_modules.includes(r.k)
    out[r.k] = edits ? 'duzenle' : sees ? 'gor' : 'yok'
  }
  return out
}
/** Seviyelerden izin kaydı alanları */
export function scopeFromLevels(lv: Record<EditKey, Level>): { role: Role; modules: string[]; edit_modules: string[] } {
  const modules = MODULES.filter((m) => lv[m.k] !== 'yok').map((m) => m.k)
  const edit_modules = EDIT_ROWS.filter((r) => lv[r.k] === 'duzenle').map((r) => r.k)
  return { role: edit_modules.length ? 'duzenleyici' : 'izleyici', modules, edit_modules }
}

export function scopeSummary(s: Scope, projectName: (id: string) => string | undefined): string[] {
  const lv = levelsOf(s)
  const name = (k: EditKey) => EDIT_ROWS.find((r) => r.k === k)!.label.split(' (')[0]
  const edits = EDIT_ROWS.filter((r) => lv[r.k] === 'duzenle').map((r) => r.k)
  const views = EDIT_ROWS.filter((r) => lv[r.k] === 'gor' && r.k !== 'yapi').map((r) => r.k)
  const out: string[] = []
  if (edits.length === EDIT_ROWS.length) out.push('Tam erişim')
  else if (!edits.length && views.length === MODULES.length) out.push('Her şeyi görür')
  else {
    if (edits.length) out.push('Düzenler: ' + edits.map(name).join(', '))
    if (views.length) out.push('Görür: ' + views.map(name).join(', '))
    if (!edits.length && !views.length) out.push('Sadece yapı ağacı')
  }
  out.push(s.projects ? (s.projects.length === 1 ? (projectName(s.projects[0]) ?? '1 proje') : `${s.projects.length} proje`) : 'Tüm projeler')
  if (s.expires_at) {
    const d = new Date(s.expires_at)
    out.push(d.getTime() <= Date.now() ? 'Süresi doldu' : `${d.toLocaleDateString('tr', { day: 'numeric', month: 'long' })} tarihine kadar`)
  } else out.push('Süresiz')
  return out
}
