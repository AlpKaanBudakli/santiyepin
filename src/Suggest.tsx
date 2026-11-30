import { useLiveQuery } from 'dexie-react-hooks'
import { alive, db } from './db'

/*
 * Yazarken tahmin: her alan, daha önce aynı türde yazılmış ifadelerden
 * eşleşenleri önerir (bölüm adları, eksik başlıkları, işler, taşeronlar…).
 * "Daire 3" gibi numaralı adlarda sıradaki numarayı da önerir ("Daire 4").
 */

export type VocabKind = 'unit' | 'pin' | 'task' | 'log' | 'logFolder' | 'check' | 'sub' | 'trade' | 'folder' | 'doc' | 'sheet' | 'layer' | 'mark'

const low = (s: string) => s.toLocaleLowerCase('tr')

async function collect(kind: VocabKind): Promise<string[]> {
  let vals: (string | null | undefined)[] = []
  switch (kind) {
    case 'unit':
      vals = (await db.units.filter((u) => alive(u) && !!u.parent_id).toArray()).map((u) => u.name)
      break
    case 'pin':
      vals = (await db.pins.filter(alive).toArray()).map((p) => p.title)
      break
    case 'task':
      vals = (await db.tasks.filter(alive).toArray()).map((t) => t.title)
      break
    case 'log':
      vals = (await db.logs.filter(alive).toArray()).map((l) => l.title)
      break
    case 'logFolder':
      vals = (await db.logs.filter(alive).toArray()).map((l) => l.folder)
      break
    case 'check':
      vals = (await db.checks.filter(alive).toArray()).map((c) => c.title)
      break
    case 'sub':
      vals = (await db.subs.filter(alive).toArray()).map((s) => s.name)
      break
    case 'trade':
      vals = (await db.subs.filter(alive).toArray()).map((s) => s.trade)
      break
    case 'folder':
      vals = (await db.dfolders.filter(alive).toArray()).map((f) => f.name)
      break
    case 'doc':
      vals = (await db.docs.filter((d) => alive(d) && d.kind !== 'file').toArray()).map((d) => d.name)
      break
    case 'sheet':
      vals = (await db.sheets.filter(alive).toArray()).map((s) => s.code)
      break
    case 'mark':
      vals = (await db.markups.filter((m) => alive(m) && m.kind === 'text').toArray()).map((m) => m.text)
      break
    case 'layer':
      vals = (await db.mlayers.filter(alive).toArray()).map((l) => l.name)
      break
  }
  // Büyük/küçük harf farkını tek say; en sık kullanılan yazılış kalsın
  const by = new Map<string, { v: string; n: number; forms: Map<string, number> }>()
  for (const raw of vals) {
    const v = raw?.trim()
    if (!v || v.length < 2) continue
    const k = low(v)
    const e = by.get(k) ?? { v, n: 0, forms: new Map() }
    e.n++
    e.forms.set(v, (e.forms.get(v) ?? 0) + 1)
    by.set(k, e)
  }
  return [...by.values()]
    .map((e) => ({ v: [...e.forms.entries()].sort((a, b) => b[1] - a[1])[0][0], n: e.n }))
    .sort((a, b) => b.n - a.n)
    .map((e) => e.v)
}

export function useVocab(kind: VocabKind): string[] {
  return useLiveQuery(() => collect(kind), [kind]) ?? []
}

/** "Daire 3" -> ön "Daire ", sayı 3, son "" ; "2. Kat" -> ön "", sayı 2, son ". Kat" */
const fam = (s: string) => {
  const m = s.match(/^(\D*?)(\d+)(\D*)$/)
  return m ? { pre: m[1], n: Number(m[2]), suf: m[3] } : null
}

/** Yazılan parçaya göre öneriler */
export function suggest(vocab: string[], typed: string, opts: { exclude?: string[]; siblings?: string[]; limit?: number; min?: number } = {}): string[] {
  const t = low(typed.trim())
  if (t.length < (opts.min ?? 2)) return []
  const ex = new Set((opts.exclude ?? []).map(low))
  const out: string[] = []
  const push = (v: string) => {
    if (!ex.has(low(v)) && low(v) !== t && !out.some((o) => low(o) === low(v))) out.push(v)
  }
  // Numaralı aileler: yazılanda sayı yoksa sıradaki numarayı öner
  if (!/\d/.test(t) && opts.siblings) {
    const seen = new Set<string>()
    for (const v of vocab) {
      const f = fam(v)
      if (!f) continue
      const key = low(f.pre + '#' + f.suf)
      if (seen.has(key)) continue
      const label = low((f.pre + f.suf).replace(/[.\s]+/g, ' ').trim())
      if (!label.split(' ').some((w) => w.startsWith(t)) && !label.startsWith(t)) continue
      seen.add(key)
      let max = 0
      for (const s of opts.siblings) {
        const g = fam(s)
        if (g && low(g.pre) === low(f.pre) && low(g.suf) === low(f.suf)) max = Math.max(max, g.n)
      }
      push(`${f.pre}${max + 1}${f.suf}`)
      if (out.length >= 2) break
    }
  }
  const starts: string[] = []
  const words: string[] = []
  const inside: string[] = []
  for (const v of vocab) {
    const l = low(v)
    if (l === t) continue
    if (l.startsWith(t)) starts.push(v)
    else if (l.split(/[\s\-_.\/]+/).some((w) => w.startsWith(t))) words.push(v)
    else if (t.length >= 3 && l.includes(t)) inside.push(v)
  }
  for (const v of [...starts, ...words, ...inside]) {
    if (opts.siblings && fam(v) && !/\d/.test(t)) continue // ailenin tek tek üyelerini değil sıradakini öner
    push(v)
    if (out.length >= (opts.limit ?? 5)) break
  }
  return out.slice(0, opts.limit ?? 5)
}

/** Virgülle ayrılmış alanlarda üzerinde yazılan son parça */
const lastPart = (s: string) => {
  const i = s.lastIndexOf(',')
  return i < 0 ? { head: '', part: s } : { head: s.slice(0, i + 1) + ' ', part: s.slice(i + 1) }
}

/**
 * Bir yazı alanının altına konur; yazdıkça eşleşen önceki ifadeleri çip olarak gösterir.
 * multi: virgülle ayrılmış listelerde yalnızca son parçayı tamamlar.
 */
export function Typeahead({
  kind,
  value,
  onPick,
  exclude,
  siblings,
  multi,
  min,
}: {
  kind: VocabKind
  value: string
  onPick: (v: string) => void
  exclude?: string[]
  siblings?: string[]
  multi?: boolean
  min?: number
}) {
  const vocab = useVocab(kind)
  const { head, part } = multi ? lastPart(value) : { head: '', part: value }
  const items = suggest(vocab, part, { exclude, siblings, min })
  if (!items.length) return null
  return (
    <div className="typeahead" data-testid="typeahead">
      {items.map((v) => (
        <button
          key={v}
          type="button"
          className="chip"
          // Odağı yazı alanında tut (klavye kapanmasın)
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => onPick(head + v)}
        >
          {v}
        </button>
      ))}
    </div>
  )
}
