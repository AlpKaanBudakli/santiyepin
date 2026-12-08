import { useEffect, type RefObject } from 'react'

/**
 * Açılır menüleri dışarıya dokununca ya da Esc'e basınca kapatır.
 * Menüyü açan düğmelere `data-menu-toggle` verilir: onlara dokunmak "dışarı" sayılmaz (düğme kendi açıp kapatır).
 */
export function useDismiss(ref: RefObject<HTMLElement | null>, open: boolean, onClose: () => void) {
  useEffect(() => {
    if (!open) return
    const down = (e: PointerEvent) => {
      const t = e.target as Node
      if (ref.current?.contains(t) || (t instanceof Element && t.closest('[data-menu-toggle]'))) return
      onClose()
    }
    const key = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    // açan dokunuş bu dinleyiciyi tetiklemesin
    const id = window.setTimeout(() => {
      document.addEventListener('pointerdown', down, true)
      document.addEventListener('keydown', key)
    }, 0)
    return () => {
      window.clearTimeout(id)
      document.removeEventListener('pointerdown', down, true)
      document.removeEventListener('keydown', key)
    }
  }, [open, onClose, ref])
}
