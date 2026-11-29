import { jsPDF } from 'jspdf'
import {
  addDefaultChecks,
  addDocNote,
  addFolder,
  addLog,
  addPin,
  addSheet,
  addSub,
  createUnit,
  db,
  patch,
  setCheckStatus,
  setPinStatus,
  type Pin,
} from './db'
import { todayStr } from './util'
import { savePref } from './data'

/** Basit bir kat planı çizer (A3 yatay, tek sayfa PDF). */
function samplePlan(title: string): { blob: Blob; w: number; h: number } {
  const doc = new jsPDF({ orientation: 'landscape', unit: 'pt', format: 'a3' })
  const W = doc.internal.pageSize.getWidth()
  const H = doc.internal.pageSize.getHeight()
  // aks çizgileri
  doc.setDrawColor(200, 200, 200)
  doc.setLineWidth(0.6)
  const ax = [120, 330, 540, 750, 960]
  const ay = [140, 380, 620]
  for (const x of ax) doc.line(x, 70, x, H - 110)
  for (const y of ay) doc.line(60, y, W - 120, y)
  doc.setFontSize(11)
  doc.setTextColor(120)
  ax.forEach((x, i) => (doc.circle(x, 55, 12), doc.text(String(i + 1), x - 3, 59)))
  ay.forEach((y, i) => (doc.circle(45, y, 12), doc.text('ABC'[i], 41, y + 4)))
  // dış duvarlar
  doc.setDrawColor(30, 30, 30)
  doc.setLineWidth(6)
  doc.rect(120, 140, 840, 480)
  // iç duvarlar
  doc.setLineWidth(3)
  doc.line(330, 140, 330, 380)
  doc.line(540, 140, 540, 620)
  doc.line(750, 380, 750, 620)
  doc.line(120, 380, 960, 380)
  doc.line(750, 140, 750, 300)
  // kapılar (boşluk + yay)
  doc.setDrawColor(244, 241, 234)
  doc.setLineWidth(5)
  for (const [x1, y1, x2, y2] of [
    [400, 380, 450, 380],
    [610, 380, 660, 380],
    [540, 470, 540, 520],
    [820, 380, 870, 380],
  ])
    doc.line(x1, y1, x2, y2)
  doc.setDrawColor(90, 90, 90)
  doc.setLineWidth(1)
  doc.line(400, 380, 400, 330)
  doc.line(610, 380, 610, 430)
  // oda adları
  doc.setTextColor(40)
  doc.setFontSize(15)
  const rooms: [string, number, number, string][] = [
    ['SALON', 430, 250, '32.4 m2'],
    ['MUTFAK', 210, 250, '14.1 m2'],
    ['YATAK ODASI 1', 600, 250, '16.8 m2'],
    ['BANYO', 820, 220, '6.2 m2'],
    ['YATAK ODASI 2', 270, 500, '13.5 m2'],
    ['KORIDOR', 620, 500, '9.0 m2'],
    ['ODA 3', 830, 500, '11.2 m2'],
  ]
  for (const [n, x, y, a] of rooms) {
    doc.text(n, x, y, { align: 'center' })
    doc.setFontSize(10)
    doc.text(a, x, y + 16, { align: 'center' })
    doc.setFontSize(15)
  }
  // pafta künyesi
  doc.setLineWidth(1.2)
  doc.setDrawColor(30, 30, 30)
  doc.rect(W - 330, H - 100, 300, 70)
  doc.setFontSize(9)
  doc.setTextColor(100)
  doc.text('ORNEK PROJE  -  MIMARI', W - 320, H - 82)
  doc.setFontSize(16)
  doc.setTextColor(20)
  doc.text(title, W - 320, H - 60)
  doc.setFontSize(9)
  doc.setTextColor(100)
  doc.text('Olcek 1/50  -  Pafta A-101', W - 320, H - 42)
  return { blob: doc.output('blob'), w: W, h: H }
}

const daysFrom = (n: number) => {
  const d = new Date()
  d.setDate(d.getDate() + n)
  return d.toISOString().slice(0, 10)
}

