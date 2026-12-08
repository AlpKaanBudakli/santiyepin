/** Supabase proje adresi ve tarayıcıda kullanılmak üzere yapılmış (herkese açık) anahtar. */
// VITE_SB_URL yalnızca testlerde (sahte sunucu) kullanılır
export const SUPABASE_URL = (import.meta.env.VITE_SB_URL as string | undefined) || 'https://qcbxnjaryuqtsfcsjvwb.supabase.co'
export const SUPABASE_KEY = 'sb_publishable_5lonu5Z_fIV1d9uXQN8wrw_IGPUjN0b'
