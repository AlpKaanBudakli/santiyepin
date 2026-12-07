import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { registerSW } from 'virtual:pwa-register'
import './install' // kurulum penceresini erkenden yakala
import { App } from './App'
import { startSync } from './sync'
import { initTheme } from './theme'
import './styles.css'

initTheme()
registerSW({ immediate: true })
startSync()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
