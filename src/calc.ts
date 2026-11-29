/* Hesap makinesi çekirdeği: eval kullanmaz; kendi ayrıştırıcısı vardır.
   İç gösterim: ASCII (+ - * / ^ . %), fonksiyonlar sqrt sin cos tan log ln, sabitler pi e.
   Açılar derecedir (şantiyede eğim/açı hesabı için). */

type Tok = { t: 'num'; v: number } | { t: 'op'; v: string } | { t: 'fn'; v: string } | { t: 'const'; v: string } | { t: '(' } | { t: ')' }

const FNS = ['sqrt', 'sin', 'cos', 'tan', 'asin', 'acos', 'atan', 'log', 'ln', 'abs']

export class CalcError extends Error {}

export function tokenize(src: string): Tok[] {
  const s = src.replace(/\s+/g, '').replace(/,/g, '.').replace(/×/g, '*').replace(/÷/g, '/').replace(/−/g, '-').replace(/π/g, 'pi').replace(/√/g, 'sqrt')
  const out: Tok[] = []
  let i = 0
  while (i < s.length) {
    const c = s[i]
    if (/[0-9.]/.test(c)) {
      let j = i
      while (j < s.length && /[0-9.]/.test(s[j])) j++
      // bilimsel gösterim: 1.2e5
      if (s[j] === 'e' && /[0-9+-]/.test(s[j + 1] ?? '') && !/[a-z]/.test(s[j + 2] ?? '')) {
        j++
        if (/[+-]/.test(s[j])) j++
        while (j < s.length && /[0-9]/.test(s[j])) j++
      }
      const txt = s.slice(i, j)
      if ((txt.match(/\./g) ?? []).length > 1) throw new CalcError('Sayıda birden fazla virgül var')
      out.push({ t: 'num', v: txt === '.' ? 0 : parseFloat(txt) })
      i = j
      continue
    }
    if (/[a-z]/.test(c)) {
      let j = i
      while (j < s.length && /[a-z]/.test(s[j])) j++
      const w = s.slice(i, j)
      if (FNS.includes(w)) out.push({ t: 'fn', v: w })
      else if (w === 'pi' || w === 'e') out.push({ t: 'const', v: w })
      else throw new CalcError(`Bilinmeyen: ${w}`)
      i = j
      continue
    }
    if ('+-*/^%'.includes(c)) out.push({ t: 'op', v: c })
    else if (c === '(') out.push({ t: '(' })
    else if (c === ')') out.push({ t: ')' })
    else if (c === '²') {
      out.push({ t: 'op', v: '^' })
      out.push({ t: 'num', v: 2 })
    } else throw new CalcError(`Geçersiz karakter: ${c}`)
    i++
  }
  // Gizli çarpma: 2(3), 2π, (1)(2), 3sqrt(4), 50%2 değil
  const res: Tok[] = []
  for (const tk of out) {
    const prev = res[res.length - 1]
    const prevEnds = prev && (prev.t === 'num' || prev.t === 'const' || prev.t === ')' || (prev.t === 'op' && prev.v === '%'))
    const curStarts = tk.t === 'num' || tk.t === 'const' || tk.t === '(' || tk.t === 'fn'
    if (prevEnds && curStarts && !(prev.t === 'op' && prev.v === '%' && tk.t === 'num')) res.push({ t: 'op', v: '*' })
    res.push(tk)
  }
  return res
}

type Node = { k: 'n'; v: number } | { k: 'u'; op: string; a: Node } | { k: 'b'; op: string; a: Node; b: Node } | { k: 'pct'; a: Node } | { k: 'f'; fn: string; a: Node }

export function parse(tokens: Tok[]): Node {
  let p = 0
  const peek = () => tokens[p]
  const bp = (op: string) => (op === '+' || op === '-' ? [1, 2] : op === '*' || op === '/' ? [3, 4] : op === '^' ? [8, 7] : [0, 0])
  const expr = (min: number): Node => {
    const tk = tokens[p++]
    if (!tk) throw new CalcError('Eksik ifade')
    let left: Node
    if (tk.t === 'num') left = { k: 'n', v: tk.v }
    else if (tk.t === 'const') left = { k: 'n', v: tk.v === 'pi' ? Math.PI : Math.E }
    else if (tk.t === '(') {
      left = expr(0)
      if (peek()?.t === ')') p++
      // kapanmamış parantez sonda otomatik kapanır
    } else if (tk.t === 'op' && (tk.v === '-' || tk.v === '+')) left = { k: 'u', op: tk.v, a: expr(6) }
    else if (tk.t === 'fn') left = { k: 'f', fn: tk.v, a: expr(9) }
    else throw new CalcError('Beklenmeyen işaret')
    for (;;) {
      const op = peek()
      if (!op || op.t === ')' || op.t !== 'op') break
      if (op.v === '%') {
        p++
        left = { k: 'pct', a: left }
        continue
      }
      const [l, r] = bp(op.v)
      if (l < min) break
      p++
      left = { k: 'b', op: op.v, a: left, b: expr(r) }
    }
    return left
  }
  const n = expr(0)
  if (p < tokens.length) {
    if (tokens[p].t === ')') throw new CalcError('Fazladan kapanan parantez')
    throw new CalcError('Hatalı ifade')
  }
  return n
}

