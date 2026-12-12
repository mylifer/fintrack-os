/* ── Yatırım varlığı logoları ───────────────────────────────────────────────
 * Fon, hisse ve kripto için logonun alınacağı alan adı (favicon servisi,
 * bkz. lib/favicon.ts). Altın ve döviz için ağ isteği yoktur: döviz bayrakla,
 * altın uygulamanın kendi çizimiyle gösterilir.
 *
 * Fonlarda logo, fonun TEFAS adındaki portföy şirketinden gelir (ör. TP2: "TERA
 * PORTFÖY PARA PİYASASI FONU" → teraportfoy.com). Liste elle doğrulandı: her
 * alan adı Google favicon servisinde gerçek bir logo döndürüyor (Ara 2026).
 * Portföy şirketinin kendi logosu yoksa bağlı olduğu bankanınki kullanılır.
 *
 * iOS karşılığı: ios/FinTrackKit/Sources/FinTrackCore/AssetLogos.swift —
 * iki liste aynı tutulur.
 * ------------------------------------------------------------------------- */

/** Türkçe harfleri sadeleştirip küçük harfe çevirir (eşleştirme için). */
export function foldTr(s: string): string {
  return s
    .normalize('NFC')
    .replace(/İ/g, 'i').replace(/I/g, 'ı')
    .toLowerCase()
    .replace(/ı/g, 'i').replace(/ş/g, 's').replace(/ğ/g, 'g')
    .replace(/ü/g, 'u').replace(/ö/g, 'o').replace(/ç/g, 'c')
    .replace(/\s+/g, ' ')
}

/** [sadeleştirilmiş addaki desen, alan adı] — ilk eşleşen kazanır. */
export const FUND_MANAGERS: ReadonlyArray<readonly [RegExp, string]> = [
  [/\btacirler\b/, 'tacirler.com.tr'],
  [/\bak portfoy/, 'akportfoy.com.tr'],
  [/\bis portfoy/, 'isportfoy.com.tr'],
  [/\bgaranti( bbva)? portfoy/, 'garantibbvaportfoy.com.tr'],
  [/\byapi kredi portfoy/, 'yapikredi.com.tr'],
  [/\bziraat portfoy/, 'ziraatportfoy.com.tr'],
  [/\bvakif portfoy/, 'vakifbank.com.tr'],
  [/\bhalk portfoy/, 'halkbank.com.tr'],
  [/\bqnb\b/, 'qnbportfoy.com'],
  [/\bistanbul portfoy/, 'istanbulportfoy.com'],
  [/\bazimut\b/, 'azimutportfoy.com'],
  [/\bmarmara capital/, 'marmaracapital.com.tr'],
  [/\bhedef portfoy/, 'hedefportfoy.com.tr'],
  [/\bteb portfoy/, 'tebportfoy.com.tr'],
  [/\bing portfoy/, 'ingbank.com.tr'],
  [/\bkuveyt turk/, 'kuveytturk.com.tr'],
  [/\balbaraka\b/, 'albarakaportfoy.com.tr'],
  [/\bata portfoy/, 'ataportfoy.com.tr'],
  [/\bgedik\b/, 'gedik.com'],
  [/\boyak portfoy/, 'oyakyatirim.com.tr'],
  [/\bneo portfoy/, 'neoportfoy.com.tr'],
  [/\bpusula portfoy/, 'pusulaportfoy.com.tr'],
  [/\brota portfoy/, 'rotaportfoy.com.tr'],
  [/\bunlu portfoy/, 'unluco.com'],
  [/\btera portfoy/, 'teraportfoy.com'],
  [/\bfiba portfoy/, 'fibaportfoy.com.tr'],
  [/\bseker portfoy/, 'sekerbank.com.tr'],
  [/\binveo\b/, 'inveoportfoy.com'],
  [/\bstrateji portfoy/, 'stratejiportfoy.com.tr'],
  [/\bhsbc\b/, 'hsbc.com.tr'],
  [/\baktif portfoy/, 'aktifbank.com.tr'],
  [/\bre-?pie\b/, 're-pie.com'],
  [/\bphillip\b/, 'phillipcapital.com.tr'],
  // Emeklilik şirketleri (BES fonları)
  [/\bagesa\b/, 'agesa.com.tr'],
  [/\banadolu hayat\b/, 'anadoluhayat.com.tr'],
  [/\ballianz\b/, 'allianz.com.tr'],
]

/** Kodu bilinen fonların portföy şirketi; addan ÖNCE bakılır: eski önbellekteki
 *  ya da TEFAS'taki eski ad ("Tacirler…") yanlış logo getirmesin. Kullanıcının fonları: TP2 ve THF Tera
 *  Portföy'ün (kullanıcı, 11 Ara 2026). */
