import { cleanupOutdatedCaches, createHandlerBoundToURL, precacheAndRoute } from 'workbox-precaching'
import { NavigationRoute, registerRoute } from 'workbox-routing'
import { clientsClaim } from 'workbox-core'
import { backgroundPush } from './sync'

/* Servis çalışanı: uygulamayı internetsiz açılabilir tutar ve (Android/Chrome'da) uygulama kapalıyken
   internet gelince bekleyen kayıtları buluta gönderir. */

type WaitEvent = Event & { tag?: string; waitUntil: (p: Promise<unknown>) => void }
const sw = self as unknown as {
  skipWaiting: () => Promise<void>
  addEventListener: (type: string, fn: (e: WaitEvent) => void) => void
}

void sw.skipWaiting()
clientsClaim()
// eslint-disable-next-line @typescript-eslint/no-explicit-any
precacheAndRoute((self as any).__WB_MANIFEST)
cleanupOutdatedCaches()
registerRoute(new NavigationRoute(createHandlerBoundToURL('index.html')))

const run = (e: WaitEvent) => {
  if (e.tag === 'sp-push') e.waitUntil(backgroundPush())
}
sw.addEventListener('sync', run)
sw.addEventListener('periodicsync', run)
