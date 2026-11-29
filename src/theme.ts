import { useEffect, useState } from 'react'

/** Görünüm ayarları: her cihazda ayrı tutulur (telefonda güneş modu, bilgisayarda koyu tema olabilir). */
export type ThemeMode = 'sistem' | 'acik' | 'koyu' | 'gunes'
export interface Theme {
  mode: ThemeMode
  accent: string
  scale: number
}
export const DEFAULT_THEME: Theme = { mode: 'sistem', accent: '#c2410c', scale: 1 }
export const ACCENTS = ['#c2410c', '#d92d20', '#b45309', '#237a36', '#0e7490', '#1d4ed8', '#4f46e5', '#7c3aed', '#be185d', '#334155']
export const SCALES: { v: number; label: string }[] = [
  { v: 0.92, label: 'Küçük' },
  { v: 1, label: 'Normal' },
  { v: 1.12, label: 'Büyük' },
  { v: 1.25, label: 'Çok büyük' },
]

const KEY = 'sp:theme'
export function loadTheme(): Theme {
  try {
    const v = localStorage.getItem(KEY)
    return v ? { ...DEFAULT_THEME, ...(JSON.parse(v) as Partial<Theme>) } : DEFAULT_THEME
  } catch {
    return DEFAULT_THEME
  }
}

const dark = () => typeof matchMedia === 'function' && matchMedia('(prefers-color-scheme: dark)').matches
const resolve = (m: ThemeMode) => (m === 'sistem' ? (dark() ? 'dark' : 'light') : m === 'koyu' ? 'dark' : m === 'gunes' ? 'sun' : 'light')

export function applyTheme(t: Theme = loadTheme()) {
  const root = document.documentElement
  const r = resolve(t.mode)
  root.dataset.theme = r
  root.style.setProperty('--accent', /^#[0-9a-f]{6}$/i.test(t.accent) ? t.accent : DEFAULT_THEME.accent)
  root.style.setProperty('--text-scale', String(t.scale || 1))
  const meta = document.querySelector('meta[name="theme-color"]') ?? Object.assign(document.head.appendChild(document.createElement('meta')), { name: 'theme-color' })
  meta.setAttribute('content', r === 'dark' ? '#0b1017' : r === 'sun' ? '#000000' : '#1f2a37')
}

export function saveTheme(t: Theme) {
  try {
    localStorage.setItem(KEY, JSON.stringify(t))
  } catch {
    /* yok say */
  }
  applyTheme(t)
  window.dispatchEvent(new Event('santiye:theme'))
}

let started = false
export function initTheme() {
  applyTheme()
  if (started || typeof matchMedia !== 'function') return
  started = true
  matchMedia('(prefers-color-scheme: dark)').addEventListener?.('change', () => loadTheme().mode === 'sistem' && applyTheme())
}

export function useTheme(): [Theme, (p: Partial<Theme>) => void] {
  const [t, setT] = useState(loadTheme)
  useEffect(() => {
    const on = () => setT(loadTheme())
    window.addEventListener('santiye:theme', on)
    return () => window.removeEventListener('santiye:theme', on)
  }, [])
  return [t, (p) => saveTheme({ ...loadTheme(), ...p })]
}