export const FUND_CODE_DOMAINS: Readonly<Record<string, string>> = {
  TP2: 'teraportfoy.com',
  THF: 'teraportfoy.com',
}

/** BIST hisseleri: yalnız logosu doğrulanmış şirketler. */
export const STOCK_DOMAINS: Readonly<Record<string, string>> = {
  THYAO: 'turkishairlines.com', PGSUS: 'flypgs.com', ASELS: 'aselsan.com',
  GARAN: 'garantibbva.com.tr', AKBNK: 'akbank.com', ISCTR: 'isbank.com.tr',
  YKBNK: 'yapikredi.com.tr', HALKB: 'halkbank.com.tr', VAKBN: 'vakifbank.com.tr',
  BIMAS: 'bim.com.tr', MGROS: 'migros.com.tr', TUPRS: 'tupras.com.tr',
  FROTO: 'fordotosan.com.tr', SISE: 'sisecam.com.tr', TCELL: 'turkcell.com.tr',
  TTKOM: 'turktelekom.com.tr', ARCLK: 'arcelik.com', PETKM: 'petkim.com.tr',
  ENKAI: 'enka.com', VESTL: 'vestel.com.tr', AEFES: 'anadoluefes.com',
  CCOLA: 'cci.com.tr', DOAS: 'dogusotomotiv.com.tr', KRDMD: 'kardemir.com',
  ALARK: 'alarko.com.tr',
}

/** Kripto: sembol → resmî site */
export const CRYPTO_DOMAINS: Readonly<Record<string, string>> = {
  BTC: 'bitcoin.org', ETH: 'ethereum.org', USDT: 'tether.to', SOL: 'solana.com',
  BNB: 'binance.com', XRP: 'ripple.com', ADA: 'cardano.org', DOGE: 'dogecoin.com',
  AVAX: 'avax.network',
}

/** Fon adından portföy şirketinin alan adı; bilinmiyorsa null. */
export function fundManagerDomain(fundName: string | null | undefined): string | null {
  if (!fundName) return null
  const s = foldTr(fundName)
  for (const [re, domain] of FUND_MANAGERS) if (re.test(s)) return domain
  return null
}

/** Döviz bayrağı (yerel emoji; ağ isteği yok) */
export const CURRENCY_FLAGS: Readonly<Record<string, string>> = { USD: '🇺🇸', EUR: '🇪🇺', GBP: '🇬🇧' }

/**
 * Varlığın logo alan adı. `asset`: 'TEFAS:TP2', 'BIST:THYAO', 'CRYPTO:BTC'…
 * (kripto anahtarında borsa eki olabilir: 'CRYPTO:BTCUSDT' → BTC).
 * `name`: fon/hisse adı (TEFAS'tan); yalnız fonlarda kullanılır.
 */
export function assetLogoDomain(asset: string, name?: string | null): string | null {
  const i = asset.indexOf(':')
  if (i < 0) return null
  const prefix = asset.slice(0, i)
  const code = asset.slice(i + 1).toUpperCase()
  if (prefix === 'TEFAS') return FUND_CODE_DOMAINS[code] ?? fundManagerDomain(name)
  if (prefix === 'BIST') return STOCK_DOMAINS[code] ?? null
  if (prefix === 'CRYPTO') {
    const base = code.replace(/[-/]?(USDT|USD|TRY)$/, '') || code
    return CRYPTO_DOMAINS[base] ?? CRYPTO_DOMAINS[code] ?? null
  }
  return null
}

const FUND_ACRONYMS = new Set(['TL', 'BIST', 'ABD', 'BES', 'QNB', 'TEB', 'ING', 'HSBC', 'ETF', 'USD', 'EUR', 'KKM', 'OKS', 'ICBC', 'GSYF', 'GYF', 'BYF', 'S&P'])

/** TEFAS adları tamamı büyük harf gelir; baş harfler büyük yazılır. Kısaltmalar
 *  (TL, BIST, ABD, BES, QNB…) ve rakamlı sözcükler korunur, "ve/ile" küçük.
 *  Büyük-küçük karışık ad olduğu gibi kalır. (iOS: fundTitleCase) */
export function fundTitleCase(s: string): string {
  if (s !== s.toLocaleUpperCase('tr-TR')) return s
  return s.split(' ').map(word => {
    const letters = word.replace(/[^\p{L}]/gu, '')
    if (letters === 'VE' || letters === 'İLE') return word.toLocaleLowerCase('tr-TR')
    if (FUND_ACRONYMS.has(letters) || /\d/.test(word)) return word
    const low = word.toLocaleLowerCase('tr-TR')
    const i = low.search(/\p{L}/u)
    return i < 0 ? low : low.slice(0, i) + low[i].toLocaleUpperCase('tr-TR') + low.slice(i + 1)
  }).join(' ')
}
