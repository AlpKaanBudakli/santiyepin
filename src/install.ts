import { useSyncExternalStore } from 'react'

/*
 * "Ana ekrana ekle / Uygulamayı yükle".
 * Chrome, Edge, Samsung İnternet: tarayıcının kendi kurulum penceresi (beforeinstallprompt).
 * iPhone/iPad: bu pencere yok; Safari'de Paylaş → Ana Ekrana Ekle adımları gösterilir.
 * Uygulama zaten kurulu açıldıysa düğmeler hiç görünmez.
 */

interface PromptEvent extends Event {
  prompt: () => Promise<void>
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>
}

export type InstallMode = 'prompt' | 'ios' | 'ios-other' | 'manual' | null

let deferred: PromptEvent | null = null
let installedNow = false
const subs = new Set<() => void>()
const emit = () => subs.forEach((f) => f())

const ua = typeof navigator !== 'undefined' ? navigator.userAgent : ''
// iPadOS kendini Mac gibi tanıtır; dokunmatik Mac yok
const isIOS = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && typeof navigator !== 'undefined' && navigator.maxTouchPoints > 1)
const isIOSSafari = isIOS && !/CriOS|FxiOS|EdgiOS|OPiOS|GSA|Instagram|FBAN|FBAV|WhatsApp/.test(ua)

export function isStandalone() {
  if (typeof window === 'undefined') return false
  return window.matchMedia?.('(display-mode: standalone)').matches || window.matchMedia?.('(display-mode: window-controls-overlay)').matches || (navigator as Navigator & { standalone?: boolean }).standalone === true
}

if (typeof window !== 'undefined') {
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault() // kendi düğmemizle soracağız
    deferred = e as PromptEvent
    emit()
  })
  window.addEventListener('appinstalled', () => {
    deferred = null
    installedNow = true
    emit()
  })
}

function mode(): InstallMode {
  if (installedNow || isStandalone()) return null
  if (deferred) return 'prompt'
  if (isIOS) return isIOSSafari ? 'ios' : 'ios-other'
  return 'manual'
}

export function useInstall(): InstallMode {
  return useSyncExternalStore(
    (f) => {
      subs.add(f)
      return () => subs.delete(f)
    },
    mode,
    () => null,
  )
}

/** Tarayıcının kurulum penceresini açar. true: kuruldu */
export async function promptInstall(): Promise<boolean> {
  if (!deferred) return false
  const e = deferred
  deferred = null
  await e.prompt()
  const r = await e.userChoice.catch(() => ({ outcome: 'dismissed' as const }))
  if (r.outcome === 'accepted') installedNow = true
  emit()
  return r.outcome === 'accepted'
}

export const isPhone = isIOS || /Android/.test(ua)
