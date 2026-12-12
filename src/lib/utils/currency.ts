import type { CurrencyCode } from '@/types'

const FORMATTERS: Record<CurrencyCode, Intl.NumberFormat> = {
  TRY: new Intl.NumberFormat('tr-TR', { style: 'currency', currency: 'TRY', maximumFractionDigits: 2 }),
  USD: new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 2 }),
  EUR: new Intl.NumberFormat('de-DE', { style: 'currency', currency: 'EUR', maximumFractionDigits: 2 }),
  GBP: new Intl.NumberFormat('en-GB', { style: 'currency', currency: 'GBP', maximumFractionDigits: 2 }),
}

const COMPACT_FORMATTERS: Record<CurrencyCode, Intl.NumberFormat> = {
  TRY: new Intl.NumberFormat('tr-TR', { style: 'currency', currency: 'TRY', maximumFractionDigits: 2 }),
  USD: new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 2 }),
  EUR: new Intl.NumberFormat('de-DE', { style: 'currency', currency: 'EUR', maximumFractionDigits: 2 }),
  GBP: new Intl.NumberFormat('en-GB', { style: 'currency', currency: 'GBP', maximumFractionDigits: 2 }),
}

/* ── Tutarları gizle (gizlilik modu) ───────────────────────────────────────
   Açıkken TÜM para biçimlendiricileri tutar yerine "₺•••" döndürür — kalabalık
   bir yerde ekranı açarken ya da ekran paylaşırken. Tek nokta: bileşenler
   tutarı bu fonksiyonlarla bastığı için ayrı ayrı gizlenmeleri gerekmez.
   Bayrak modül düzeyindedir; değişince uygulama gövdesi yeniden kurulur ki
   bellekteki (useMemo) biçimlenmiş değerler de yenilensin (PrivacyProvider). */
let amountsHidden = false

export function setAmountsHidden(hidden: boolean): void {
  amountsHidden = hidden
}

export function areAmountsHidden(): boolean {
  return amountsHidden
}

const masked = (currency: CurrencyCode) => `${getCurrencySymbol(currency)}•••`

export function formatCurrency(amount: number, currency: CurrencyCode = 'TRY'): string {
  if (amountsHidden) return masked(currency)
  // NaN/Infinity guard: bozuk bir hesaplama UI'da "₺NaN" olarak görünmesin
  return FORMATTERS[currency].format(Number.isFinite(amount) ? amount : 0)
}

// İşaretli tutar: negatifte U+2212 (−), pozitif/sıfırda +. Tüm uygulamada
// tutarlı işaret gösterimi için tek kaynak.
export function formatSigned(v: number, currency: CurrencyCode = 'TRY'): string {
  return `${v < 0 ? '−' : '+'}${formatCurrency(Math.abs(v), currency)}`
}

/** Yüzde sayısı — ondalık ayracı VİRGÜL (tr-TR), para biçimiyle aynı dil.
 *  Yüzde işaretinin yeri (%12,5 / 12,5%) ve işaret (+/−) çağıranda kalır;
 *  burada yalnız sayı biçimlenir. `toFixed` İngilizce nokta üretiyordu:
 *  arayüzde "0.0%" gibi yazılar çıkıyordu (12 Ara 2026 denetimi). */
export function formatPercentNumber(value: number, digits = 1): string {
  const v = Number.isFinite(value) ? value : 0
  return v.toLocaleString('tr-TR', { minimumFractionDigits: digits, maximumFractionDigits: digits })
}

