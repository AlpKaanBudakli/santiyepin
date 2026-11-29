import { useEffect, useState } from 'react'
import { loadPref, savePref } from './data'

/** Hava verisi: Open-Meteo (anahtarsız, ücretsiz; CC BY 4.0 — kaynak gösterilir) */
export interface Weather {
  at: number
  current: { temp: number; feels: number; code: number; wind: number; gust: number | null; precip: number; humidity: number; isDay: boolean }
  hourly: { time: string; temp: number; code: number; prob: number; wind: number; isDay: boolean }[]
  daily: { date: string; code: number; min: number; max: number; prob: number; wind: number; precip: number; sunrise: string; sunset: string }[]
}

const TTL = 30 * 60 * 1000

export async function fetchWeather(lat: number, lon: number): Promise<Weather> {
  const q = new URLSearchParams({
    latitude: lat.toFixed(4),
    longitude: lon.toFixed(4),
    current: 'temperature_2m,apparent_temperature,weather_code,wind_speed_10m,wind_gusts_10m,precipitation,relative_humidity_2m,is_day',
    hourly: 'temperature_2m,precipitation_probability,weather_code,wind_speed_10m,is_day',
    daily: 'weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max,wind_speed_10m_max,precipitation_sum,sunrise,sunset',
    timezone: 'auto',
    forecast_days: '7',
    wind_speed_unit: 'kmh',
  })
  const r = await fetch(`https://api.open-meteo.com/v1/forecast?${q}`)
  if (!r.ok) throw new Error(`Hava durumu alınamadı (${r.status})`)
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const j: any = await r.json()
  const c = j.current
  const nowIso = String(c.time).slice(0, 13)
  const start = Math.max(0, (j.hourly.time as string[]).findIndex((t) => t.slice(0, 13) >= nowIso))
  return {
    at: Date.now(),
    current: { temp: c.temperature_2m, feels: c.apparent_temperature, code: c.weather_code, wind: c.wind_speed_10m, gust: c.wind_gusts_10m ?? null, precip: c.precipitation, humidity: c.relative_humidity_2m, isDay: !!c.is_day },
    hourly: (j.hourly.time as string[]).slice(start, start + 24).map((t, k) => {
      const i = start + k
      return { time: t, temp: j.hourly.temperature_2m[i], code: j.hourly.weather_code[i], prob: j.hourly.precipitation_probability[i] ?? 0, wind: j.hourly.wind_speed_10m[i], isDay: !!j.hourly.is_day[i] }
    }),
    daily: (j.daily.time as string[]).map((d, i) => ({
      date: d,
      code: j.daily.weather_code[i],
      min: j.daily.temperature_2m_min[i],
      max: j.daily.temperature_2m_max[i],
      prob: j.daily.precipitation_probability_max[i] ?? 0,
      wind: j.daily.wind_speed_10m_max[i],
      precip: j.daily.precipitation_sum[i] ?? 0,
      sunrise: j.daily.sunrise[i],
      sunset: j.daily.sunset[i],
    })),
  }
}

export interface Place {
  name: string
  admin: string
  lat: number
  lon: number
}
/** İlçe / şehir araması: önce Türkiye, ilçe merkezleri ve büyük yerleşimler öne; "Kartal, İstanbul" gibi il de yazılabilir */
export async function searchPlace(q: string): Promise<Place[]> {
  const [namePart, ...rest] = q.split(',').map((x) => x.trim()).filter(Boolean)
  let name = namePart ?? ''
  let region = rest.join(' ')
  const words = name.split(/\s+/)
  if (!region && words.length > 1) {
    // "Kartal İstanbul" → ad: Kartal, il: İstanbul (il sonuçta eşleşmezse yok sayılır)
    region = words[words.length - 1]
    name = words.slice(0, -1).join(' ')
  }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const get = async (n: string, cc?: string): Promise<any[]> => {
    const prm = new URLSearchParams({ name: n, count: '20', language: 'tr', format: 'json' })
    if (cc) prm.set('countryCode', cc)
    const r = await fetch(`https://geocoding-api.open-meteo.com/v1/search?${prm}`)
    if (!r.ok) throw new Error('Arama yapılamadı')
    return (await r.json()).results ?? []
  }
  let list = await get(name, 'TR')
  if (!list.length && region) {
    list = await get(`${name} ${region}`, 'TR')
    region = ''
  }
  if (!list.length) list = await get(q.trim())
  const lower = (x: string | undefined) => (x ?? '').toLocaleLowerCase('tr')
  if (region) {
    const f = list.filter((x) => lower(x.admin1).startsWith(lower(region)) || lower(x.admin2).startsWith(lower(region)))
    if (f.length) list = f
  }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const score = (x: any) =>
    (lower(x.admin2) === lower(x.name) ? 4 : 0) + (/^PPL(A\d?|C)$/.test(x.feature_code ?? '') ? 3 : 0) + Math.log10((x.population ?? 0) + 1) / 2 + (x.country_code === 'TR' ? 1 : 0)
  list.sort((a, b) => score(b) - score(a))
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return list.slice(0, 8).map((x: any) => ({
    name: x.name,
    admin: [x.admin2 && lower(x.admin2) !== lower(x.name) ? x.admin2 : null, x.admin1, x.country_code === 'TR' ? null : x.country].filter(Boolean).join(', '),
    lat: x.latitude,
    lon: x.longitude,
  }))
}

