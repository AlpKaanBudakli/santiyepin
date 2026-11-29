import { useCallback, useEffect, useState } from 'react'
import { calc, CalcError, fmt, pretty, preview } from './calc'
import { loadPref, savePref } from './data'
import { Icon } from './Icon'
import { CloudButton } from './Shell'
import { BottomSheet } from './Files'

/** Geçmiş yalnızca bu cihazda, en fazla 50 işlem (buluta gitmez) */
interface Entry {
  expr: string
  result: number
  at: number
}
const MAX = 50
const KEY = 'calcHistory'

/** Ekranda eksi işareti: − (kopyalamada düz - kullanılır) */
const show = (x: number) => fmt(x).replace(/^-/, '−')
const isOp = (c: string | undefined) => !!c && '+-*/^'.includes(c)
const FN = ['asin', 'acos', 'atan', 'sqrt', 'sin', 'cos', 'tan', 'log', 'ln']
/** Sayı ya da kapanan bir şeyle mi bitiyor (ardından ², %, ) gelebilir) */
const endsValue = (e: string) => /([0-9.%)]|pi)$/.test(e)
/** Bir sayıyı ifadeye yazarken kullanılacak biçim (iç gösterim: nokta ondalık) */
const raw = (x: number) => String(x)

export function CalculatorScreen() {
  const [expr, setExpr] = useState('')
  const [done, setDone] = useState<number | null>(null)
  const [err, setErr] = useState('')
  const [hist, setHist] = useState<Entry[]>(() => loadPref<Entry[]>(KEY, []))
  const [showHist, setShowHist] = useState(false)
  const [copied, setCopied] = useState(false)
  const [sci, setSciState] = useState<boolean>(() => loadPref('calcSci', false))
  const setSci = (v: boolean) => (setSciState(v), savePref('calcSci', v))

  const live = done === null ? preview(expr) : done

  const input = useCallback(
    (k: string) => {
      setErr('')
      setCopied(false)
      // "=" sonrası: rakam yazılırsa yeni işlem, işleç yazılırsa sonuçla devam
      const fresh = /^[0-9.]$/.test(k) || k === '(' || k === 'pi' || FN.includes(k)
      const start = done !== null ? (fresh ? '' : raw(done)) : expr
      setDone(null)
      setExpr(next(start, k))
    },
    [done, expr],
  )
  function next(e: string, k: string): string {
        const last = e[e.length - 1]
        const open = (e.match(/\(/g) ?? []).length - (e.match(/\)/g) ?? []).length
        if (FN.includes(k)) return e + k + '('
        if (k === '(') return e + '('
        if (k === ')') return open > 0 && endsValue(e) ? e + ')' : e
        if (k === 'pi') return e + 'pi'
        if (k === 'x2') return endsValue(e) ? e + '^2' : e
        if (k === 'inv') return e ? `1/(${e})` : e
        if (k === '^') return endsValue(e) ? e + '^' : e
        if (/[0-9]/.test(k)) return e === '0' ? k : e + k
        if (k === '.') {
          const num = e.split(/[^0-9.]/).pop() ?? ''
          if (num.includes('.')) return e
          return e + (num === '' ? '0.' : '.')
        }
        if (isOp(k)) {
          if (e === '') return k === '-' ? '-' : e
          if (isOp(last)) {
            // 5×− (negatif sayı) olabilir; diğer durumda işleci değiştir
            if (k === '-' && (last === '*' || last === '/')) return e + k
            const trimmed = e.replace(/[+\-*/]+$/, '')
            return trimmed === '' ? e : trimmed + k
          }
          return e + k
        }
        if (k === '%') return endsValue(e) && last !== '%' ? e + '%' : e
        if (k === '±') {
          const m = e.match(/(^|[+\-*/])(-?)(\d*\.?\d*%?)$/)
          if (!m || m[3] === '') return e
          const head = e.slice(0, e.length - m[0].length) + m[1]
          // "5-3" → "5--3" yerine "5+3"
          if (m[1] === '-' && m[2] === '') return e.slice(0, e.length - m[0].length) + '+' + m[3]
          if (m[1] === '+' && m[2] === '') return e.slice(0, e.length - m[0].length) + '-' + m[3]
          return head + (m[2] ? '' : '-') + m[3]
        }
        return e
  }

  const back = useCallback(() => {
    setErr('')
    if (done !== null) {
      setDone(null)
      return
    }
    setExpr((e) => {
      // fonksiyonu ve π'yi tek seferde sil
      const fn = FN.find((f) => e.endsWith(f + '('))
      if (fn) return e.slice(0, -(fn.length + 1))
      if (e.endsWith('pi')) return e.slice(0, -2)
      return e.slice(0, -1)
    })
  }, [done])

  const clear = useCallback(() => {
    setExpr('')
    setDone(null)
    setErr('')
  }, [])

  const equals = useCallback(() => {
    if (!expr || done !== null) return
    try {
      let e = expr.replace(/[+\-*/^(]+$/, '')
      const open = (e.match(/\(/g) ?? []).length - (e.match(/\)/g) ?? []).length
      if (open > 0) e += ')'.repeat(open)
      const r = calc(e)
      setExpr(e)
      setDone(r)
      if (/[+\-*/%^(a-z]/.test(e.replace(/^-/, ''))) {
        const next = [{ expr: e, result: r, at: Date.now() }, ...hist].slice(0, MAX)
        setHist(next)
        savePref(KEY, next)
      }
    } catch (e) {
      setErr(e instanceof CalcError ? e.message : 'Hatalı işlem')
    }
  }, [expr, done, hist])

  // Klavye (masaüstü)
  useEffect(() => {
    const on = (ev: KeyboardEvent) => {
      if (ev.ctrlKey || ev.metaKey || ev.altKey) return
      const t = ev.target as HTMLElement
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA')) return
      const k = ev.key
      if (/^[0-9]$/.test(k)) input(k)
      else if (k === ',' || k === '.') input('.')
      else if (k === '+' || k === '-' || k === '*' || k === '/') input(k)
      else if (k === 'x' || k === 'X') input('*')
      else if (k === '%') input('%')
      else if (k === '(' || k === ')' || k === '^') input(k)
      else if (k === 'Enter' || k === '=') equals()
      else if (k === 'Backspace') back()
      else if (k === 'Escape' || k === 'Delete') clear()
      else return
      ev.preventDefault()
    }
    window.addEventListener('keydown', on)
    return () => window.removeEventListener('keydown', on)
  }, [input, equals, back, clear])

  const reuse = (h: Entry) => {
    setExpr(raw(h.result))
    setDone(null)
    setErr('')
    setShowHist(false)
  }
  const copy = async () => {
    if (live === null) return
    try {
      await navigator.clipboard.writeText(fmt(live))
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1500)
    } catch {
      /* pano izni yok */
    }
  }

  const keys: { k: string; label: React.ReactNode; cls?: string; aria?: string }[] = [
    { k: 'C', label: 'C', cls: 'fn', aria: 'Temizle' },
    { k: '⌫', label: '⌫', cls: 'fn', aria: 'Sil' },
    { k: '%', label: '%', cls: 'fn' },
    { k: '/', label: '÷', cls: 'op', aria: 'Böl' },
    { k: '7', label: '7' },
    { k: '8', label: '8' },
    { k: '9', label: '9' },
    { k: '*', label: '×', cls: 'op', aria: 'Çarp' },
    { k: '4', label: '4' },
    { k: '5', label: '5' },
    { k: '6', label: '6' },
    { k: '-', label: '−', cls: 'op', aria: 'Çıkar' },
    { k: '1', label: '1' },
    { k: '2', label: '2' },
    { k: '3', label: '3' },
    { k: '+', label: '+', cls: 'op', aria: 'Topla' },
    { k: '±', label: '±', aria: 'İşaret değiştir' },
    { k: '0', label: '0' },
    { k: '.', label: ',', aria: 'Virgül' },
    { k: '=', label: '=', cls: 'eq', aria: 'Eşittir' },
  ]
  const sciKeys: { k: string; label: React.ReactNode; aria: string }[] = [
    { k: '(', label: '(', aria: 'Parantez aç' },
    { k: ')', label: ')', aria: 'Parantez kapat' },
    { k: 'sqrt', label: '√', aria: 'Karekök' },
    { k: 'x2', label: 'x²', aria: 'Kare' },
    { k: '^', label: 'xʸ', aria: 'Üs' },
    { k: 'sin', label: 'sin', aria: 'Sinüs (derece)' },
    { k: 'cos', label: 'cos', aria: 'Kosinüs (derece)' },
    { k: 'tan', label: 'tan', aria: 'Tanjant (derece)' },
    { k: 'pi', label: 'π', aria: 'Pi' },
    { k: 'inv', label: '1/x', aria: 'Bir bölü' },
    { k: 'asin', label: 'sin⁻¹', aria: 'Ters sinüs' },
    { k: 'acos', label: 'cos⁻¹', aria: 'Ters kosinüs' },
    { k: 'atan', label: 'tan⁻¹', aria: 'Ters tanjant' },
    { k: 'log', label: 'log', aria: 'Logaritma (10 tabanı)' },
    { k: 'ln', label: 'ln', aria: 'Doğal logaritma' },
  ]
  const press = (k: string) => (k === 'C' ? clear() : k === '⌫' ? back() : k === '=' ? equals() : input(k))

  const history = (
    <section className="calc-hist" data-testid="calc-hist">
      <div className="section-head">
        <h4 className="section-label">GEÇMİŞ</h4>
        {hist.length > 0 && (
          <button
            className="link-btn small"
            onClick={() => {
              setHist([])
              savePref(KEY, [])
            }}
            data-testid="calc-clear-hist"
          >
            Temizle
          </button>
        )}
      </div>
      {hist.length === 0 ? (
        <p className="muted small-text">Henüz işlem yok. Son 50 işlem yalnızca bu cihazda tutulur.</p>
      ) : (
        <ul className="calc-hist-list">
          {hist.map((h, i) => (
            <li key={h.at + '-' + i}>
              <button onClick={() => reuse(h)} title="Bu sonuçla devam et" data-testid="calc-hist-row">
                <small className="muted">{pretty(h.expr)} =</small>
                <b>{show(h.result)}</b>
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  )

  return (
    <div className="page calc-page" data-testid="calc-screen">
      <header className="topbar">
        <a className="icon-btn" href="#/m" aria-label="Geri">
          ←
        </a>
        <div className="top-title">
          <strong>Hesap makinesi</strong>
        </div>
        <button className={`icon-btn calc-hist-btn${showHist ? ' on' : ''}`} onClick={() => setShowHist((v) => !v)} aria-label="Geçmiş" aria-pressed={showHist} data-testid="calc-hist-toggle">
          <Icon name="clock" size={22} />
        </button>
        <CloudButton />
      </header>
      <main className="calc-main">
        <div className="calc-left">
          <div className="calc-display" data-testid="calc-display">
            <div className="calc-expr" data-testid="calc-expr">
              {done !== null ? `${pretty(expr)} =` : pretty(expr) || ' '}
            </div>
            <div className={`calc-result${done !== null ? ' final' : ''}${err ? ' err' : ''}`} data-testid="calc-result">
              {err ? err : live === null ? (expr ? '…' : '0') : show(live)}
            </div>
            {live !== null && !err && (
              <button className="calc-copy" onClick={() => void copy()} aria-label="Sonucu kopyala">
                {copied ? 'Kopyalandı' : 'Kopyala'}
              </button>
            )}
          </div>
          {showHist && (
            <div className="calc-hist-mobile">
              <BottomSheet title="İşlem geçmişi" onClose={() => setShowHist(false)} testid="calc-hist-sheet">
                {history}
              </BottomSheet>
            </div>
          )}
          <div className="calc-sci-bar">
            <button className={`chip${sci ? ' on' : ''}`} onClick={() => setSci(!sci)} aria-pressed={sci} data-testid="calc-fx">
              fx {sci ? '▾' : '▸'}
            </button>
            {sci && <small className="muted">Açılar derece</small>}
          </div>
          {sci && (
            <div className="calc-sci" role="group" aria-label="Bilimsel tuşlar" data-testid="calc-sci">
              {sciKeys.map((x) => (
                <button key={x.k} className="ck sci" onClick={() => press(x.k)} aria-label={x.aria} data-testid={`ck-${x.k}`}>
                  {x.label}
                </button>
              ))}
            </div>
          )}
          <div className={`calc-keys${sci ? ' compact' : ''}`} role="group" aria-label="Tuşlar">
            {keys.map((x) => (
              <button key={x.k} className={`ck${x.cls ? ' ' + x.cls : ''}`} onClick={() => press(x.k)} aria-label={x.aria} data-testid={`ck-${x.k}`}>
                {x.label}
              </button>
            ))}
          </div>
        </div>
        <aside className="calc-side">{history}</aside>
      </main>
    </div>
  )
}