// Tutar inputları için canlı maske: yazarken TR biçimi uygular
// (binlik = nokta, ondalık = virgül). Kural: virgül ondalık ayracıdır
// (ilk virgül geçerli, en fazla 2 hane); kullanıcının yazdığı noktalar
// binlik ayracı sayılır ve gruplar yeniden hesaplanır.
//
// İstisna — nokta ondalık: virgül yoksa ve TEK nokta sonda 0–2 haneyle
// bitiyorsa ("1234.56", "12.5", "12.") ve bu geçerli bir TR binlik gruplaması
// değilse ("1.234" değil), nokta ondalık sayılır. Tam kısım 3 haneden uzunsa
// ("1234.56") TR gruplamasının başlangıcı olamaz → "1.234,56"e çevrilir; kısaysa
// ("12.5") kullanıcı TR usulü "1.234" yazıyor da olabilir, nokta olduğu gibi
// bırakılır (parseCurrencyInput "12.5"i 12,5 okur; bir hane daha gelince
// "1.234" gruplamaya döner). `prev` verilirse silme ayırt edilir: maskenin
// koyduğu binlik noktası silmeyle ondalığa dönüşmez ("1.234" → "1.23" → "123").
const DOT_DECIMAL  = /^(\d*)\.(\d{0,2})$/
const TR_GROUPED   = /^\d{1,3}(\.\d{3})+$/

function dotDecimalParts(raw: string): [string, string] | null {
  const body = raw.replace(/[^0-9.,]/g, '')
  if (body.includes(',') || TR_GROUPED.test(body)) return null
  const m = DOT_DECIMAL.exec(body)
  return m && m[1] ? [m[1], m[2]] : null
}

/** raw, prev'den yalnız karakter SİLİNEREK mi elde edildi */
function isDeletion(prev: string, raw: string): boolean {
  if (raw.length >= prev.length) return false
  let i = 0
  for (const ch of prev) if (i < raw.length && raw[i] === ch) i++
  return i === raw.length
}

export function formatCurrencyInputLive(raw: string, prev?: string): string {
  const negative = raw.trimStart().startsWith('-')
  const sign     = negative ? '-' : ''

  const dot = dotDecimalParts(raw)
  // Silmede nokta yalnız önceki değer de nokta-ondalıksa ondalık kalır
  if (dot && !(prev !== undefined && isDeletion(prev, raw) && !dotDecimalParts(prev))) {
    const intRaw = dot[0].replace(/^0+(?=\d)/, '')
    if (intRaw.length > 3) {
      return sign + intRaw.replace(/\B(?=(\d{3})+(?!\d))/g, '.') + ',' + dot[1]
    }
    return sign + intRaw + '.' + dot[1]
  }

  const cleaned  = raw.replace(/[^0-9,]/g, '')
  if (!cleaned) return sign
  const commaIdx = cleaned.indexOf(',')
  const hasComma = commaIdx !== -1
  const intRaw   = (hasComma ? cleaned.slice(0, commaIdx) : cleaned).replace(/^0+(?=\d)/, '')
  const decRaw   = hasComma ? cleaned.slice(commaIdx + 1).replace(/,/g, '').slice(0, 2) : ''
  const grouped  = intRaw.replace(/\B(?=(\d{3})+(?!\d))/g, '.')
  return sign + grouped + (hasComma ? ',' + decRaw : '')
}

// Ayraçsız ham tutar biçimi ("1234,56": rakam + tek virgül, işaretsiz).
// İşlem formunun büyük tutar alanı, taksit ve kategori payı alanları bu biçimi
// tutar; binlik noktalarını ekranda kendileri ekler. Girdi önce
// formatCurrencyInputLive'dan geçer, böylece CurrencyInput ile AYNI kural
// uygulanır: uzun nokta-ondalık ("1234.56") virgüle çevrilir, TR binlik
// noktaları ("1.234", "1.234,56") atılır. Kısa tam kısımlı nokta-ondalık
// ("12.5", "0.99") CurrencyInput'taki gibi olduğu gibi kalır (parseCurrencyInput
// 12,5 okur); bir hane daha gelirse ("1.234") binliğe döner — TR usulü noktalı
// yazım bozulmaz. Eskiden nokta düpedüz siliniyordu: "12.50" 1.250 oluyordu.
export function toRawAmountInput(typed: string): string {
  const live = formatCurrencyInputLive(typed).replace(/^-/, '')
  if (!live.includes(',') && DOT_DECIMAL.test(live) && !TR_GROUPED.test(live)) return live
  return live.replace(/\./g, '')
}

