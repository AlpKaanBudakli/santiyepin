import { createPortal } from 'react-dom'
import { useLiveQuery } from 'dexie-react-hooks'
import { useEffect, useMemo, useRef, useState } from 'react'
import { addDocFile, addDocLink, addDocNote, addFolder, alive, db, deleteDoc, deleteFolder, folderImpact, FOLDER_COLORS, MAX_DOC_BYTES, patch, SUGGESTED_FOLDERS, type Doc, type DocFolder } from './db'
import { loadPref, savePref } from './data'
import { Icon } from './Icon'
import { openPdfBlob } from './pdf'
import { shareOrDownload } from './Report'
import { canSeeOwner, cloudUsage, fetchDocFile, useCanEdit, useSync } from './sync'
import { b2Cap } from './b2'
import { fmtSize, shrinkImage, trCompare, useObjectUrl } from './util'
import { undoToast } from './Ask'

/* ---------- Ortak yardımcılar ---------- */

export const extOf = (d: Pick<Doc, 'kind' | 'name' | 'mime'>) => {
  if (d.kind === 'link') return 'URL'
  if (d.kind === 'note') return 'NOT'
  const m = d.name.match(/\.([a-z0-9]{1,5})$/i)
  if (m) return m[1].toUpperCase()
  if (d.mime === 'application/pdf') return 'PDF'
  if (d.mime?.startsWith('image/')) return 'IMG'
  return 'DOSYA'
}
export const isPdf = (d: Doc) => d.kind === 'file' && (d.mime === 'application/pdf' || /\.pdf$/i.test(d.name))
export const isImage = (d: Doc) => d.kind === 'file' && (!!d.mime?.startsWith('image/') || /\.(jpe?g|png|webp|gif|heic)$/i.test(d.name))

function badgeColors(ext: string): [string, string] {
  if (ext === 'PDF') return ['#fde8e6', '#b42318']
  if (['XLS', 'XLSX', 'CSV', 'ODS'].includes(ext)) return ['#e7f4ea', '#237a36']
  if (['DOC', 'DOCX', 'ODT', 'RTF', 'TXT'].includes(ext)) return ['#e8efff', '#1d4ed8']
  if (['JPG', 'JPEG', 'PNG', 'WEBP', 'HEIC', 'GIF', 'IMG'].includes(ext)) return ['#fff1e6', '#c2410c']
  if (ext === 'NOT') return ['#fff4e5', '#b45309']
  if (ext === 'URL') return ['#eef2ff', '#3730a3']
  if (['DWG', 'DXF'].includes(ext)) return ['#f1f5f9', '#334155']
  return ['#f1f0ec', '#4b5563']
}

export function DocBadge({ d }: { d: Doc }) {
  const ext = extOf(d)
  const [bg, fg] = badgeColors(ext)
  return (
    <span className="doc-badge" style={{ background: bg, color: fg }} aria-hidden="true">
      {ext.length > 4 ? ext.slice(0, 4) : ext}
    </span>
  )
}

export function FolderIcon({ color, size = 30 }: { color: string; size?: number }) {
  return (
    <svg width={size} height={(size * 26) / 30} viewBox="0 0 30 26" aria-hidden="true">
      <path d="M1 5a3 3 0 013-3h7l3 3h12a3 3 0 013 3v14a3 3 0 01-3 3H4a3 3 0 01-3-3z" fill={color} />
    </svg>
  )
}

/** Belgenin içeriği: cihazda varsa oradan, yoksa buluttan indirip saklar. */
export async function getDocBlob(d: Doc): Promise<Blob | null> {
  const f = await db.files.get(d.id)
  if (f) return f.blob
  if (!navigator.onLine) return null
  return fetchDocFile(d)
}

export interface Recent {
  id: string
  page?: number
  at: number
}
export const lastPage = (id: string) => loadPref<number>(`lastpage:${id}`, 0)
export function touchRecent(id: string, page?: number) {
  const list = loadPref<Recent[]>('docrecent', []).filter((r) => r.id !== id)
  savePref('docrecent', [{ id, page, at: Date.now() }, ...list].slice(0, 12))
  if (page) savePref(`lastpage:${id}`, page)
}

function docMeta(d: Doc) {
  const date = new Date(d.created_at).toLocaleDateString('tr')
  if (d.kind === 'link') {
    let host = d.url ?? ''
    try {
      host = new URL(d.url ?? '').hostname.replace(/^www\./, '')
    } catch {
      /* düz metin */
    }
    return `Bağlantı · ${host}`
  }
  if (d.kind === 'note') return `Not · ${date}`
  const parts: string[] = []
  if (d.page_count) parts.push(`${d.page_count} sayfa`)
  parts.push(fmtSize(d.size_bytes))
  const lp = isPdf(d) ? lastPage(d.id) : 0
  if (lp > 1) parts.push(`kaldığın yer: s. ${lp}`)
  else parts.push(date)
  return parts.join(' · ')
}

/* ---------- Ekran ---------- */

type Sheet =
  | { t: 'add' }
  | { t: 'folder'; edit?: DocFolder }
  | { t: 'link' }
  | { t: 'note'; doc?: Doc }
  | { t: 'docmenu'; doc: Doc }
  | { t: 'foldermenu'; folder: DocFolder }
  | { t: 'move'; doc: Doc }
  | { t: 'rename'; doc: Doc }
  | { t: 'storage' }
  | { t: 'image'; doc: Doc; blob: Blob }

