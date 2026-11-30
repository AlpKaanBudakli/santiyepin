import { useState } from 'react'
import { patch, type Unit } from './db'
import { BottomSheet } from './Files'
import { Icon } from './Icon'
import { searchPlace, t0, useWeather, wxInfo, type Place, type Weather } from './weather'

/** Bugün kartındaki hava satırı. Konum yoksa (düzenleyebiliyorsa) konum ekleme bağlantısı. */
export function WeatherLine({ project, canEdit, compact }: { project: Unit; canEdit: boolean; compact?: boolean }) {
  const { w, err, busy, refresh } = useWeather(project.lat, project.lon)
  const [open, setOpen] = useState<'wx' | 'loc' | null>(null)
  const has = typeof project.lat === 'number' && typeof project.lon === 'number'
  if (!has)
    return canEdit ? (
      <>
        <button className={compact ? 'wx-chip add' : 'wx-add'} onClick={() => setOpen('loc')} data-testid="wx-add" title="Hava durumu için proje konumunu ekle">
          <Icon name="pin" size={compact ? 14 : 16} /> {compact ? 'Hava durumu' : 'Hava durumu için proje konumunu ekle'}
        </button>
        {open === 'loc' && <LocationSheet project={project} onClose={() => setOpen(null)} />}
      </>
    ) : null
  const today = w?.daily[0]
  const info = w ? wxInfo(w.current.code, w.current.isDay) : null
  const sheets = (
    <>
      {open === 'wx' && <WeatherSheet project={project} w={w} err={err} busy={busy} canEdit={canEdit} onRefresh={() => void refresh(true)} onLocation={() => setOpen('loc')} onClose={() => setOpen(null)} />}
      {open === 'loc' && <LocationSheet project={project} onClose={() => setOpen(null)} />}
    </>
  )
  if (compact)
    return (
      <>
        <button className="wx-chip" onClick={() => setOpen('wx')} data-testid="wx-line" aria-label="Hava durumu ayrıntısı" title={info ? `${info.label} · ${project.place ?? 'Şantiye'}` : undefined}>
          {w && info ? (
            <>
              <span aria-hidden="true">{info.icon}</span>
              <b>{t0(w.current.temp)}</b>
              <span className="wx-chip-label">{info.label}</span>
            </>
          ) : (
            <span className="muted">{busy ? 'Hava…' : err || !navigator.onLine ? 'Hava yok' : 'Hava…'}</span>
          )}
        </button>
        {sheets}
      </>
    )
  return (
    <>
      <button className="wx-line" onClick={() => setOpen('wx')} data-testid="wx-line" aria-label="Hava durumu ayrıntısı">
        {w && info && today ? (
          <>
            <span className="wx-icon" aria-hidden="true">
              {info.icon}
            </span>
            <b className="wx-temp">{t0(w.current.temp)}</b>
            <span className="wx-desc">
              <span className="wx-label">
                {info.label} · {project.place ?? 'Şantiye'}
              </span>
              <small className="muted">
                ↓{t0(today.min)} ↑{t0(today.max)} · 💧%{today.prob} · 💨 {Math.round(w.current.wind)} km/sa
              </small>
            </span>
            <Icon name="chevron" size={16} className="muted" />
          </>
        ) : (
          <span className="muted small-text">{busy ? 'Hava durumu alınıyor…' : err ? 'Hava durumu alınamadı · dokun, yeniden dene' : navigator.onLine ? 'Hava durumu…' : 'Hava durumu için internet gerekiyor'}</span>
        )}
      </button>
      {open === 'wx' && <WeatherSheet project={project} w={w} err={err} busy={busy} canEdit={canEdit} onRefresh={() => void refresh(true)} onLocation={() => setOpen('loc')} onClose={() => setOpen(null)} />}
      {open === 'loc' && <LocationSheet project={project} onClose={() => setOpen(null)} />}
    </>
  )
}