// Kayıtlı bir sayıyı düzenleme inputuna TR biçiminde seed etmek için
// ("1.234,56"). String(n) kullanmayın: JS'in nokta ondalığı ("1234.5")
// maske tarafından binlik sanılır.
export function formatNumberForInput(n: number): string {
  if (!Number.isFinite(n)) return ''
  return new Intl.NumberFormat('tr-TR', { maximumFractionDigits: 2 }).format(n)
}

export function parseCurrencyInput(raw: string): number {
  const negative = raw.trimStart().startsWith('-')
  const abs = raw.trimStart().replace(/^-/, '').trim()
  // "1.234,56" (TR): dots are thousands separators → remove them, comma is decimal
  // "1.234" / "1.234.567" (TR): dot-grouped thousands with no comma → strip dots
  // "1234.56" (EN): dot is decimal → keep as-is
  const normalized = abs.includes(',')
    ? abs.replace(/\./g, '').replace(',', '.')
    : /^\d{1,3}(\.\d{3})+$/.test(abs)
      ? abs.replace(/\./g, '')
      : abs
  const n = parseFloat(normalized)
  if (isNaN(n)) return 0
  const rounded = Math.round(n * 100) / 100
  return negative ? -rounded : rounded
}

// Kuruşsuz (tam sayı) para birimi — dar alanlar (kenar çubuğu bakiyesi) için.
// Değer yuvarlanır; hassas kuruş gösterimi için formatCurrency kullanın.
const WHOLE_FORMATTERS: Record<CurrencyCode, Intl.NumberFormat> = {
  TRY: new Intl.NumberFormat('tr-TR', { style: 'currency', currency: 'TRY', maximumFractionDigits: 0 }),
  USD: new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 }),
  EUR: new Intl.NumberFormat('de-DE', { style: 'currency', currency: 'EUR', maximumFractionDigits: 0 }),
  GBP: new Intl.NumberFormat('en-GB', { style: 'currency', currency: 'GBP', maximumFractionDigits: 0 }),
}

export function formatWhole(amount: number, currency: CurrencyCode = 'TRY'): string {
  if (amountsHidden) return masked(currency)
  return WHOLE_FORMATTERS[currency].format(Number.isFinite(amount) ? amount : 0)
}

export function formatCompact(amount: number, currency: CurrencyCode = 'TRY'): string {
  if (amountsHidden) return masked(currency)
  if (Math.abs(amount) >= 1_000_000) {
    const numStr = new Intl.NumberFormat('tr-TR', { maximumFractionDigits: 1 }).format(amount / 1_000_000)
    return `${getCurrencySymbol(currency)}${numStr} Mn`
  }
  return COMPACT_FORMATTERS[currency].format(amount)
}

// Grafik eksenleri için gerçek "compact" gösterim: dar eksen sütununa sığar.
// ör. 125.000 → "₺125B", 1.200.000 → "₺1,2Mn". (formatCompact <1M'de tam
// biçime düştüğü ve eksende kırpıldığı için ayrı bir fonksiyon.)
export function formatAxisCompact(v: number, currency: CurrencyCode = 'TRY'): string {
  if (amountsHidden) return '•••'
  const sym = getCurrencySymbol(currency)
  const abs = Math.abs(v)
  const sign = v < 0 ? '-' : ''
  if (abs >= 1_000_000) {
    const n = new Intl.NumberFormat('tr-TR', { maximumFractionDigits: 1 }).format(abs / 1_000_000)
    return `${sign}${sym}${n}Mn`
  }
  if (abs >= 1_000) {
    // 10 binin altında bir ondalık: 1.500 "₺2B" değil "₺1,5B" görünsün
    const n = new Intl.NumberFormat('tr-TR', { maximumFractionDigits: abs < 10_000 ? 1 : 0 }).format(abs / 1_000)
    return `${sign}${sym}${n}B`
  }
  return `${sign}${sym}${abs}`
}

export function getCurrencySymbol(currency: CurrencyCode): string {
  const map: Record<CurrencyCode, string> = { TRY: '₺', USD: '$', EUR: '€', GBP: '£' }
  return map[currency]
}