const rad = (d: number) => (d * Math.PI) / 180
const deg = (r: number) => (r * 180) / Math.PI
/** Trigonometri: 30° gibi yuvarlak açılarda kayan nokta kırıntısını temizle */
const tidy = (x: number) => (Math.abs(x) < 1e-12 ? 0 : Math.round(x * 1e12) / 1e12)

export function evaluate(n: Node): number {
  switch (n.k) {
    case 'n':
      return n.v
    case 'pct':
      return evaluate(n.a) / 100
    case 'u':
      return n.op === '-' ? -evaluate(n.a) : evaluate(n.a)
    case 'f': {
      const x = evaluate(n.a)
      switch (n.fn) {
        case 'sqrt':
          if (x < 0) throw new CalcError('Negatif sayının karekökü yok')
          return Math.sqrt(x)
        case 'sin':
          return tidy(Math.sin(rad(x)))
        case 'cos':
          return tidy(Math.cos(rad(x)))
        case 'tan':
          if (Math.abs(((x % 180) + 180) % 180 - 90) < 1e-9) throw new CalcError('tan 90° tanımsız')
          return tidy(Math.tan(rad(x)))
        case 'asin':
          return deg(Math.asin(x))
        case 'acos':
          return deg(Math.acos(x))
        case 'atan':
          return deg(Math.atan(x))
        case 'log':
          return Math.log10(x)
        case 'ln':
          return Math.log(x)
        case 'abs':
          return Math.abs(x)
      }
      throw new CalcError('Bilinmeyen fonksiyon')
    }
    case 'b': {
      const a = evaluate(n.a)
      // Yüzde: 1000 + 18% = 1180, 1000 - 10% = 900 (hesap makinesi alışkanlığı)
      if ((n.op === '+' || n.op === '-') && n.b.k === 'pct') {
        const p = evaluate(n.b.a)
        return n.op === '+' ? a * (1 + p / 100) : a * (1 - p / 100)
      }
      const b = evaluate(n.b)
      switch (n.op) {
        case '+':
          return a + b
        case '-':
          return a - b
        case '*':
          return a * b
        case '/':
          if (b === 0) throw new CalcError('Sıfıra bölünemez')
          return a / b
        case '^':
          return Math.pow(a, b)
      }
    }
  }
  throw new CalcError('Hatalı ifade')
}

/** Kayan nokta kırıntılarını temizle (0,1+0,2 = 0,3) */
export const clean = (x: number) => (Number.isFinite(x) ? parseFloat(x.toPrecision(14)) : x)

export function calc(src: string): number {
  const toks = tokenize(src)
  if (!toks.length) throw new CalcError('Boş')
  const v = evaluate(parse(toks))
  if (Number.isNaN(v)) throw new CalcError('Tanımsız sonuç')
  if (!Number.isFinite(v)) throw new CalcError('Sonuç çok büyük')
  return clean(v)
}

/** Yazılırken ön izleme: açık parantezleri kapatıp, sondaki işleci atıp dener */
export function preview(src: string): number | null {
  let s = src.trim()
  if (!s) return null
  s = s.replace(/[+\-*/^(]+$/, '')
  const open = (s.match(/\(/g) ?? []).length - (s.match(/\)/g) ?? []).length
  if (open > 0) s += ')'.repeat(open)
  try {
    return calc(s)
  } catch {
    return null
  }
}

/** Türkçe sayı biçimi: 1.234.567,89 */
export function fmt(x: number): string {
  if (!Number.isFinite(x)) return '—'
  const ax = Math.abs(x)
  if (ax !== 0 && (ax >= 1e15 || ax < 1e-9)) return x.toExponential(8).replace(/\.?0+e/, 'e').replace('.', ',')
  return x.toLocaleString('tr-TR', { maximumFractionDigits: 10 })
}

/** İfadeyi ekranda okunur göster */
export function pretty(src: string): string {
  return src
    .replace(/asin/g, 'sin⁻¹')
    .replace(/acos/g, 'cos⁻¹')
    .replace(/atan/g, 'tan⁻¹')
    .replace(/\^2(?![0-9.])/g, '²')
    .replace(/sqrt/g, '√')
    .replace(/pi/g, 'π')
    .replace(/\*/g, '×')
    .replace(/\//g, '÷')
    .replace(/-/g, '−')
    .replace(/\./g, ',')
}
