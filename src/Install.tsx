import { useState } from 'react'
import { BottomSheet } from './Files'
import { Icon } from './Icon'
import { iosMajor, isPhone, promptInstall, useInstall, type InstallMode } from './install'

export const installLabel = isPhone ? 'Ana ekrana ekle' : 'Bilgisayara yükle'

/** Düğmeye basınca: tarayıcı destekliyorsa kurulum penceresi, desteklemiyorsa adım adım anlatım */
export function useInstallAction() {
  const mode = useInstall()
  const [sheet, setSheet] = useState<InstallMode>(null)
  const run = async () => {
    if (mode === 'prompt') {
      await promptInstall()
      return
    }
    setSheet(mode)
  }
  const ui = sheet ? <InstallSheet mode={sheet} onClose={() => setSheet(null)} /> : null
  return { mode, run, ui }
}

/** Ana sayfanın üstünde, kapatılabilir küçük şerit */
export function InstallBanner() {
  const { mode, run, ui } = useInstallAction()
  // ✕ yalnızca bu açılış için gizler; uygulama kurulana kadar her açılışta yeniden çıkar
  const [hidden, setHidden] = useState(() => {
    try {
      return sessionStorage.getItem('sp:installHide') === '1'
    } catch {
      return false
    }
  })
  if (!mode || hidden) return ui
  return (
    <>
      <div className="install-banner" data-testid="install-banner">
        <span className="install-ic">
          <Icon name="download" size={18} />
        </span>
        <span className="grow">
          <b>{installLabel}</b>
          <small>Uygulama gibi açılır, internetsiz de çalışır</small>
        </span>
        <button className="btn small primary" onClick={() => void run()} data-testid="install-btn">
          Yükle
        </button>
        <button
          className="icon-btn"
          aria-label="Şimdilik gizle"
          onClick={() => {
            try {
              sessionStorage.setItem('sp:installHide', '1')
            } catch {
              /* özel mod */
            }
            setHidden(true)
          }}
          data-testid="install-hide"
        >
          ✕
        </button>
      </div>
      {ui}
    </>
  )
}

function ShareGlyph() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M12 3v12M8 7l4-4 4 4M6 11H5a1 1 0 00-1 1v8a1 1 0 001 1h14a1 1 0 001-1v-8a1 1 0 00-1-1h-1" />
    </svg>
  )
}

export function InstallSheet({ mode, onClose }: { mode: InstallMode; onClose: () => void }) {
  const [copied, setCopied] = useState(false)
  const url = location.origin + location.pathname
  return (
    <BottomSheet title={installLabel} onClose={onClose} testid="install-sheet">
      {mode === 'ios' && (
        <>
          <ol className="install-steps">
            {iosMajor >= 26 || iosMajor === 0 ? (
              <>
                <li>
                  Safari'nin altındaki <b className="kbd">⋯</b> (üç nokta) düğmesine dokun.
                </li>
                <li>
                  Açılan menüde <b className="kbd"><ShareGlyph /> Paylaş</b>'a dokun.
                </li>
              </>
            ) : (
              <li>
                Safari'nin altındaki <b className="kbd"><ShareGlyph /> Paylaş</b> düğmesine dokun.
              </li>
            )}
            <li>
              Listeyi aşağı kaydır, <b>“Ana Ekrana Ekle”</b>yi seç. Yoksa en alttaki “Eylemleri Düzenle”den ekleyebilirsin.
            </li>
            <li>
              “Web uygulaması olarak aç” açık kalsın, sağ üstteki <b>Ekle</b>'ye dokun.
            </li>
          </ol>
          <p className="muted small-text">iPhone, uygulamaları tek dokunuşla kurmaya izin vermiyor; bu adımlar bir kez yapılır. Ana ekrandaki simgeden açınca bir kez daha giriş yapman gerekebilir.</p>
          <div className="install-arrow" aria-hidden>
            ↓
          </div>
        </>
      )}
      {mode === 'ios-other' && (
        <>
          <p>iPhone'da ana ekrana ekleme yalnızca <b>Safari</b>'de yapılabiliyor.</p>
          <ol className="install-steps">
            <li>Aşağıdan bağlantıyı kopyala.</li>
            <li>Safari'yi aç, adres çubuğuna yapıştır.</li>
            <li>
              <b className="kbd">⋯</b> → <b className="kbd"><ShareGlyph /> Paylaş</b> → <b>“Ana Ekrana Ekle”</b>.
            </li>
          </ol>
          <button
            className="btn wide"
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(url)
                setCopied(true)
              } catch {
                /* izin yok */
              }
            }}
          >
            {copied ? 'Kopyalandı ✓' : 'Bağlantıyı kopyala'}
          </button>
        </>
      )}
      {mode === 'manual' &&
        (isPhone ? (
          <ol className="install-steps">
            <li>
              Tarayıcının <b className="kbd">⋮</b> menüsünü aç (sağ üstte).
            </li>
            <li>
              <b>“Uygulamayı yükle”</b> ya da <b>“Ana ekrana ekle”</b>yi seç.
            </li>
            <li>Çıkmıyorsa sayfayı Chrome'da aç; en kolay orada.</li>
          </ol>
        ) : (
          <ol className="install-steps">
            <li>
              <b>Chrome / Edge:</b> adres çubuğunun sağındaki <b className="kbd">⊕ Yükle</b> simgesine tıkla ya da menüden “Uygulamayı yükle”yi seç.
            </li>
            <li>
              <b>Mac'te Safari:</b> Dosya menüsü → <b>“Dock'a Ekle”</b>.
            </li>
            <li>Kurunca masaüstünden / Başlat menüsünden ayrı bir pencere olarak açılır.</li>
          </ol>
        ))}
      <button className="btn primary wide" onClick={onClose}>
        Tamam
      </button>
    </BottomSheet>
  )
}