function WeatherSheet({ project, w, err, busy, canEdit, onRefresh, onLocation, onClose }: { project: Unit; w: Weather | null; err: string; busy: boolean; canEdit: boolean; onRefresh: () => void; onLocation: () => void; onClose: () => void }) {
  const info = w ? wxInfo(w.current.code, w.current.isDay) : null
  const day = (d: string, i: number) => (i === 0 ? 'Bugün' : i === 1 ? 'Yarın' : new Date(d + 'T12:00').toLocaleDateString('tr', { weekday: 'long' }))
  const hm = (iso: string) => iso.slice(11, 16)
  return (
    <BottomSheet title={`Hava durumu · ${project.place ?? 'Şantiye'}`} onClose={onClose} testid="wx-sheet">
      {!w ? (
        <p className="muted small-text">{busy ? 'Alınıyor…' : err || 'Henüz veri yok.'}</p>
      ) : (
        <>
          <div className="wx-now">
            <span className="wx-big" aria-hidden="true">
              {info!.icon}
            </span>
            <div>
              <b className="wx-big-temp">{t0(w.current.temp)}</b>
              <div>{info!.label}</div>
              <small className="muted">
                Hissedilen {t0(w.current.feels)} · Nem %{Math.round(w.current.humidity)} · Rüzgar {Math.round(w.current.wind)} km/sa
                {w.current.gust ? ` (hamle ${Math.round(w.current.gust)})` : ''}
              </small>
            </div>
          </div>

          <h4 className="section-label">24 SAAT</h4>
          <div className="wx-hours" data-testid="wx-hours">
            {w.hourly.map((h, i) => {
              const hi = wxInfo(h.code, h.isDay)
              return (
                <div key={h.time} className="wx-hour">
                  <small>{i === 0 ? 'Şimdi' : hm(h.time)}</small>
                  <span aria-label={hi.label} title={hi.label}>
                    {hi.icon}
                  </span>
                  <b>{t0(h.temp)}</b>
                  <small className={h.prob >= 50 ? 'wx-rain' : 'muted'}>💧%{h.prob}</small>
                  <small className="muted">{Math.round(h.wind)}</small>
                </div>
              )
            })}
          </div>
          <small className="muted">Rüzgar km/sa</small>

          <h4 className="section-label">7 GÜN</h4>
          <ul className="wx-days" data-testid="wx-days">
            {w.daily.map((d, i) => {
              const di = wxInfo(d.code)
              return (
                <li key={d.date} className="wx-day">
                  <span className="wx-dname">{day(d.date, i)}</span>
                  <span className="wx-dicon" title={di.label} aria-label={di.label}>
                    {di.icon}
                  </span>
                  <span className={`wx-dprob${d.prob >= 50 ? ' wx-rain' : ''}`}>💧%{d.prob}</span>
                  <span className="wx-dwind muted">💨 {Math.round(d.wind)}</span>
                  <span className="wx-drange">
                    <span className="muted">{t0(d.min)}</span> <b>{t0(d.max)}</b>
                  </span>
                </li>
              )
            })}
          </ul>
          <p className="muted small-text">
            Gün doğumu {hm(w.daily[0].sunrise)} · gün batımı {hm(w.daily[0].sunset)} · Güncellendi {new Date(w.at).toLocaleTimeString('tr', { hour: '2-digit', minute: '2-digit' })}
            {!navigator.onLine && ' (çevrimdışı — son alınan tahmin)'}
          </p>
        </>
      )}
      <div className="seg">
        <button className="btn grow" onClick={onRefresh} disabled={busy || !navigator.onLine}>
          {busy ? 'Yenileniyor…' : 'Yenile'}
        </button>
        {canEdit && (
          <button className="btn grow" onClick={onLocation} data-testid="wx-change-loc">
            Konumu değiştir
          </button>
        )}
      </div>
      <p className="muted small-text wx-credit">
        Hava verisi: <a href="https://open-meteo.com/" target="_blank" rel="noopener noreferrer">Open-Meteo.com</a>
      </p>
    </BottomSheet>
  )
}

