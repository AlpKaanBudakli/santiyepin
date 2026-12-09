import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { registerSW } from 'virtual:pwa-register'
import './install' // kurulum penceresini erkenden yakala
import { App } from './App'
import { startSync } from './sync'
import { startBackClose } from './backClose'
import { initTheme } from './theme'
import './styles.css'

initTheme()
registerSW({ immediate: true })
startSync()
startBackClose()
// Tarayıcıdan, yer darlığında bile cihazdaki kayıtları (henüz gönderilmemiş eksikler, fotoğraflar) silmemesini iste
void navigator.storage?.persist?.().catch(() => undefined)
// Klavyede Esc (bilgisayar): önce açık olanı kapatır, kapatacak bir şey yoksa ekrandaki ← gibi geri gider
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape' || e.defaultPrevented) return
  // Açık menü kendi kapanır; tanıtım ve fotoğraf düzenleyici Esc'le kapanmaz/kendisi yönetir
  if (document.querySelector('.row-menu, .side-pop, [data-menu-open], .tour, .photo-editor')) return
  const lightbox = document.querySelector<HTMLElement>('.lightbox')
  if (lightbox) {
    e.preventDefault()
    lightbox.click()
    return
  }
  const backs = document.querySelectorAll<HTMLElement>('.sheet-back')
  const top = backs[backs.length - 1]
  if (top) {
    e.preventDefault()
    top.click()
    return
  }
  const a = document.activeElement as HTMLElement | null
  if (a && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName)) {
    a.blur()
    return
  }
  // Diğer dinleyiciler (hesap makinesi: temizle, plan: ekleme/çizim modundan çık) Esc'i kullanmadıysa geri git
  setTimeout(() => {
    if (e.defaultPrevented) return
    const back = [...document.querySelectorAll<HTMLElement>('[aria-label="Geri"]')].find((el) => el.offsetParent !== null)
    back?.click()
  }, 0)
})

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