export function FilesScreen({ projectId, folderId }: { projectId: string; folderId: string | null }) {
  const project = useLiveQuery(() => db.units.get(projectId), [projectId])
  const folders = useLiveQuery(() => db.dfolders.where('project_id').equals(projectId).filter(alive).toArray(), [projectId])
  const docs = useLiveQuery(() => db.docs.where('project_id').equals(projectId).filter(alive).toArray(), [projectId])
  const local = useLiveQuery(async () => new Set((await db.files.where('kind').equals('doc').primaryKeys()) as string[]), [])
  const canEdit = useCanEdit(project?.owner_id, 'dosya', projectId)
  const sync = useSync()
  const [q, setQ] = useState('')
  const [sheet, setSheet] = useState<Sheet | null>(null)
  const [msg, setMsg] = useState<{ text: string; err?: boolean } | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const upRef = useRef<HTMLInputElement>(null)
  const camRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (!msg || msg.err) return
    const t = window.setTimeout(() => setMsg(null), 3500)
    return () => window.clearTimeout(t)
  }, [msg])

  const byId = useMemo(() => new Map((folders ?? []).map((f) => [f.id, f])), [folders])
  if (project === undefined || !folders || !docs || !local) return <div className="center-msg">Yükleniyor…</div>
  if (!project)
    return (
      <div className="center-msg">
        Proje bulunamadı. <a href="#/">Ana ekran</a>
      </div>
    )

  if (!canSeeOwner(project.owner_id, sync, 'dosya', projectId)) return <NotShared title="Dosyalar" what="Bu projenin dosyaları" />
  const folder = folderId ? (byId.get(folderId) ?? null) : null
  const chain: DocFolder[] = []
  for (let f = folder; f && chain.length < 30; f = f.parent_id ? (byId.get(f.parent_id) ?? null) : null) chain.unshift(f)
  const subFolders = folders.filter((f) => f.parent_id === (folder?.id ?? null)).sort((a, b) => a.sort_order - b.sort_order || trCompare(a.name, b.name))
  const here = docs.filter((d) => (d.folder_id && byId.has(d.folder_id) ? d.folder_id : null) === (folder?.id ?? null)).sort((a, b) => trCompare(a.name, b.name))
  const countIn = (fid: string) => {
    const ids = new Set([fid])
    let grew = true
    while (grew) {
      grew = false
      for (const f of folders) if (f.parent_id && ids.has(f.parent_id) && !ids.has(f.id)) (ids.add(f.id), (grew = true))
    }
    const n = docs.filter((d) => d.folder_id && ids.has(d.folder_id))
    const links = n.filter((d) => d.kind === 'link').length
    const sub = ids.size - 1
    const bits = [`${n.length - links} dosya`]
    if (links) bits.push(`${links} bağlantı`)
    if (sub) bits.push(`${sub} klasör`)
    return n.length || sub ? bits.join(' · ') : 'boş'
  }

  const taken = new Set(folders.filter((f) => !f.parent_id).map((f) => f.name.toLocaleLowerCase('tr')))
  const suggestions = SUGGESTED_FOLDERS.filter((n) => !taken.has(n.toLocaleLowerCase('tr')))
  const ql = q.trim().toLocaleLowerCase('tr')
  const hits = ql ? docs.filter((d) => d.name.toLocaleLowerCase('tr').includes(ql) || (d.body ?? '').toLocaleLowerCase('tr').includes(ql)) : []
  const folderHits = ql ? folders.filter((f) => f.name.toLocaleLowerCase('tr').includes(ql)) : []

  const recents =
    !folder && !ql
      ? loadPref<Recent[]>('docrecent', [])
          .map((r) => ({ r, d: docs.find((x) => x.id === r.id) }))
          .filter((x): x is { r: Recent; d: Doc } => !!x.d)
          .slice(0, 8)
      : []

  const pathOf = (d: Doc) => {
    const names: string[] = []
    for (let f = d.folder_id ? byId.get(d.folder_id) : undefined; f && names.length < 30; f = f.parent_id ? byId.get(f.parent_id) : undefined) names.unshift(f.name)
    return names.join(' › ') || 'Ana dizin'
  }

  const back = () => {
    location.hash = folder ? (folder.parent_id ? `#/d/${projectId}/${folder.parent_id}` : `#/d/${projectId}`) : '#/'
  }

  async function onFiles(list: FileList | null) {
    if (!list?.length) return
    const tooBig: string[] = []
    let added = 0
    setBusy('Ekleniyor…')
    try {
      for (const file of Array.from(list)) {
        let blob: Blob = file
        let name = file.name || `Fotoğraf ${new Date().toLocaleString('tr')}.jpg`
        // Büyük fotoğrafları küçült (belge okunur kalır, kota korunur)
        if (/^image\/(jpeg|png|webp)$/.test(file.type) && file.size > 1.5 * 1024 * 1024) {
          try {
            blob = await shrinkImage(file, 2400, 0.85)
            name = name.replace(/\.(png|webp|jpe?g)$/i, '') + '.jpg'
          } catch {
            blob = file
          }
        }
        if (blob.size > MAX_DOC_BYTES) {
          tooBig.push(`${file.name} (${fmtSize(file.size)})`)
          continue
        }
        let pages: number | null = null
        if (blob.type === 'application/pdf' || /\.pdf$/i.test(name)) {
          try {
            const pdf = await openPdfBlob(blob)
            pages = pdf.numPages
            void pdf.destroy()
          } catch {
            pages = null
          }
          if (blob.type !== 'application/pdf') blob = new Blob([blob], { type: 'application/pdf' })
        }
        await addDocFile(projectId, folder?.id ?? null, blob, name, pages)
        added++
      }
    } finally {
      setBusy(null)
    }
    if (tooBig.length) setMsg({ err: true, text: `${fmtSize(MAX_DOC_BYTES)}'tan büyük dosyalar eklenmedi: ${tooBig.join(', ')}. Bunları bağlantı olarak ekleyebilirsin.` })
    else if (added) setMsg({ text: added === 1 ? 'Dosya eklendi.' : `${added} dosya eklendi.` })
  }

  async function open(d: Doc) {
    touchRecent(d.id, isPdf(d) ? lastPage(d.id) || undefined : undefined)
    if (d.kind === 'link') {
      if (d.url) window.open(/^[a-z]+:/i.test(d.url) ? d.url : `https://${d.url}`, '_blank', 'noopener')
      return
    }
    if (d.kind === 'note') return setSheet({ t: 'note', doc: d })
    if (isPdf(d)) {
      location.hash = `#/r/${d.id}`
      return
    }
    setBusy('Açılıyor…')
    const blob = await getDocBlob(d).finally(() => setBusy(null))
    if (!blob) return setMsg({ err: true, text: navigator.onLine ? 'Dosya buluttan alınamadı.' : 'Bu dosya cihazda yok. İnternete bağlanınca açılabilir.' })
    if (isImage(d)) return setSheet({ t: 'image', doc: d, blob })
    await shareOrDownload(new File([blob], d.name, { type: d.mime ?? blob.type }))
  }

  const title = folder ? folder.name : 'Dosyalar'
  const crumb = folder ? [project.name, 'Dosyalar', ...chain.slice(0, -1).map((f) => f.name)].join(' › ') : project.name

  return (
    <div className={`page files-page${canEdit ? '' : ' ro'}`} data-testid="files-screen">
      <header className="topbar">
        <button className="icon-btn" onClick={back} aria-label="Geri">
          ←
        </button>
        <div className="top-title">
          <small>{crumb}</small>
          <strong>{title}</strong>
        </div>
        {canEdit && (
          <button className="btn primary small desk-only" onClick={() => setSheet({ t: 'add' })} data-testid="files-add-desk">
            <Icon name="plus" size={18} /> Ekle
          </button>
        )}
        {folder && canEdit && (
          <button className="icon-btn" onClick={() => setSheet({ t: 'foldermenu', folder })} aria-label="Klasör seçenekleri" data-testid="folder-menu">
            ⋯
          </button>
        )}
      </header>
      <main>
        <label className="search-box">
          <Icon name="search" size={18} />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Dosya, klasör ya da notlarda ara" aria-label="Dosyalarda ara" data-testid="files-search" />
          {q && (
            <button className="icon-btn" onClick={() => setQ('')} aria-label="Aramayı temizle">
              ✕
            </button>
          )}
        </label>

        {!canEdit && <div className="notice">Bu proje sana salt okunur paylaşıldı. Dosyaları açabilir, indirebilirsin.</div>}
        {msg && (
          <div className={`notice${msg.err ? ' late' : ''}`} role="status" onClick={() => setMsg(null)}>
            {msg.text}
          </div>
        )}
        {busy && <div className="notice">{busy}</div>}

        {ql ? (
          <>
            <h4 className="section-label">ARAMA SONUÇLARI</h4>
            {!hits.length && !folderHits.length && <p className="muted small-text">“{q}” ile eşleşen bir şey yok. PDF'lerin içinde aramak için dosyayı açıp okuyucudaki aramayı kullan.</p>}
            {folderHits.length > 0 && (
              <div className="folder-grid">
                {folderHits.map((f) => (
                  <a key={f.id} className="folder-card" href={`#/d/${projectId}/${f.id}`}>
                    <FolderIcon color={f.color} />
                    <span>
                      <b>{f.name}</b>
                      <small className="muted">{countIn(f.id)}</small>
                    </span>
                  </a>
                ))}
              </div>
            )}
            {hits.length > 0 && <DocList docs={hits} local={local} sub={pathOf} onOpen={open} onMenu={(d) => setSheet({ t: 'docmenu', doc: d })} />}
          </>
        ) : (
          <>
            {recents.length > 0 && (
              <>
                <h4 className="section-label">SON AÇILANLAR</h4>
                <div className="doc-recents">
                  {recents.map(({ r, d }) => (
                    <button key={d.id} className="doc-recent" onClick={() => void open(d)}>
                      <DocBadge d={d} />
                      <b>{d.name.replace(/\.pdf$/i, '')}</b>
                      <small className="muted">{isPdf(d) && lastPage(d.id) > 1 ? `kaldığın yer: s. ${lastPage(d.id)}` : new Date(r.at).toLocaleDateString('tr')}</small>
                    </button>
                  ))}
                </div>
              </>
            )}

            <div className="section-row">
              <h4 className="section-label">{folder ? 'ALT KLASÖRLER' : 'KLASÖRLER'}</h4>
              {canEdit && (
                <button className="link-btn" onClick={() => setSheet({ t: 'folder' })} data-testid="add-folder">
                  + Klasör
                </button>
              )}
            </div>
            {subFolders.length > 0 && (
              <div className="folder-grid" data-testid="folder-grid">
                {subFolders.map((f) => (
                  <div key={f.id} className="folder-card">
                    <a href={`#/d/${projectId}/${f.id}`} className="folder-open" data-testid="folder-card">
                      <FolderIcon color={f.color} />
                      <span>
                        <b>{f.name}</b>
                        <small className="muted">{countIn(f.id)}</small>
                      </span>
                    </a>
                    {canEdit && (
                      <button className="folder-more" onClick={() => setSheet({ t: 'foldermenu', folder: f })} aria-label={`${f.name} seçenekleri`}>
                        ⋯
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
            {canEdit && !folder && suggestions.length > 0 && subFolders.length < 6 && (
              <div className={subFolders.length ? 'suggest-row' : 'card empty-folders'}>
                {!subFolders.length && (
                  <p className="small-text">
                    Sözleşme, şartname, yönetmelik… Hepsini projenin altında topla. Klasörleri sen belirlersin; dokununca eklenir, sonra adını değiştirebilir ya da silebilirsin.
                  </p>
                )}
                <div className="chip-row">
                  {subFolders.length > 0 && <small className="muted">Hızlı ekle:</small>}
                  {suggestions.map((n) => (
                    <button key={n} className="chip" onClick={() => void addFolder(projectId, null, n)} data-testid="suggest-folder">
                      + {n}
                    </button>
                  ))}
                  {!subFolders.length && (
                    <button className="chip dashed" onClick={() => setSheet({ t: 'folder' })}>
                      Kendi adınla…
                    </button>
                  )}
                </div>
              </div>
            )}
            {!subFolders.length && (folder || !canEdit) && <p className="muted small-text">Alt klasör yok.</p>}

            <h4 className="section-label">{folder ? 'İÇİNDEKİLER' : 'KLASÖRSÜZ DOSYALAR'}</h4>
            {here.length ? (
              <DocList docs={here} local={local} onOpen={open} onMenu={(d) => setSheet({ t: 'docmenu', doc: d })} />
            ) : (
              <p className="muted small-text">{canEdit ? 'Henüz dosya yok. “+ Ekle” ile PDF, fotoğraf, bağlantı ya da not ekle.' : 'Burada dosya yok.'}</p>
            )}
            <p className="muted small-text foot-note">Bağlantılar (Drive, OneDrive, şirket sunucusu) yer kaplamaz; dokununca kendi uygulamasında açılır.</p>
            {!folder && <StorageCard docs={docs} onOpen={() => setSheet({ t: 'storage' })} signedIn={!!sync.session} />}
          </>
        )}
      </main>

      {canEdit && (
        <button className="fab" onClick={() => setSheet({ t: 'add' })} aria-label="Ekle" data-testid="files-add">
          +
        </button>
      )}
      <input ref={upRef} type="file" multiple hidden onChange={(e) => (void onFiles(e.target.files), (e.target.value = ''))} data-testid="files-input" />
      <input ref={camRef} type="file" accept="image/*" capture="environment" hidden onChange={(e) => (void onFiles(e.target.files), (e.target.value = ''))} />

      {sheet?.t === 'add' && (
        <BottomSheet title={folder ? `${folder.name} klasörüne ekle` : 'Dosyalar’a ekle'} onClose={() => setSheet(null)}>
          <div className="add-grid">
            <button onClick={() => (setSheet(null), upRef.current?.click())} data-testid="add-upload">
              <b>Dosya yükle</b>
              <small>PDF, Excel, Word, DWG… en fazla {fmtSize(MAX_DOC_BYTES)}</small>
            </button>
            <button onClick={() => (setSheet(null), camRef.current?.click())}>
              <b>Fotoğraf çek</b>
              <small>Tutanak, etiket, belge</small>
            </button>
            <button onClick={() => setSheet({ t: 'link' })} data-testid="add-link">
              <b>Bağlantı ekle</b>
              <small>Drive, OneDrive, sunucu · yer kaplamaz</small>
            </button>
            <button onClick={() => setSheet({ t: 'folder' })}>
              <b>Yeni klasör</b>
              <small>İstediğin adla</small>
            </button>
            <button onClick={() => setSheet({ t: 'note' })} data-testid="add-note">
              <b>Not yaz</b>
              <small>Kısa bilgi, soru, karar</small>
            </button>
          </div>
        </BottomSheet>
      )}

      {sheet?.t === 'folder' && (
        <FolderForm
          edit={sheet.edit}
          onClose={() => setSheet(null)}
          onSave={async (name, color) => {
            if (sheet.edit) await patch<DocFolder>('dfolders', sheet.edit.id, { name, color })
            else await addFolder(projectId, folder?.id ?? null, name, color)
            setSheet(null)
          }}
        />
      )}

      {sheet?.t === 'foldermenu' && (
        <FolderMenu
          folder={sheet.folder}
          onClose={() => setSheet(null)}
          onEdit={() => setSheet({ t: 'folder', edit: sheet.folder })}
          onDeleted={() => {
            const f = sheet.folder
            setSheet(null)
            if (folder?.id === f.id || chain.some((c) => c.id === f.id)) location.hash = f.parent_id ? `#/d/${projectId}/${f.parent_id}` : `#/d/${projectId}`
          }}
        />
      )}

      {sheet?.t === 'link' && (
        <LinkForm
          onClose={() => setSheet(null)}
          onSave={async (name, url) => {
            await addDocLink(projectId, folder?.id ?? null, name, url)
            setSheet(null)
            setMsg({ text: 'Bağlantı eklendi.' })
          }}
        />
      )}

      {sheet?.t === 'note' && (
        <NoteForm
          doc={sheet.doc}
          ro={!canEdit}
          onClose={() => setSheet(null)}
          onSave={async (name, body) => {
            if (sheet.doc) await patch<Doc>('docs', sheet.doc.id, { name, body, size_bytes: new Blob([body]).size })
            else await addDocNote(projectId, folder?.id ?? null, name, body)
            setSheet(null)
          }}
        />
      )}

      {sheet?.t === 'docmenu' && (
        <DocMenu
          doc={sheet.doc}
          canEdit={canEdit}
          isLocal={local.has(sheet.doc.id)}
          onClose={() => setSheet(null)}
          onOpen={() => (setSheet(null), void open(sheet.doc))}
          onRename={() => setSheet({ t: 'rename', doc: sheet.doc })}
          onMove={() => setSheet({ t: 'move', doc: sheet.doc })}
          onMsg={(text, err) => setMsg({ text, err })}
        />
      )}

      {sheet?.t === 'rename' && (
        <RenameForm
          doc={sheet.doc}
          onClose={() => setSheet(null)}
          onSave={async (name, url) => {
            await patch<Doc>('docs', sheet.doc.id, sheet.doc.kind === 'link' ? { name, url } : { name })
            setSheet(null)
          }}
        />
      )}

      {sheet?.t === 'move' && (
        <MoveSheet
          doc={sheet.doc}
          folders={folders}
          onClose={() => setSheet(null)}
          onMove={async (fid) => {
            await patch<Doc>('docs', sheet.doc.id, { folder_id: fid })
            setSheet(null)
            setMsg({ text: `Taşındı: ${fid ? byId.get(fid)?.name : 'Ana dizin'}` })
          }}
        />
      )}

      {sheet?.t === 'storage' && <StorageSheet docs={docs} local={local} canEdit={canEdit} onClose={() => setSheet(null)} />}
      {sheet?.t === 'image' && <ImageView doc={sheet.doc} blob={sheet.blob} onClose={() => setSheet(null)} />}
    </div>
  )
}

/* ---------- Parçalar ---------- */

function DocList({ docs, local, sub, onOpen, onMenu }: { docs: Doc[]; local: Set<string>; sub?: (d: Doc) => string; onOpen: (d: Doc) => void; onMenu: (d: Doc) => void }) {
  return (
    <ul className="card doc-list" data-testid="doc-list">
      {docs.map((d) => (
        <li key={d.id} className="doc-row">
          <button className="doc-open" onClick={() => onOpen(d)} data-testid="doc-row">
            <DocBadge d={d} />
            <span className="grow">
              <b className="doc-name">{d.name}</b>
              <small className="muted">
                {sub ? `${sub(d)} · ` : ''}
                {docMeta(d)}
              </small>
            </span>
            {d.kind === 'file' && local.has(d.id) && (
              <span className="tag offline" title="Cihazda, internetsiz açılır">
                internetsiz açılır
              </span>
            )}
          </button>
          <button className="icon-btn" onClick={() => onMenu(d)} aria-label={`${d.name} seçenekleri`} data-testid="doc-menu">
            ⋯
          </button>
        </li>
      ))}
    </ul>
  )
}

export function BottomSheet({ title, onClose, children, testid }: { title: string; onClose: () => void; children: React.ReactNode; testid?: string }) {
  // body'ye taşınır: üst çubuk gibi kendi katmanı olan yerlerden açılsa da "+ Eksik" ve menülerin üstünde kalır
  return createPortal(
    <div className="sheet-back" onClick={onClose}>
      <div className="bottom-sheet" onClick={(e) => e.stopPropagation()} data-testid={testid}>
        <div className="sheet-head">
          <strong>{title}</strong>
          <button className="icon-btn" onClick={onClose} aria-label="Kapat">
            ✕
          </button>
        </div>
        {children}
      </div>
    </div>,
    document.body,
  )
}

function FolderForm({ edit, onClose, onSave }: { edit?: DocFolder; onClose: () => void; onSave: (name: string, color: string) => Promise<void> }) {
  const [name, setName] = useState(edit?.name ?? '')
  const [color, setColor] = useState(edit?.color ?? FOLDER_COLORS[1])
  return (
    <BottomSheet title={edit ? 'Klasörü düzenle' : 'Yeni klasör'} onClose={onClose} testid="folder-form">
      <form
        onSubmit={(e) => {
          e.preventDefault()
          if (name.trim()) void onSave(name.trim(), color)
        }}
      >
        <label className="field">
          <span>Ad</span>
          <input autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder="ör. Sözleşmeler" data-testid="folder-name" />
        </label>
        <div className="field">
          <span>Renk</span>
          <div className="color-row">
            {FOLDER_COLORS.map((c) => (
              <button key={c} type="button" className={`color-dot${c === color ? ' on' : ''}`} style={{ background: c }} onClick={() => setColor(c)} aria-label={`Renk ${c}`} />
            ))}
          </div>
        </div>
        <button className="btn primary wide" disabled={!name.trim()} data-testid="folder-save">
          {edit ? 'Kaydet' : 'Klasörü oluştur'}
        </button>
      </form>
    </BottomSheet>
  )
}

function FolderMenu({ folder, onClose, onEdit, onDeleted }: { folder: DocFolder; onClose: () => void; onEdit: () => void; onDeleted: () => void }) {
  const [ask, setAsk] = useState<{ folders: number; docs: number } | null>(null)
  return (
    <BottomSheet title={folder.name} onClose={onClose} testid="folder-menu-sheet">
      {!ask ? (
        <div className="menu-list">
          <button onClick={onEdit}>Adını / rengini değiştir</button>
          <button className="danger-text" onClick={async () => setAsk(await folderImpact(folder.id))} data-testid="folder-delete">
            Klasörü sil
          </button>
        </div>
      ) : (
        <div>
          <p className="small-text">
            “{folder.name}” silinsin mi?
            {ask.docs || ask.folders ? ` İçindeki ${[ask.folders ? `${ask.folders} alt klasör` : '', ask.docs ? `${ask.docs} dosya` : ''].filter(Boolean).join(' ve ')} de silinecek.` : ' Klasör boş.'}
          </p>
          <div className="seg">
            <button className="btn grow" onClick={() => setAsk(null)}>
              Vazgeç
            </button>
            <button
              className="btn danger grow"
              onClick={async () => {
                undoToast(`“${folder.name}” klasörü silindi`, await deleteFolder(folder.id))
                onDeleted()
              }}
              data-testid="folder-delete-yes"
            >
              Sil
            </button>
          </div>
        </div>
      )}
    </BottomSheet>
  )
}

function LinkForm({ onClose, onSave }: { onClose: () => void; onSave: (name: string, url: string) => Promise<void> }) {
  const [url, setUrl] = useState('')
  const [name, setName] = useState('')
  const guess = () => {
    try {
      const u = new URL(/^[a-z]+:/i.test(url) ? url : `https://${url}`)
      return decodeURIComponent(u.pathname.split('/').filter(Boolean).pop() ?? '') || u.hostname
    } catch {
      return url
    }
  }
  return (
    <BottomSheet title="Bağlantı ekle" onClose={onClose} testid="link-form">
      <form
        onSubmit={(e) => {
          e.preventDefault()
          if (url.trim()) void onSave(name.trim() || guess(), url.trim())
        }}
      >
        <label className="field">
          <span>Adres</span>
          <input autoFocus inputMode="url" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://drive.google.com/…  ya da  \\sunucu\proje" data-testid="link-url" />
        </label>
        <label className="field">
          <span>Ad (isteğe bağlı)</span>
          <input value={name} onChange={(e) => setName(e.target.value)} placeholder="ör. Mimari detaylar (Drive)" data-testid="link-name" />
        </label>
        <button className="btn primary wide" disabled={!url.trim()} data-testid="link-save">
          Ekle
        </button>
      </form>
    </BottomSheet>
  )
}

function NoteForm({ doc, ro, onClose, onSave }: { doc?: Doc; ro: boolean; onClose: () => void; onSave: (name: string, body: string) => Promise<void> }) {
  const [name, setName] = useState(doc?.name ?? '')
  const [body, setBody] = useState(doc?.body ?? '')
  return (
    <BottomSheet title={doc ? 'Not' : 'Yeni not'} onClose={onClose} testid="note-form">
      <form
        onSubmit={(e) => {
          e.preventDefault()
          if (!ro && (name.trim() || body.trim())) void onSave(name.trim() || body.trim().split('\n')[0].slice(0, 60), body)
        }}
      >
        <fieldset disabled={ro} className="plain">
          <label className="field">
            <span>Başlık</span>
            <input autoFocus={!doc} value={name} onChange={(e) => setName(e.target.value)} placeholder="ör. Şartname soruları" data-testid="note-title" />
          </label>
          <label className="field">
            <span>Not</span>
            <textarea rows={8} value={body} onChange={(e) => setBody(e.target.value)} data-testid="note-body" />
          </label>
        </fieldset>
        {!ro && (
          <button className="btn primary wide" data-testid="note-save">
            Kaydet
          </button>
        )}
      </form>
    </BottomSheet>
  )
}

function RenameForm({ doc, onClose, onSave }: { doc: Doc; onClose: () => void; onSave: (name: string, url: string | null) => Promise<void> }) {
  const [name, setName] = useState(doc.name)
  const [url, setUrl] = useState(doc.url ?? '')
  return (
    <BottomSheet title="Düzenle" onClose={onClose}>
      <form
        onSubmit={(e) => {
          e.preventDefault()
          if (name.trim()) void onSave(name.trim(), doc.kind === 'link' ? url.trim() : null)
        }}
      >
        <label className="field">
          <span>Ad</span>
          <input autoFocus value={name} onChange={(e) => setName(e.target.value)} data-testid="rename-input" />
        </label>
        {doc.kind === 'link' && (
          <label className="field">
            <span>Adres</span>
            <input value={url} onChange={(e) => setUrl(e.target.value)} />
          </label>
        )}
        <button className="btn primary wide" disabled={!name.trim()} data-testid="rename-save">
          Kaydet
        </button>
      </form>
    </BottomSheet>
  )
}

function DocMenu({
  doc,
  canEdit,
  isLocal,
  onClose,
  onOpen,
  onRename,
  onMove,
  onMsg,
}: {
  doc: Doc
  canEdit: boolean
  isLocal: boolean
  onClose: () => void
  onOpen: () => void
  onRename: () => void
  onMove: () => void
  onMsg: (t: string, err?: boolean) => void
}) {
  const [ask, setAsk] = useState(false)
  const [busy, setBusy] = useState(false)
  const file = doc.kind === 'file'
  return (
    <BottomSheet title={doc.name} onClose={onClose} testid="doc-menu-sheet">
      {!ask ? (
        <div className="menu-list">
          <button onClick={onOpen}>Aç</button>
          {file && (
            <button
              disabled={busy}
              onClick={async () => {
                setBusy(true)
                const b = await getDocBlob(doc).finally(() => setBusy(false))
                if (!b) return onMsg('Dosya alınamadı. İnternet bağlantını kontrol et.', true)
                await shareOrDownload(new File([b], doc.name, { type: doc.mime ?? b.type }))
              }}
            >
              Paylaş / indir
            </button>
          )}
          {file &&
            (isLocal ? (
              <button
                onClick={async () => {
                  const f = await db.files.get(doc.id)
                  if (f && !f.uploaded) return onMsg('Bu dosya henüz buluta yüklenmedi; cihazdan kaldırılamaz.', true)
                  await db.files.delete(doc.id)
                  onClose()
                  onMsg('Cihazdaki kopya kaldırıldı; dosya bulutta duruyor.')
                }}
              >
                Cihazdan kaldır (bulutta kalsın)
              </button>
            ) : (
              <button
                disabled={busy}
                onClick={async () => {
                  setBusy(true)
                  const b = await getDocBlob(doc).finally(() => setBusy(false))
                  onClose()
                  onMsg(b ? 'İndirildi; artık internetsiz de açılır.' : 'İndirilemedi. İnternet bağlantını kontrol et.', !b)
                }}
              >
                {busy ? 'İndiriliyor…' : 'Çevrimdışı tut (cihaza indir)'}
              </button>
            ))}
          {canEdit && <button onClick={onRename}>{doc.kind === 'link' ? 'Adını / adresini değiştir' : 'Yeniden adlandır'}</button>}
          {canEdit && (
            <button onClick={onMove} data-testid="doc-move">
              Başka klasöre taşı
            </button>
          )}
          {canEdit && (
            <button className="danger-text" onClick={() => setAsk(true)} data-testid="doc-delete">
              Sil
            </button>
          )}
        </div>
      ) : (
        <div>
          <p className="small-text">“{doc.name}” silinsin mi? Çöp kutusundan geri alınabilir.</p>
          <div className="seg">
            <button className="btn grow" onClick={() => setAsk(false)}>
              Vazgeç
            </button>
            <button
              className="btn danger grow"
              onClick={async () => {
                undoToast(`“${doc.name}” silindi`, await deleteDoc(doc.id))
                onClose()
              }}
              data-testid="doc-delete-yes"
            >
              Sil
            </button>
          </div>
        </div>
      )}
    </BottomSheet>
  )
}

function MoveSheet({ doc, folders, onClose, onMove }: { doc: Doc; folders: DocFolder[]; onClose: () => void; onMove: (fid: string | null) => Promise<void> }) {
  const kids = (pid: string | null) => folders.filter((f) => f.parent_id === pid).sort((a, b) => a.sort_order - b.sort_order || trCompare(a.name, b.name))
  const rows: { f: DocFolder; depth: number }[] = []
  const walk = (pid: string | null, depth: number) => {
    for (const f of kids(pid)) {
      rows.push({ f, depth })
      if (depth < 12) walk(f.id, depth + 1)
    }
  }
  walk(null, 0)
  return (
    <BottomSheet title="Nereye taşınsın?" onClose={onClose} testid="move-sheet">
      <div className="menu-list">
        <button disabled={!doc.folder_id} onClick={() => void onMove(null)}>
          Ana dizin (klasörsüz)
        </button>
        {rows.map(({ f, depth }) => (
          <button key={f.id} disabled={doc.folder_id === f.id} onClick={() => void onMove(f.id)} style={{ paddingLeft: 16 + depth * 18 }} data-testid="move-target">
            <FolderIcon color={f.color} size={18} /> {f.name}
          </button>
        ))}
      </div>
    </BottomSheet>
  )
}

/* ---------- Depolama ---------- */

/** Supabase ücretsiz planı: 1 GB dosya alanı */
export const FREE_QUOTA = 1024 * 1024 * 1024
const BUCKETS: { key: string; label: string; color: string }[] = [
  { key: 'sheets', label: 'Paftalar', color: '#1d4ed8' },
  { key: 'photos', label: 'Fotoğraflar', color: '#e8590c' },
  { key: 'docs', label: 'Belgeler', color: '#237a36' },
]

function useUsage() {
  const [cloud, setCloud] = useState<Record<string, number> | null | undefined>(undefined)
  const [cap, setCap] = useState(FREE_QUOTA)
  const sheetsBytes = useLiveQuery(async () => (await db.sheets.filter(alive).toArray()).reduce((a, s) => a + (s.file_size_bytes || 0), 0), [])
  const allDocsBytes = useLiveQuery(async () => (await db.docs.filter(alive).toArray()).reduce((a, d) => a + (d.kind === 'file' ? d.size_bytes || 0 : 0), 0), [])
  useEffect(() => {
    let live = true
    void cloudUsage().then((u) => {
      if (!live) return
      setCloud(u)
      setCap(FREE_QUOTA + b2Cap) // Supabase 1 GB + Backblaze B2
    })
    return () => {
      live = false
    }
  }, [])
  const estimate: Record<string, number> = { sheets: sheetsBytes ?? 0, docs: allDocsBytes ?? 0 }
  return { cloud, usage: cloud ?? estimate, exact: !!cloud, cap }
}

function StorageCard({ onOpen, signedIn }: { docs: Doc[]; onOpen: () => void; signedIn: boolean }) {
  const { usage, exact, cap } = useUsage()
  const total = Object.values(usage).reduce((a, b) => a + b, 0)
  return (
    <button className="storage-card" onClick={onOpen} data-testid="storage-card">
      <span className="storage-top">
        <b>Depolama</b>
        <span className="muted">
          {signedIn ? (
            <>
              <b className="ink">{fmtSize(total)}</b> / {fmtSize(cap)} ücretsiz alan{exact ? '' : ' (tahmini)'}
            </>
          ) : (
            <>
              <b className="ink">{fmtSize(total)}</b> bu cihazda
            </>
          )}
        </span>
      </span>
      {signedIn && <StorageBar usage={usage} cap={cap} />}
      <span className="storage-legend">
        {BUCKETS.map((b) =>
          usage[b.key] !== undefined ? (
            <span key={b.key}>
              <i style={{ background: b.color }} /> {b.label} {fmtSize(usage[b.key])}
            </span>
          ) : null,
        )}
      </span>
    </button>
  )
}

function StorageBar({ usage, cap }: { usage: Record<string, number>; cap: number }) {
  return (
    <span className="storage-bar">
      {BUCKETS.map((b) => (
        <span key={b.key} style={{ width: `${Math.min(100, ((usage[b.key] ?? 0) / cap) * 100)}%`, background: b.color }} />
      ))}
    </span>
  )
}

function StorageSheet({ docs, local, canEdit, onClose }: { docs: Doc[]; local: Set<string>; canEdit: boolean; onClose: () => void }) {
  const { usage, exact, cap } = useUsage()
  const [device, setDevice] = useState<string>('')
  const [, force] = useState(0)
  useEffect(() => {
    void navigator.storage
      ?.estimate?.()
      .then((e) => e.usage !== undefined && setDevice(fmtSize(e.usage)))
      .catch(() => undefined)
  }, [])
  const total = Object.values(usage).reduce((a, b) => a + b, 0)
  const big = docs
    .filter((d) => d.kind === 'file')
    .sort((a, b) => b.size_bytes - a.size_bytes)
    .slice(0, 5)
  const pct = Math.round((total / cap) * 100)
  return (
    <BottomSheet title="Depolama" onClose={onClose} testid="storage-sheet">
      <p className="small-text">
        Bulutta <b>{fmtSize(total)}</b> / {fmtSize(cap)} · %{pct}
        {exact ? '' : ' (bu cihazdaki kayıtlardan tahmin)'}
      </p>
      <StorageBar usage={usage} cap={cap} />
      <ul className="rows">
        {BUCKETS.map((b) => (
          <li key={b.key} className="row">
            <i className="legend-dot" style={{ background: b.color }} />
            <span className="grow">{b.label}</span>
            <b>{usage[b.key] !== undefined ? fmtSize(usage[b.key]) : '—'}</b>
          </li>
        ))}
      </ul>
      {device && <p className="muted small-text">Bu telefonda {device} yer kaplıyor (çevrimdışı kopyalar dahil).</p>}
      {pct >= 80 && <div className="notice late">Ücretsiz alan dolmak üzere. Büyük belgeleri bağlantıya çevirmeyi ya da eski dosyaları silmeyi düşün.</div>}
      {big.length > 0 && (
        <>
          <h4 className="section-label">EN BÜYÜK BELGELER</h4>
          <ul className="rows">
            {big.map((d) => (
              <li key={d.id} className="row">
                <DocBadge d={d} />
                <span className="grow">
                  <b className="doc-name">{d.name}</b>
                  <small className="muted">{fmtSize(d.size_bytes)}</small>
                </span>
                {local.has(d.id) && (
                  <button
                    className="btn small"
                    onClick={async () => {
                      const f = await db.files.get(d.id)
                      if (f?.uploaded) await db.files.delete(d.id)
                      force((x) => x + 1)
                    }}
                    title="Telefondan kaldır, bulutta kalsın"
                  >
                    Telefondan kaldır
                  </button>
                )}
                {canEdit && (
                  <button className="btn small danger" onClick={async () => undoToast(`“${d.name}” silindi`, await deleteDoc(d.id))}>
                    Sil
                  </button>
                )}
              </li>
            ))}
          </ul>
        </>
      )}
      <p className="muted small-text">Bağlantı olarak eklenen dosyalar (Drive, OneDrive, sunucu) bu alanı kullanmaz.</p>
    </BottomSheet>
  )
}

function ImageView({ doc, blob, onClose }: { doc: Doc; blob: Blob; onClose: () => void }) {
  const url = useObjectUrl(blob)
  return (
    <div className="img-view" onClick={onClose}>
      <div className="img-view-bar" onClick={(e) => e.stopPropagation()}>
        <b className="grow">{doc.name}</b>
        <button className="btn small" onClick={() => void shareOrDownload(new File([blob], doc.name, { type: blob.type }))}>
          Paylaş
        </button>
        <button className="icon-btn" onClick={onClose} aria-label="Kapat">
          ✕
        </button>
      </div>
      {url && <img src={url} alt={doc.name} onClick={(e) => e.stopPropagation()} />}
    </div>
  )
}

/** Paylaşılan projede izin verilmeyen bölüm */
export function NotShared({ title, what }: { title: string; what: string }) {
  return (
    <div className="page">
      <header className="topbar">
        <a className="icon-btn" href="#/" aria-label="Geri">
          ←
        </a>
        <div className="top-title">
          <strong>{title}</strong>
        </div>
      </header>
      <main>
        <div className="empty-box">
          <Icon name="alert" size={36} />
          <p className="small-text">{what} seninle paylaşılmadı. Proje sahibinden erişim sınırlarını genişletmesini isteyebilirsin.</p>
        </div>
      </main>
    </div>
  )
}
