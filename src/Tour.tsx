import { useEffect, useRef, useState } from 'react'
import { Icon } from './Icon'

/*
 * 1 dakikalık kullanım videosu.
 * İlk girişten sonra bir kez kendiliğinden açılır ("Geç" ile kapanır),
 * sonra Daha fazla → "Nasıl kullanılır" ve giriş ekranındaki bağlantıdan tekrar izlenir.
 */

const SEEN = 'sp:tourSeen'
const SRC = `${import.meta.env.BASE_URL}tanitim.mp4`
const POSTER = `${import.meta.env.BASE_URL}tanitim.jpg`

export function openTour() {
  window.dispatchEvent(new Event('sp:tour'))
}

function seen() {
  try {
    return localStorage.getItem(SEEN) === '1'
  } catch {
    return true
  }
}

export function TourHost({ auto = false }: { auto?: boolean }) {
  const [open, setOpen] = useState(() => auto && !seen())
  useEffect(() => {
    const on = () => setOpen(true)
    window.addEventListener('sp:tour', on)
    return () => window.removeEventListener('sp:tour', on)
  }, [])
  if (!open) return null
  return (
    <Tour
      onClose={() => {
        try {
          localStorage.setItem(SEEN, '1')
        } catch {
          /* özel mod */
        }
        setOpen(false)
      }}
    />
  )
}

function Tour({ onClose }: { onClose: () => void }) {
  const ref = useRef<HTMLVideoElement>(null)
  const [ended, setEnded] = useState(false)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', k)
    document.body.style.overflow = 'hidden'
    return () => {
      window.removeEventListener('keydown', k)
      document.body.style.overflow = ''
    }
  }, [onClose])
  const again = () => {
    const v = ref.current
    if (!v) return
    v.currentTime = 0
    setEnded(false)
    void v.play().catch(() => undefined)
  }
  return (
    <div className="tour" role="dialog" aria-modal="true" aria-label="Nasıl kullanılır" data-testid="tour">
      <div className="tour-top">
        <span className="tour-title">
          <Icon name="play" size={18} /> Nasıl kullanılır
        </span>
        {!ended && !failed && (
          <button className="tour-skip" onClick={onClose} data-testid="tour-skip">
            Geç <span aria-hidden>✕</span>
          </button>
        )}
      </div>
      <div className="tour-stage">
        {failed ? (
          <div className="tour-fail">
            <p>Videoyu izlemek için internet gerekiyor.</p>
            <p className="muted small-text">Sonra Daha fazla → Nasıl kullanılır'dan izleyebilirsin.</p>
          </div>
        ) : (
          <video
            ref={ref}
            src={SRC}
            poster={POSTER}
            autoPlay
            muted
            playsInline
            controls
            preload="auto"
            onEnded={() => setEnded(true)}
            onPlay={() => setEnded(false)}
            onError={() => setFailed(true)}
            data-testid="tour-video"
          />
        )}
      </div>
      {/* Oynarken tek çıkış sağ üstteki "Geç"; bitince (ya da açılamazsa) alttaki "Başla" */}
      {(ended || failed) && (
        <div className="tour-actions">
          {ended && (
            <button className="btn" onClick={again}>
              Tekrar izle
            </button>
          )}
          <button className="btn primary" onClick={onClose} data-testid="tour-start">
            Başla
          </button>
        </div>
      )}
    </div>
  )
}
