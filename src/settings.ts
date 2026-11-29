import { useLiveQuery } from 'dexie-react-hooks'
import { MARK_COLORS, db, saveSetting } from './db'
import { STAMPS } from './shapes'

export interface Stamp {
  text: string
  color: string
}

/** Ayarı canlı okur; yoksa varsayılanı döner. */
export function useSetting<T>(key: string, fallback: T): T {
  const v = useLiveQuery(async () => (await db.settings.get(key))?.value as T | undefined, [key])
  return v === undefined || v === null ? fallback : v
}

export const useStamps = () => useSetting<Stamp[]>('stamps', STAMPS)
export const useColors = () => useSetting<string[]>('mark_colors', MARK_COLORS)
export const saveStamps = (s: Stamp[]) => saveSetting('stamps', s)
export const saveColors = (c: string[]) => saveSetting('mark_colors', c)
