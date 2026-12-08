import { askConfirm } from './Ask'
import { useLiveQuery } from 'dexie-react-hooks'
import { useEffect, useMemo, useRef, useState } from 'react'
import { addTask, alive, db, patch, softDelete, toggleTask, type Task } from './db'
import { useAll, type AllData } from './data'
import { BottomSheet, NotShared } from './Files'
import { Icon } from './Icon'
import { CloudButton, useProjectId } from './Shell'
import { canSeeOwner, useCanEdit, useSync } from './sync'
import { todayStr, trCompare } from './util'
import { Typeahead } from './Suggest'

/* ---------- Tarih yardımcıları ---------- */

const addDays = (d: string, n: number) => {
  const [y, m, dd] = d.split('-').map(Number)
  const x = new Date(y, m - 1, dd + n)
  return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`
}
const daysBetween = (a: string, b: string) => Math.round((new Date(b + 'T00:00').getTime() - new Date(a + 'T00:00').getTime()) / 864e5)

export type Bucket = 'gecikmis' | 'bugun' | 'yarin' | 'hafta' | 'sonra' | 'tarihsiz' | 'bitti'
export const BUCKETS: { k: Bucket; label: string }[] = [
  { k: 'gecikmis', label: 'Önceki günlerden kalan' },
  { k: 'bugun', label: 'Bugün' },
  { k: 'yarin', label: 'Yarın' },
  { k: 'hafta', label: 'Bu hafta' },
  { k: 'sonra', label: 'Daha sonra' },
  { k: 'tarihsiz', label: 'Tarihsiz' },
]
export function bucketOf(t: Task, today = todayStr()): Bucket {
  if (t.done_at) return 'bitti'
  if (!t.due_date) return 'tarihsiz'
  if (t.due_date < today) return 'gecikmis'
  if (t.due_date === today) return 'bugun'
  if (t.due_date === addDays(today, 1)) return 'yarin'
  if (t.due_date <= addDays(today, 6)) return 'hafta'
  return 'sonra'
}
function dateLabel(d: string | null, today = todayStr()): string {
  if (!d) return ''
  const n = daysBetween(today, d)
  if (n === 0) return 'bugün'
  if (n === 1) return 'yarın'
  if (n === -1) return 'dün'
  if (n < 0) return `${-n} gün önce`
  if (n < 7) return new Date(d + 'T00:00').toLocaleDateString('tr', { weekday: 'long' })
  return new Date(d + 'T00:00').toLocaleDateString('tr', { day: 'numeric', month: 'short' })
}
const sortTasks = (a: Task, b: Task) => Number(b.important) - Number(a.important) || (a.due_date ?? '9').localeCompare(b.due_date ?? '9') || a.sort_order - b.sort_order || trCompare(a.title, b.title)

export function useTasks(projectId: string | null) {
  return useLiveQuery(() => (projectId ? db.tasks.where('project_id').equals(projectId).filter(alive).toArray() : []), [projectId])
}

/** Bugün yapılması gereken ve önceki günlerden kalan (bitmemiş) iş sayısı */
export function useTaskBadge(projectId: string | null) {
  const tasks = useTasks(projectId) ?? []
  const today = todayStr()
  return tasks.filter((t) => !t.done_at && t.due_date && t.due_date <= today).length
}

/* ---------- Hızlı ekleme ---------- */

type When = 'bugun' | 'yarin' | 'haftaya' | 'tarihsiz' | 'tarih'
function QuickAdd({ projectId, compact, autoFocus }: { projectId: string; compact?: boolean; autoFocus?: boolean }) {
  const [text, setText] = useState('')
  const [when, setWhen] = useState<When>('bugun')
  const [date, setDate] = useState(todayStr())
  const [star, setStar] = useState(false)
  const ref = useRef<HTMLInputElement>(null)
  const due = () => {
    const t = todayStr()
    return when === 'bugun' ? t : when === 'yarin' ? addDays(t, 1) : when === 'haftaya' ? addDays(t, 7) : when === 'tarih' ? date : null
  }
  const add = async () => {
    const lines = text
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean)
    if (!lines.length) return
    // Alanı hemen boşalt: kayıt sürerken yazılan bir sonraki iş silinmesin
    const d = due()
    const imp = star
    setText('')
    setStar(false)
    ref.current?.focus()
    for (const l of lines) await addTask(projectId, l, d, { important: imp })
  }
  return (
    <form
      className={`quick-add${compact ? ' compact' : ''}`}
      onSubmit={(e) => {
        e.preventDefault()
        void add()
      }}
    >
      <div className="qa-row">
        <span className="qa-plus">
          <Icon name="plus" size={18} />
        </span>
        <input
          ref={ref}
          autoFocus={autoFocus}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onPaste={(e) => {
            const t = e.clipboardData.getData('text')
            if (t.includes('\n')) {
              e.preventDefault()
              setText(t)
            }
          }}
          placeholder={compact ? 'Yapılacak ekle, Enter’a bas' : 'Ne yapılacak? (ör. Betoncuyu ara)'}
          aria-label="Yapılacak iş"
          enterKeyHint="done"
          data-testid="task-input"
        />
        {!compact && (
          <button type="button" className={`qa-star${star ? ' on' : ''}`} onClick={() => setStar((v) => !v)} aria-pressed={star} aria-label="Önemli" title="Önemli">
            ★
          </button>
        )}
        <button className="btn primary small" disabled={!text.trim()} data-testid="task-add">
          Ekle
        </button>
      </div>
      {!text.includes('\n') && <Typeahead kind="task" value={text} onPick={(v) => (setText(v), ref.current?.focus())} />}
      {!compact && (
        <div className="chip-row qa-when">
          {(
            [
              ['bugun', 'Bugün'],
              ['yarin', 'Yarın'],
              ['haftaya', 'Haftaya'],
              ['tarihsiz', 'Tarihsiz'],
            ] as [When, string][]
          ).map(([k, l]) => (
            <button key={k} type="button" className={`chip${when === k ? ' on' : ''}`} onClick={() => setWhen(k)} data-testid={`when-${k}`}>
              {l}
            </button>
          ))}
          <label className={`chip date-chip${when === 'tarih' ? ' on' : ''}`}>
            <Icon name="clock" size={15} />
            <input
              type="date"
              value={date}
              onChange={(e) => {
                setDate(e.target.value || todayStr())
                setWhen('tarih')
              }}
              aria-label="Tarih seç"
            />
          </label>
        </div>
      )}
    </form>
  )
}

/* ---------- Satır ---------- */

function TaskRow({ t, data, ro, onOpen, onDone }: { t: Task; data?: AllData; ro: boolean; onOpen: () => void; onDone: (t: Task) => void }) {
  const b = bucketOf(t)
  const unit = t.unit_id ? data?.byId.get(t.unit_id) : null
  const sub = t.sub_id ? data?.subs.get(t.sub_id) : null
  const meta = [b === 'bitti' ? `bitti · ${new Date(t.done_at!).toLocaleDateString('tr', { day: 'numeric', month: 'short' })}` : dateLabel(t.due_date), unit?.name, sub?.name].filter(Boolean)
  return (
    <li className={`task-row${t.done_at ? ' done' : ''}${b === 'gecikmis' ? ' late' : ''}`} data-testid="task-row">
      <button
        className="task-check"
        disabled={ro}
        onClick={() => (t.done_at ? void toggleTask(t, false) : onDone(t))}
        aria-label={t.done_at ? 'Yeniden aç' : 'Tamamlandı olarak işaretle'}
        aria-pressed={!!t.done_at}
        data-testid="task-check"
      >
        {t.done_at && <Icon name="check" size={16} />}
      </button>
      <button className="task-body" onClick={onOpen}>
        <span className="task-title">
          {t.important && <span className="task-star">★ </span>}
          {t.title}
        </span>
        {(meta.length > 0 || t.note) && (
          <small className={`task-meta${b === 'gecikmis' ? ' late' : ''}`}>
            {meta.join(' · ')}
            {t.note ? `${meta.length ? ' · ' : ''}📝` : ''}
          </small>
        )}
      </button>
    </li>
  )
}

/* ---------- Ekran ---------- */

export function TasksScreen() {
  const pid = useProjectId()
  const data = useAll()
  const tasks = useTasks(pid ?? null)
  const project = pid ? data?.byId.get(pid) : null
  const canEdit = useCanEdit(project?.owner_id, 'yapilacak', pid)
  const sync = useSync()
  const [open, setOpen] = useState<Task | null>(null)
  const [showDone, setShowDone] = useState(false)
  const undo = useUndo()

  if (pid === undefined || !tasks || !data) return <div className="center-msg">Yükleniyor…</div>
  if (project && !canSeeOwner(project.owner_id, sync, 'yapilacak', project.id)) return <NotShared title="Yapılacaklar" what="Bu projenin iş listesi" />
  const today = todayStr()
  const groups = new Map<Bucket, Task[]>()
  for (const t of tasks) {
    const b = bucketOf(t, today)
    if (!groups.has(b)) groups.set(b, [])
    groups.get(b)!.push(t)
  }
  for (const [k, l] of groups) l.sort(k === 'bitti' ? (a, b) => (b.done_at ?? '').localeCompare(a.done_at ?? '') : sortTasks)
  const late = groups.get('gecikmis') ?? []
  const done = groups.get('bitti') ?? []
  const openCount = tasks.length - done.length

  return (
    <div className="page tasks-page" data-testid="tasks-screen">
      <header className="topbar">
        <a className="icon-btn" href="#/" aria-label="Geri">
          ←
        </a>
        <div className="top-title">
          <small>{project?.name ?? 'Proje yok'}</small>
          <strong>Yapılacaklar</strong>
        </div>
        <CloudButton />
      </header>
      <main>
        {!pid ? (
          <p className="muted">Önce bir proje oluştur.</p>
        ) : (
          <>
            {canEdit && <QuickAdd projectId={pid} />}
            {(openCount > 0 || done.length > 0) && (
              <p className="muted small-text task-summary">
                {openCount ? `${openCount} açık iş` : 'Açık iş yok'}
                {late.length ? ` · ${late.length} tanesi önceki günlerden kalan` : ''}
                {done.length ? ` · ${done.length} tamamlandı` : ''}
              </p>
            )}
            {BUCKETS.map(({ k, label }) => {
              const list = groups.get(k)
              if (!list?.length) return null
              return (
                <section key={k} className={`task-group g-${k}`} data-testid={`group-${k}`}>
                  <div className="section-head">
                    <h4 className="section-label">
                      {label.toLocaleUpperCase('tr')} · {list.length}
                    </h4>
                    {k === 'gecikmis' && canEdit && (
                      <button
                        className="link-btn small"
                        onClick={async () => {
                          for (const t of list) await patch<Task>('tasks', t.id, { due_date: today })
                        }}
                        data-testid="carry-today"
                      >
                        Hepsini bugüne taşı
                      </button>
                    )}
                  </div>
                  <ul className="card task-list">
                    {list.map((t) => (
                      <TaskRow key={t.id} t={t} data={data} ro={!canEdit} onOpen={() => setOpen(t)} onDone={undo.done} />
                    ))}
                  </ul>
                </section>
              )
            })}
            {openCount === 0 && (
              <div className="empty-box">
                <Icon name="check" size={36} />
                <p className="small-text">Açık iş yok. Aklına geleni yukarıya yaz; bitirince yanındaki kutuya dokun.</p>
              </div>
            )}
            {done.length > 0 && (
              <section className="task-group g-bitti">
                <button className="section-toggle" onClick={() => setShowDone((v) => !v)} data-testid="toggle-done">
                  <span className="section-label">TAMAMLANANLAR · {done.length}</span>
                  <span>{showDone ? '▾' : '▸'}</span>
                </button>
                {showDone && (
                  <>
                    <ul className="card task-list">
                      {done.slice(0, 100).map((t) => (
                        <TaskRow key={t.id} t={t} data={data} ro={!canEdit} onOpen={() => setOpen(t)} onDone={undo.done} />
                      ))}
                    </ul>
                    {canEdit && (
                      <button
                        className="link-btn small"
                        onClick={async () => {
                          if (
                            !(await askConfirm({
                              title: 'Tamamlananlar temizlensin mi?',
                              message: `${done.length} tamamlanmış iş listeden kaldırılır; çöp kutusundan geri alınabilir.`,
                              ok: 'Temizle',
                            }))
                          )
                            return
                          for (const t of done) await softDelete('tasks', t.id)
                        }}
                      >
                        Tamamlananları temizle
                      </button>
                    )}
                  </>
                )}
              </section>
            )}
          </>
        )}
      </main>
      {undo.toast}
      {open && <TaskSheet task={open} data={data} ro={!canEdit} onClose={() => setOpen(null)} />}
    </div>
  )
}

/** Tamamla + "Geri al" bildirimi */
function useUndo() {
  const [last, setLast] = useState<Task | null>(null)
  const timer = useRef(0)
  useEffect(() => () => window.clearTimeout(timer.current), [])
  return {
    done: (t: Task) => {
      void toggleTask(t, true)
      setLast(t)
      window.clearTimeout(timer.current)
      timer.current = window.setTimeout(() => setLast(null), 4500)
    },
    toast: last ? (
      <div className="toast" role="status" data-testid="task-toast">
        <Icon name="check" size={18} />
        <span className="grow ellipsis">“{last.title}” tamamlandı</span>
        <button
          className="link-btn"
          onClick={() => {
            void toggleTask(last, false)
            setLast(null)
          }}
          data-testid="task-undo"
        >
          Geri al
        </button>
      </div>
    ) : null,
  }
}

/* ---------- Düzenleme ---------- */

function TaskSheet({ task, data, ro, onClose }: { task: Task; data: AllData; ro: boolean; onClose: () => void }) {
  const [title, setTitle] = useState(task.title)
  const [note, setNote] = useState(task.note ?? '')
  const [due, setDue] = useState(task.due_date ?? '')
  const [star, setStar] = useState(task.important)
  const [unit, setUnit] = useState(task.unit_id ?? '')
  const [sub, setSub] = useState(task.sub_id ?? '')
  const units = useMemo(() => {
    const ids = [...data.descendants(task.project_id)].filter((id) => id !== task.project_id)
    return ids.map((id) => ({ id, label: [data.path(id).split(' › ').slice(1).join(' › '), data.byId.get(id)?.name].filter(Boolean).join(' › ') })).sort((a, b) => trCompare(a.label, b.label))
  }, [data, task.project_id])
  const subs = [...data.subs.values()].sort((a, b) => trCompare(a.name, b.name))
  const today = todayStr()
  const save = async () => {
    if (!title.trim()) return
    await patch<Task>('tasks', task.id, { title: title.trim(), note: note.trim() || null, due_date: due || null, important: star, unit_id: unit || null, sub_id: sub || null })
    onClose()
  }
  return (
    <BottomSheet title={task.done_at ? 'Tamamlanmış iş' : 'Yapılacak'} onClose={onClose} testid="task-sheet">
      <fieldset disabled={ro} className="plain">
        <label className="field">
          <span>İş</span>
          <input value={title} onChange={(e) => setTitle(e.target.value)} data-testid="task-title" />
          {title.trim() !== task.title.trim() && <Typeahead kind="task" value={title} onPick={setTitle} />}
        </label>
        <div className="field">
          <span>Tarih</span>
          <div className="chip-row">
            {(
              [
                [today, 'Bugün'],
                [addDays(today, 1), 'Yarın'],
                [addDays(today, 7), 'Haftaya'],
                ['', 'Tarihsiz'],
              ] as [string, string][]
            ).map(([v, l]) => (
              <button key={l} type="button" className={`chip${due === v ? ' on' : ''}`} onClick={() => setDue(v)}>
                {l}
              </button>
            ))}
            <input type="date" className="date-inline" value={due} onChange={(e) => setDue(e.target.value)} aria-label="Tarih" />
          </div>
        </div>
        <label className="check-line">
          <input type="checkbox" checked={star} onChange={(e) => setStar(e.target.checked)} /> ★ Önemli (listede en üstte)
        </label>
        <label className="field">
          <span>Bölüm (isteğe bağlı)</span>
          <select value={unit} onChange={(e) => setUnit(e.target.value)}>
            <option value="">— Proje geneli —</option>
            {units.map((u) => (
              <option key={u.id} value={u.id}>
                {u.label}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span>Taşeron (isteğe bağlı)</span>
          <select value={sub} onChange={(e) => setSub(e.target.value)}>
            <option value="">—</option>
            {subs.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span>Not</span>
          <textarea rows={3} value={note} onChange={(e) => setNote(e.target.value)} />
        </label>
      </fieldset>
      {!ro && (
        <div className="seg">
          <button
            className="btn danger"
            onClick={async () => {
              await softDelete('tasks', task.id)
              onClose()
            }}
            data-testid="task-delete"
          >
            Sil
          </button>
          <button className="btn grow" onClick={async () => (await toggleTask(task, !task.done_at), onClose())}>
            {task.done_at ? 'Yeniden aç' : 'Tamamlandı'}
          </button>
          <button className="btn primary grow" onClick={() => void save()} data-testid="task-save">
            Kaydet
          </button>
        </div>
      )}
    </BottomSheet>
  )
}

/* ---------- Özet kartı ---------- */

export function TasksCard({ data, projectId, ro }: { data: AllData; projectId: string; ro: boolean }) {
  const tasks = useTasks(projectId) ?? []
  const [open, setOpen] = useState<Task | null>(null)
  const undo = useUndo()
  const today = todayStr()
  const late = tasks.filter((t) => bucketOf(t, today) === 'gecikmis').sort(sortTasks)
  const now = tasks.filter((t) => bucketOf(t, today) === 'bugun').sort(sortTasks)
  const doneToday = tasks.filter((t) => t.done_at && t.done_at.slice(0, 10) >= today).length
  const shown = [...late, ...now].slice(0, 7)
  const more = late.length + now.length - shown.length
  const later = tasks.filter((t) => !t.done_at && !['gecikmis', 'bugun'].includes(bucketOf(t, today))).length
  const [adding, setAdding] = useState(false)
  const empty = !shown.length && !late.length && !later
  // Boşken tek satır: kart yer kaplamasın
  if (empty && !adding)
    return (
      <section className="card tasks-card tasks-empty" data-testid="tasks-card">
        <a className="grow te-link" href="#/is" data-testid="tasks-all">
          <Icon name="todo" size={18} />
          <span>
            <b>Yapılacaklar</b>
            <small className="muted">{doneToday ? `Bugünkü ${doneToday} iş bitti 👏` : 'Bugün için iş yok'}</small>
          </span>
        </a>
        {!ro && (
          <button className="btn small" onClick={() => setAdding(true)} data-testid="task-open-add">
            ＋ Ekle
          </button>
        )}
        {undo.toast}
      </section>
    )
  return (
    <section className="card tasks-card" data-testid="tasks-card">
      <div className="today-head">
        <b>Yapılacaklar</b>
        <a className="link-btn small" href="#/is" data-testid="tasks-all">
          Tümü ›
        </a>
      </div>
      {late.length > 0 && (
        <div className="task-late-note">
          <Icon name="clock" size={16} />
          <span className="grow">Önceki günlerden {late.length} iş kaldı</span>
          {!ro && (
            <button
              className="link-btn small"
              onClick={async () => {
                for (const t of late) await patch<Task>('tasks', t.id, { due_date: today })
              }}
            >
              Bugüne taşı
            </button>
          )}
        </div>
      )}
      {shown.length > 0 ? (
        <ul className="task-list flat">
          {shown.map((t) => (
            <TaskRow key={t.id} t={t} data={data} ro={ro} onOpen={() => setOpen(t)} onDone={undo.done} />
          ))}
        </ul>
      ) : (
        <p className="muted small-text no-margin">{doneToday ? `Bugünkü ${doneToday} iş bitti 👏` : 'Bugün için yapılacak yok.'}</p>
      )}
      {(more > 0 || later > 0) && (
        <a className="muted small-text task-more" href="#/is">
          {more > 0 ? `+${more} iş daha · ` : ''}
          {later > 0 ? `${later} iş ileri tarihli` : ''}
        </a>
      )}
      {!ro && <QuickAdd projectId={projectId} compact autoFocus={adding && empty} />}
      {undo.toast}
      {open && <TaskSheet task={open} data={data} ro={ro} onClose={() => setOpen(null)} />}
    </section>
  )
}
