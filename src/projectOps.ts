import { askConfirm, askText, undoToast } from './Ask'
import { TRASH_DAYS, deleteProject, patch, projectDeleteImpact, type Unit } from './db'

export async function renameProject(p: Unit) {
  const n = (await askText({ title: 'Projenin yeni adı', initial: p.name }))?.trim()
  if (n && n !== p.name) await patch<Unit>('units', p.id, { name: n })
}

/** Ne silineceğini sayarak sorar; içi doluysa proje adını yazdırarak onaylatır. */
export async function confirmDeleteProject(p: Unit): Promise<boolean> {
  const i = await projectDeleteImpact(p.id)
  const parts = [
    i.units && `${i.units} bölüm`,
    i.sheets && `${i.sheets} pafta`,
    i.pins && `${i.pins} eksik`,
    i.docs && `${i.docs} dosya`,
    i.folders && `${i.folders} klasör`,
    i.tasks && `${i.tasks} açık iş`,
  ].filter(Boolean)
  const ok = await askConfirm({
    title: `“${p.name}” silinsin mi?`,
    message: i.empty ? 'Proje boş; içinde silinecek bir şey yok.' : `İçindeki ${parts.join(', ')} de silinir. Fikrini değiştirirsen ${TRASH_DAYS} gün boyunca Çöp kutusundan geri alabilirsin.`,
    ok: 'Projeyi sil',
    danger: true,
    confirmText: i.empty ? undefined : p.name,
  })
  if (ok) undoToast(`“${p.name}” projesi silindi`, await deleteProject(p.id))
  return ok
}
