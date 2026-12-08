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
// Klavyede Esc: en üstteki alttan açılan pencereyi kapat (boşluğa dokunmakla aynı)
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape' || e.defaultPrevented) return
  if (document.querySelector('.row-menu, .side-pop, [data-menu-open]')) return // önce açık menü kapansın
  const backs = document.querySelectorAll<HTMLElement>('.sheet-back')
  const top = backs[backs.length - 1]
  if (top) {
    e.preventDefault()
    top.click()
  }
})

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