/** Proje konumu: telefonun konumu ya da ilçe/şehir araması */
export function LocationSheet({ project, onClose }: { project: Unit; onClose: () => void }) {
  const [q, setQ] = useState('')
  const [res, setRes] = useState<Place[] | null>(null)
  const [msg, setMsg] = useState('')
  const [busy, setBusy] = useState(false)
  const save = async (lat: number, lon: number, place: string) => {
    await patch<Unit>('units', project.id, { lat: Math.round(lat * 10000) / 10000, lon: Math.round(lon * 10000) / 10000, place: place.trim() || 'Şantiye' })
    onClose()
  }
  const useMine = () => {
    if (!navigator.geolocation) return setMsg('Bu cihaz konum vermiyor; aşağıdan ilçe ya da şehir ara.')
    setBusy(true)
    setMsg('Konum alınıyor…')
    navigator.geolocation.getCurrentPosition(
      async (p) => {
        setBusy(false)
        await save(p.coords.latitude, p.coords.longitude, q.trim() || project.place || 'Şantiye konumu')
      },
      (e) => {
        setBusy(false)
        setMsg(e.code === 1 ? 'Konum izni verilmedi. Tarayıcı ayarlarından izin ver ya da aşağıdan ara.' : 'Konum alınamadı; aşağıdan ilçe ya da şehir ara.')
      },
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 60000 },
    )
  }
  const search = async () => {
    if (q.trim().length < 2) return
    setBusy(true)
    setMsg('')
    try {
      const r = await searchPlace(q)
      setRes(r)
      if (!r.length) setMsg('Bulunamadı. İlçe ya da şehir adını dene (ör. Kartal, Gebze).')
    } catch {
      setMsg(navigator.onLine ? 'Arama yapılamadı.' : 'Arama için internet gerekiyor.')
    } finally {
      setBusy(false)
    }
  }
  const has = typeof project.lat === 'number'
  return (
    <BottomSheet title="Proje konumu" onClose={onClose} testid="loc-sheet">
      <p className="muted small-text">Hava durumu bu konuma göre gösterilir. Projeyi paylaştığın kişiler de aynı konumu görür.</p>
      {has && (
        <p className="small-text">
          Şu an: <b>{project.place}</b> <small className="muted">({project.lat!.toFixed(3)}, {project.lon!.toFixed(3)})</small>
        </p>
      )}
      <button className="btn primary wide" onClick={useMine} disabled={busy} data-testid="loc-mine">
        <Icon name="pin" size={18} /> Şu anki konumumu kullan (şantiyedeysen)
      </button>
      <div className="or-line" style={{ margin: '12px 0' }}>
        <span>ya da ara</span>
      </div>
      <form
        className="inline-add no-margin"
        onSubmit={(e) => {
          e.preventDefault()
          void search()
        }}
      >
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="İlçe, şehir (ör. Kartal)" aria-label="Konum ara" data-testid="loc-q" />
        <button className="btn" disabled={busy || q.trim().length < 2} data-testid="loc-search">
          Ara
        </button>
      </form>
      {msg && <p className="small-text muted">{msg}</p>}
      {res && res.length > 0 && (
        <div className="menu-list">
          {res.map((p, i) => (
            <button key={i} onClick={() => void save(p.lat, p.lon, p.name)} data-testid="loc-result">
              <Icon name="pin" size={16} />
              <span className="grow">
                <b>{p.name}</b> <small className="muted">{p.admin}</small>
              </span>
            </button>
          ))}
        </div>
      )}
      {has && (
        <button className="link-btn small" onClick={async () => (await patch<Unit>('units', project.id, { lat: null, lon: null, place: null }), onClose())}>
          Konumu kaldır
        </button>
      )}
    </BottomSheet>
  )
}
