import { supabase } from './supabase'
import type { PriceData } from '@/types'

/* ── Ortak fiyat kaydı (migration 0036) ────────────────────────────────────
   Web ve iOS aynı dakikada AYNI fiyatı kullansın diye: o dakikada fiyatı ilk
   çeken cihaz kaydı buluta yazar, öteki cihaz onu okur. Dakikayı sunucu
   saati belirler. Oturum yoksa, sunucu hazır değilse ya da ağ hatasında
   sessizce canlı fiyata düşülür (fiyat göstermek her zaman öncelikli). */

const NUM_KEYS = [
  'usdTry', 'eurTry', 'gbpTry', 'goldGramTry', 'goldQuarterTry', 'goldHalfTry', 'goldFullTry',
  'bilezikGramTry', 'prevUsdTry', 'prevEurTry', 'prevGbpTry', 'prevGoldGramTry',
  'prevGoldQuarterTry', 'prevGoldHalfTry', 'prevGoldFullTry', 'prevBilezikGramTry', 'updatedAt',
] as const

/** Buluttan gelen kaydı doğrular; yalnız bilinen sayı alanları alınır. */
export function parseSnapshot(raw: unknown): PriceData | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const o = raw as Record<string, unknown>
  const out: Record<string, number> = {}
  for (const k of NUM_KEYS) {
    const v = o[k]
    if (typeof v === 'number' && Number.isFinite(v)) out[k] = v
  }
  if (!(out.usdTry > 0) || !(out.eurTry > 0) || !(out.gbpTry > 0) || !(out.goldGramTry > 0)) return null
  if (!(out.updatedAt > 0)) out.updatedAt = Date.now()
  return out as unknown as PriceData
}

/** Buluta yalnız fiyat alanları gider (fazladan alan yok). */
export function snapshotPayload(p: PriceData): Record<string, number> {
  const out: Record<string, number> = {}
  const o = p as unknown as Record<string, unknown>
  for (const k of NUM_KEYS) {
    const v = o[k]
    if (typeof v === 'number' && Number.isFinite(v)) out[k] = v
  }
  return out
}

async function signedIn(): Promise<boolean> {
  try {
    const { data } = await supabase.auth.getSession()
    return !!data.session
  } catch { return false }
}

/** Bu dakikanın ortak kaydı; yoksa ya da okunamazsa null. */
export async function readSharedPrices(): Promise<PriceData | null> {
  if (!(await signedIn())) return null
  try {
    const { data, error } = await supabase.rpc('get_price_snapshot')
    if (error) return null
    return parseSnapshot(data)
  } catch { return null }
}

/** Taze fiyatı yazar; dönen kayıt bu dakikayı kazanan cihazınkidir. Yazılamazsa
 *  kendi fiyatın döner. */
export async function writeSharedPrices(p: PriceData): Promise<PriceData> {
  if (!(await signedIn())) return p
  try {
    const { data, error } = await supabase.rpc('put_price_snapshot', { p_data: snapshotPayload(p) })
    if (error) return p
    return parseSnapshot(data) ?? p
  } catch { return p }
}

/** Her dakikanın başında (+3 sn) çalışan zamanlayıcı: iki cihaz aynı anda
 *  yenilesin. Temizleme fonksiyonu döner. */
export function everyMinute(fn: () => void): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined
  const schedule = () => {
    const ms = 60_000 - (Date.now() % 60_000) + 3_000
    timer = setTimeout(() => { fn(); schedule() }, ms)
  }
  schedule()
  return () => { if (timer) clearTimeout(timer) }
}