/** Kurcalamak için hazır proje: yapı ağacı, plan, eksikler, taşeronlar, testler, ilerleme ve dosya. Proje id'sini döner. */
export async function createSampleProject(): Promise<string> {
  const project = await createUnit(null, 'Proje', 'Örnek Konut Projesi')
  const a = await createUnit(project.id, '', 'A Blok')
  const b = await createUnit(project.id, '', 'B Blok')
  const zemin = await createUnit(a.id, '', 'Zemin Kat')
  const kat1 = await createUnit(a.id, '', '1. Kat')
  await createUnit(a.id, '', '2. Kat')
  for (const n of ['Daire 1', 'Daire 2', 'Daire 3']) await createUnit(zemin.id, '', n)
  await createUnit(b.id, '', 'Zemin Kat')
  await createUnit(b.id, '', '1. Kat')

  const elec = await addSub('Yılmaz Elektrik', 'Elektrik', null)
  const mech = await addSub('Demir Mekanik', 'Mekanik', null)
  const paint = await addSub('Usta Boya', 'Boya / alçı', null)

  const plan = samplePlan('ZEMIN KAT PLANI')
  const sheet = await addSheet(zemin.id, 'A-101 Zemin Kat Mimari', plan.blob, { pageWidth: plan.w, pageHeight: plan.h, renderMs: 60 })
  const plan2 = samplePlan('1. KAT PLANI')
  await addSheet(kat1.id, 'A-102 1. Kat Mimari', plan2.blob, { pageWidth: plan2.w, pageHeight: plan2.h, renderMs: 60 })

  const W = plan.w
  const H = plan.h
  const pins: [number, number, string, string, 'kirmizi' | 'sari' | 'yesil', number | null, string | null][] = [
    [430, 300, 'Salon priz kapağı eksik', elec.id, 'kirmizi', 3, 'Pencere altındaki iki priz.'],
    [210, 300, 'Mutfak tezgâh arası derz bozuk', paint.id, 'sari', 5, null],
    [820, 260, 'Banyo gider eğimi ters', mech.id, 'kirmizi', -2, 'Su lavabo tarafında birikiyor.'],
    [600, 300, 'Duvarda çatlak (rötuş)', paint.id, 'yesil', null, null],
    [270, 560, 'Kapı kasası boşluğu köpüklenmemiş', paint.id, 'kirmizi', 7, null],
    [830, 560, 'Radyatör vanası damlatıyor', mech.id, 'sari', 1, null],
  ]
  const made: Pin[] = []
  for (const [x, y, title, sub, st, due, note] of pins) {
    const p = await addPin(sheet.id, x / W, y / H)
    await patch<Pin>('pins', p.id, { title, subcontractor_id: sub, note, due_date: due == null ? null : daysFrom(due) })
    const cur = (await db.pins.get(p.id))!
    if (st !== 'kirmizi') await setPinStatus(cur, st)
    made.push(cur)
  }

  await addDefaultChecks(zemin.id)
  const checks = await db.checks.where('unit_id').equals(zemin.id).toArray()
  if (checks[0]) await setCheckStatus(checks[0], 'onaylandi')
  if (checks[1]) await setCheckStatus(checks[1], 'devam')
  await addLog(zemin.id, 'Kalite', 'Alçı sıva', 'yuzde', 80, null)
  await addLog(zemin.id, 'Kalite', 'Boya', 'yuzde', 35, null)
  await addLog(kat1.id, 'Kalite', 'Alçı sıva', 'yuzde', 40, null)

  const f = await addFolder(project.id, null, 'Şartnameler')
  await addFolder(project.id, null, 'Tutanaklar')
  await addDocNote(project.id, f.id, 'Şartname soruları', `Kapı dayanımı EI 60 mı EI 90 mı? (${todayStr()})`)
  // Misafire "emeğin kaybolmasın" uyarısı örnek veriyle değil, kendi girdikleriyle gelsin
  savePref('guestBase', { sheets: await db.sheets.count(), pins: await db.pins.count() })
  return project.id
}
