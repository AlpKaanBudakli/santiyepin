import Dexie, { type Table } from 'dexie'

/* Oturumun bir kopyası IndexedDB'de durur: uygulama kapalıyken servis çalışanı (Android arka plan eşitlemesi)
   da aynı oturumla gönderim yapabilsin. Sayfa da, servis çalışanı da hangisi daha yeniyse onu kullanır. */

class AuthDb extends Dexie {
  kv!: Table<{ k: string; v: string }, string>
  constructor() {
    super('santiyepin-auth')
    this.version(1).stores({ kv: 'k' })
  }
}
let adb: AuthDb | null = null
const store = () => (adb ??= new AuthDb())

export const idbGet = async (k: string) => {
  try {
    return (await store().kv.get(k))?.v ?? null
  } catch {
    return null
  }
}
export const idbSet = async (k: string, v: string) => {
  try {
    await store().kv.put({ k, v })
  } catch {
    /* yok say */
  }
}
export const idbDel = async (k: string) => {
  try {
    await store().kv.delete(k)
  } catch {
    /* yok say */
  }
}

/** İki oturum kopyasından süresi daha geç biteni (yani daha yeni yenileneni) seç */
export function newer(a: string | null, b: string | null): string | null {
  if (!a || !b) return a ?? b
  const exp = (x: string) => {
    try {
      return Number((JSON.parse(x) as { expires_at?: number }).expires_at) || 0
    } catch {
      return 0
    }
  }
  return exp(b) > exp(a) ? b : a
}
