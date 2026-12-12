import { supabase } from './supabase'
import type { TefasFundPrice } from '@/types'

/* ── Son bilinen fon / hisse fiyatları (bulutta, migration 0040) ─────────────
   Cihazdaki son fiyat (last-prices) yalnız o cihazda: yeni ya da temizlenmiş
   bir cihazda TEFAS kapalıyken fon 0 / "fiyat bekleniyor" görünüyordu (12 Ara
   2026 Takasbank bakımı). Başarıyla alınan fiyat buraya da yazılır; kaynak
   cevap vermediğinde eksik kodlar buradan doldurulur. Oturum yoksa, tablo
   henüz yoksa ya da ağ hatasında sessizce geçilir. */

const CODE_RE = /^[A-Z0-9:._-]{1,40}$/
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)

/** Buluttan gelen kaydı doğrular; yalnız bilinen alanlar alınır. */
export function parseFundPrice(code: string, raw: unknown): TefasFundPrice | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const o = raw as Record<string, unknown>
  if (!isNum(o.price) || o.price <= 0 || typeof o.date !== 'string' || !DATE_RE.test(o.date)) return null
  return {
    code,
    name: typeof o.name === 'string' ? o.name.slice(0, 200) : code,
    price: o.price,
    ...(isNum(o.prevPrice) && o.prevPrice > 0 ? { prevPrice: o.prevPrice } : {}),
    date: o.date,
  }
}

async function signedIn(): Promise<boolean> {
  try {
    const { data } = await supabase.auth.getSession()
    return !!data.session
  } catch { return false }
}

/** Verilen kodların buluttaki son fiyatı (bulunanlar). */
export async function readCloudFundPrices(codes: readonly string[]): Promise<Record<string, TefasFundPrice>> {
  const valid = [...new Set(codes)].filter(c => CODE_RE.test(c))
  if (!valid.length || !(await signedIn())) return {}
  try {
    const { data, error } = await supabase.from('fund_prices').select('code, data').in('code', valid)
    if (error || !Array.isArray(data)) return {}
    const out: Record<string, TefasFundPrice> = {}
    for (const row of data as { code: string; data: unknown }[]) {
      const fp = parseFundPrice(row.code, row.data)
      if (fp) out[row.code] = fp
    }
    return out
  } catch { return {} }
}

/** Taze fiyatları buluta yazar (daha eski tarihli kayıt eskiyi ezmez). */
export async function writeCloudFundPrices(prices: Record<string, TefasFundPrice>): Promise<void> {
  const rows: Record<string, TefasFundPrice> = {}
  for (const [code, fp] of Object.entries(prices)) {
    const clean = CODE_RE.test(code) ? parseFundPrice(code, fp) : null
    if (clean) rows[code] = clean
  }
  if (!Object.keys(rows).length || !(await signedIn())) return
  try {
    await supabase.rpc('put_fund_prices', { p_rows: rows })
  } catch { /* best-effort */ }
}
