import { useCallback, useRef, useState } from 'react'
import { useDismiss } from './useDismiss'
import { createUnits, deleteUnit, patch, unitDeleteImpact, type Unit } from './db'
import { loadPref, savePref, type AllData } from './data'
import { Typeahead } from './Suggest'
import { askText, askConfirm, undoToast } from './Ask'

/** Yapı ağacı: iç içe açılan bölümler. Her açık bölümün en altında kendi "bölüm ekle" satırı vardır. */
export function Tree({ data, rootId, rootLabel }: { data: AllData; rootId: string; rootLabel: string }) {
  const [open, setOpen] = useState<Record<string, boolean>>(() => loadPref('open', {}))
  const [adding, setAdding] = useState<string | null>(null)
  const toggle = (id: string) => {
    const next = { ...open, [id]: !open[id] }
    setOpen(next)
    savePref('open', next)
    setAdding(null)
  }
  const expand = (id: string) => {
    if (open[id]) return
    const next = { ...open, [id]: true }
    setOpen(next)
    savePref('open', next)
  }
  return (
    <div className="tree" data-testid="tree">
      {data.kids(rootId).map((u) => (
        <Node key={u.id} u={u} depth={0} data={data} open={open} toggle={toggle} adding={adding} setAdding={setAdding} expand={expand} />
      ))}
      <AddRow parentId={rootId} siblings={data.kids(rootId).map((k) => k.name)} label={rootLabel} depth={0} adding={adding} setAdding={setAdding} expand={expand} />
    </div>
  )
}

interface NodeProps {
  u: Unit
  depth: number
  data: AllData
  open: Record<string, boolean>
  toggle: (id: string) => void
  adding: string | null
  setAdding: (id: string | null) => void
  expand: (id: string) => void
}

function Node({ u, depth, data, open, toggle, adding, setAdding, expand }: NodeProps) {
  const kids = data.kids(u.id)
  const t = data.tally(u.id)
  const isOpen = !!open[u.id]
  const [menu, setMenu] = useState(false)
  const menuRef = useRef<HTMLDivElement>(null)
  const closeMenu = useCallback(() => setMenu(false), [])
  useDismiss(menuRef, menu, closeMenu)
  return (
    <div className={`tnode d${Math.min(depth, 4)}${isOpen ? ' open' : ''}`}>
      <div className="trow">
        <button className="tarrow" onClick={() => toggle(u.id)} aria-label={isOpen ? 'Bölümü kapat' : 'Bölümü aç'} aria-expanded={isOpen}>
          {isOpen ? '▾' : '▸'}
        </button>
        <a className="tname" href={`#/u/${u.id}`}>
          <span className="tlabel">
            <span className={depth === 0 ? 'strong' : ''}>{u.name}</span>
            <small>{kids.length ? `${kids.length} alt bölüm` : 'alt bölüm yok'}</small>
          </span>
          {t.red > 0 && <span className="cnt red">{t.red}</span>}
          {t.yellow > 0 && <span className="cnt yellow">{t.yellow}</span>}
        </a>
        <button className="icon-btn tmore edit-only" onClick={() => setMenu((v) => !v)} aria-label="Bölüm menüsü" data-menu-toggle>
          ⋯
        </button>
        {menu && (
          <div className="row-menu" ref={menuRef}>
            <button
              onClick={async () => {
                setMenu(false)
                const n = (await askText({ title: 'Bölümün yeni adı', initial: u.name, kind: 'unit' }))?.trim()
                if (n) await patch<Unit>('units', u.id, { name: n })
              }}
            >
              Adını değiştir
            </button>
            <button
              className="danger-text"
              onClick={async () => {
                setMenu(false)
                const i = await unitDeleteImpact(u.id)
                const parts = [i.units && `${i.units} alt bölüm`, i.sheets && `${i.sheets} pafta`, i.pins && `${i.pins} eksik`].filter(Boolean) as string[]
                const list = parts.length > 1 ? `${parts.slice(0, -1).join(', ')} ve ${parts[parts.length - 1]}` : parts[0]
                const extra = list ? `İçindeki ${list} de silinir.` : 'Bölüm boş.'
                if (await askConfirm({ title: `“${u.name}” silinsin mi?`, message: extra + ' Çöp kutusundan geri alınabilir.', ok: 'Sil', danger: true }))
                  undoToast(`“${u.name}” silindi`, await deleteUnit(u.id))
              }}
            >
              Sil
            </button>
          </div>
        )}
      </div>
      {isOpen && (
        <div className="tkids">
          {kids.map((k) => (
            <Node key={k.id} u={k} depth={depth + 1} data={data} open={open} toggle={toggle} adding={adding} setAdding={setAdding} expand={expand} />
          ))}
          <AddRow parentId={u.id} siblings={kids.map((k) => k.name)} label={`${u.name} içine bölüm ekle`} depth={depth + 1} adding={adding} setAdding={setAdding} expand={expand} />
        </div>
      )}
    </div>
  )
}

function AddRow({
  parentId,
  siblings,
  label,
  depth,
  adding,
  setAdding,
  expand,
}: {
  parentId: string
  siblings: string[]
  label: string
  depth: number
  adding: string | null
  setAdding: (id: string | null) => void
  expand: (id: string) => void
}) {
  const [text, setText] = useState('')
  const editing = adding === parentId
  const save = async () => {
    if (!text.trim()) return
    await createUnits(parentId, text)
    expand(parentId)
    setText('')
    setAdding(null)
  }
  if (!editing)
    return (
      <button className={`tadd edit-only d${Math.min(depth, 4)}`} onClick={() => (setText(''), setAdding(parentId))} data-testid={`add-in-${parentId}`}>
        <span className="tplus">+</span>
        {label}
      </button>
    )
  return (
    <div className="tadd-form">
      <span className="muted small-text">{label}</span>
      <input
        autoFocus
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => e.key === 'Enter' && void save()}
        placeholder="Örn. Daire 1, Daire 2, Daire 3"
        aria-label="Bölüm adı"
        data-testid="layer-name"
      />
      <Typeahead
        kind="unit"
        value={text}
        onPick={setText}
        siblings={[
          ...siblings,
          ...text
            .split(',')
            .map((x) => x.trim())
            .filter(Boolean),
        ]}
        exclude={siblings}
        multi
        min={1}
      />
      <small className="muted">Birden fazla eklemek için virgülle ayır.</small>
      <div className="inline-add no-margin">
        <button className="btn primary grow" onClick={() => void save()} data-testid="layer-save">
          Ekle
        </button>
        <button className="btn" onClick={() => setAdding(null)}>
          Vazgeç
        </button>
      </div>
    </div>
  )
}