const key = (lat: number, lon: number) => `wx:${lat.toFixed(2)},${lon.toFixed(2)}`

/** Projenin havası: önbellekten hemen gösterir, 30 dakikadan eskiyse ve internet varsa yeniler. */
export function useWeather(lat: number | null | undefined, lon: number | null | undefined) {
  const has = typeof lat === 'number' && typeof lon === 'number'
  const [w, setW] = useState<Weather | null>(() => (has ? loadPref<Weather | null>(key(lat!, lon!), null) : null))
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const refresh = async (force = false) => {
    if (!has) return
    const cached = loadPref<Weather | null>(key(lat!, lon!), null)
    if (cached) setW(cached)
    if (!force && cached && Date.now() - cached.at < TTL) return
    if (!navigator.onLine) return
    setBusy(true)
    try {
      const n = await fetchWeather(lat!, lon!)
      savePref(key(lat!, lon!), n)
      setW(n)
      setErr('')
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }
  useEffect(() => {
    setW(has ? loadPref<Weather | null>(key(lat!, lon!), null) : null)
    void refresh()
    const t = window.setInterval(() => void refresh(), TTL)
    return () => window.clearInterval(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lat, lon])
  return { w, err, busy, refresh }
}

/** WMO hava kodu → Türkçe ad ve simge */
export function wxInfo(code: number, isDay = true): { label: string; icon: string } {
  const d = (day: string, night: string) => (isDay ? day : night)
  if (code === 0) return { label: 'Açık', icon: d('☀️', '🌙') }
  if (code === 1) return { label: 'Çoğunlukla açık', icon: d('🌤️', '🌙') }
  if (code === 2) return { label: 'Parçalı bulutlu', icon: d('⛅', '☁️') }
  if (code === 3) return { label: 'Kapalı', icon: '☁️' }
  if (code === 45 || code === 48) return { label: 'Sisli', icon: '🌫️' }
  if (code >= 51 && code <= 55) return { label: 'Çisenti', icon: '🌦️' }
  if (code === 56 || code === 57) return { label: 'Donan çisenti', icon: '🌧️' }
  if (code === 61) return { label: 'Hafif yağmur', icon: '🌦️' }
  if (code === 63) return { label: 'Yağmur', icon: '🌧️' }
  if (code === 65) return { label: 'Kuvvetli yağmur', icon: '🌧️' }
  if (code === 66 || code === 67) return { label: 'Donan yağmur', icon: '🌧️' }
  if (code === 71) return { label: 'Hafif kar', icon: '🌨️' }
  if (code === 73) return { label: 'Kar', icon: '🌨️' }
  if (code === 75) return { label: 'Yoğun kar', icon: '❄️' }
  if (code === 77) return { label: 'Kar taneleri', icon: '🌨️' }
  if (code >= 80 && code <= 82) return { label: code === 82 ? 'Kuvvetli sağanak' : 'Sağanak', icon: '🌧️' }
  if (code === 85 || code === 86) return { label: 'Kar sağanağı', icon: '🌨️' }
  if (code === 95) return { label: 'Gök gürültülü sağanak', icon: '⛈️' }
  if (code === 96 || code === 99) return { label: 'Dolulu fırtına', icon: '⛈️' }
  return { label: 'Bilinmiyor', icon: '🌡️' }
}

export const t0 = (n: number) => `${Math.round(n)}°`
