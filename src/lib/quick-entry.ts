import { foldText } from '@/lib/auto-category'
import { parseCurrencyInput } from '@/lib/utils/currency'
import { toMajor, toMinor } from '@/lib/utils/money'
import type { CurrencyCode } from '@/types'

/* ── Tek cümleyle işlem ──────────────────────────────────────────────────────
   "Migros 250 Bonus", "dün Shell 1.500 Axess", "Bonus'tan Nakit'e 500",
   "Teknosa 12 bin 6 taksit" gibi bir cümleyi form alanlarına ayırır. Saf kural:
   kategori ve kişi burada seçilmez, form onları geçmişten bulur.

   iPhone karşılığı: FinTrackCore/QuickEntry.swift — ortak test setinde
   ("quick"). Kural değişirse ikisi aynı PR'da değişir.

   İlke: emin olunmayan şey uydurulmaz. İki hesaba uyan ad hesabı seçmez
   (`ambiguous`), anlaşılmayan kelime açıklamada kalır; kaydeden kullanıcıdır. */

export interface QuickAccount { id: string; name: string; currency: CurrencyCode }

export interface QuickEntry {
  /** null = cümlede tür ipucu yok (form gider sayar) */
  type: 'expense' | 'income' | 'transfer' | null
  /** "iade": eksi gider */
  refund: boolean
  amount: number | null
  /** Yalnız cümlede yazıyorsa */
  currency: CurrencyCode | null
  date: string | null
  accountId: string | null
  toAccountId: string | null
  installments: number | null
  description: string
  /** Birden çok hesaba uyan kelime ("Garanti") */
  ambiguous: string | null
}

const MONTHS = ['ocak', 'subat', 'mart', 'nisan', 'mayis', 'haziran', 'temmuz', 'agustos', 'eylul', 'ekim', 'kasim', 'aralik']
const WEEKDAYS = ['pazar', 'pazartesi', 'sali', 'carsamba', 'persembe', 'cuma', 'cumartesi']
const CURRENCY: Record<string, CurrencyCode> = {
  '₺': 'TRY', tl: 'TRY', try: 'TRY', lira: 'TRY',
  $: 'USD', usd: 'USD', dolar: 'USD',
  '€': 'EUR', eur: 'EUR', euro: 'EUR', avro: 'EUR',
  '£': 'GBP', gbp: 'GBP', sterlin: 'GBP',
}
const FROM = ['dan', 'den', 'tan', 'ten']
const TO = ['a', 'e', 'ya', 'ye']
const SUFFIXES = [...FROM, ...TO, 'da', 'de', 'ta', 'te', 'la', 'le', 'yla', 'yle', 'lik', 'luk', 'dir', 'nin', 'in', 'un', 'i', 'u']
/** Hesap adında geçse de tek başına hesabı anlatmayan kelimeler */
const GENERIC = new Set(['kart', 'karti', 'kredi', 'banka', 'bankasi', 'hesap', 'hesabi', 'para', 'tl', 'usd', 'eur', 'gbp', 've', 'ile'])
const VERBS = new Set(['aldim', 'odedim', 'harcadim', 'verdim', 'yaptim', 'cektim', 'ekle', 'harcama'])
const NUMBER = /^(\d{1,3}(\.\d{3})+(,\d{1,2})?|\d{1,9}([.,]\d{1,2})?)$/

interface Token { raw: string; f: string; used: boolean }
type Dir = 'from' | 'to' | null
interface Match { start: number; end: number; ids: string[]; dir: Dir; full: boolean }

/** "250tl", "₺250", "$20" → sayı ve para birimi ayrı kelime; baştaki/sondaki noktalama atılır. */
function tokenize(text: string): Token[] {
  const out: Token[] = []
  for (const word of text.split(/\s+/)) {
    const raw = word.replace(/^[("“”'’+-]+/, '').replace(/[.,;:!?)"“”'’]+$/, '')
    if (!raw) continue
    const parts = /^([₺$€£]?)(\d[\d.,]*)([₺$€£]|tl|try|lira|usd|eur|gbp)?$/i.exec(raw)
    const split = parts && (parts[1] || parts[3]) ? [parts[2], parts[1] || parts[3]] : [raw]
    for (const p of split) out.push({ raw: p, f: foldText(p).replace(/’/g, "'"), used: false })
  }
  return out
}

/** `f`, `word`'ün kendisi ya da ekli hâli mi ("bonustan", "bonus'la")? Eki döner. */
function suffixOf(f: string, word: string): string | null {
  if (f === word) return ''
  if (word.length < 3 || !f.startsWith(word)) return null
  const rest = f.slice(word.length).replace(/^'/, '')
  return SUFFIXES.includes(rest) ? rest : null
}
const dirOf = (suffix: string): Dir => FROM.includes(suffix) ? 'from' : TO.includes(suffix) ? 'to' : null

const currencyOf = (t: Token | undefined): CurrencyCode | null => {
  if (!t || t.used) return null
  const word = Object.keys(CURRENCY).find(w => suffixOf(t.f, w) !== null)
  return word ? CURRENCY[word] : null
}
const isNumber = (t: Token | undefined) => !!t && !t.used && NUMBER.test(t.f)

const pad = (n: number) => String(n).padStart(2, '0')
function isoDay(y: number, m: number, d: number): string | null {
  const dt = new Date(Date.UTC(y, m - 1, d))
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d ? `${y}-${pad(m)}-${pad(d)}` : null
}
const dayNumber = (iso: string) => Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10)) / 86_400_000
const addDays = (iso: string, n: number) => new Date((dayNumber(iso) + n) * 86_400_000).toISOString().slice(0, 10)

/** Yılsız tarih: bugüne en yakın olan ("5 ocak" aralık sonunda gelecek ayın 5'i). */
function nearest(m: number, d: number, today: string): string | null {
  const y = +today.slice(0, 4), t = dayNumber(today)
  let best: string | null = null
  for (const iso of [isoDay(y, m, d), isoDay(y - 1, m, d), isoDay(y + 1, m, d)]) {
    if (iso && (!best || Math.abs(dayNumber(iso) - t) < Math.abs(dayNumber(best) - t))) best = iso
  }
  return best
}

function takeDate(ts: Token[], today: string): string | null {
  const mark = (from: number, to: number, date: string) => { for (let i = from; i <= to; i++) ts[i].used = true; return date }
  for (let i = 0; i < ts.length; i++) {
    const { f } = ts[i], next = ts[i + 1]?.f
    if (f === 'bugun') return mark(i, i, today)
    if (f === 'dun') return mark(i, i, addDays(today, -1))
    if ((f === 'evvelsi' || f === 'onceki') && next === 'gun') return mark(i, i + 1, addDays(today, -2))

    // "26 aralık", "26 aralık 2025"
    if (/^\d{1,2}$/.test(f) && next) {
      const month = MONTHS.findIndex(m => suffixOf(next, m) !== null) + 1
      if (month > 0) {
        const year = /^20\d{2}$/.test(ts[i + 2]?.f ?? '') ? +ts[i + 2].f : null
        const date = year ? isoDay(year, month, +f) : nearest(month, +f, today)
        if (date) return mark(i, i + (year ? 2 : 1), date)
      }
    }
    // "26.12.2025", "26/12"; "26.12" ancak başka bir tutar varsa tarihtir
    const dmy = /^(\d{1,2})([./])(\d{1,2})(?:[./](20\d{2}))?$/.exec(f)
    if (dmy && (dmy[4] || dmy[2] === '/' || ts.some((t, j) => j !== i && isNumber(t)))) {
      const date = dmy[4] ? isoDay(+dmy[4], +dmy[3], +dmy[1]) : nearest(+dmy[3], +dmy[1], today)
      if (date) return mark(i, i, date)
    }
    // "geçen cuma", "cuma günü", "Migros 250 cuma". "Pazar" tek başına tarih değil (pazar alışverişi).
    const wd = WEEKDAYS.indexOf(f)
    if (wd >= 0) {
      const past = ts[i - 1]?.f === 'gecen', day = next === 'gunu'
      const bare = f !== 'pazar' && i > 0 && (!next || isNumber(ts[i + 1]))
      if (past || day || bare) {
        const back = (((dayNumber(today) + 4) % 7) - wd + 7) % 7
        return mark(past ? i - 1 : i, day ? i + 1 : i, addDays(today, -(back === 0 && past ? 7 : back)))
      }
    }
  }
  return null
}

function findAccounts(ts: Token[], accounts: readonly QuickAccount[]): Match[] {
  const names = accounts.map(a => ({ id: a.id, words: foldText(a.name).split(/[^a-z0-9]+/).filter(Boolean) }))
  const out: Match[] = []
  for (let i = 0; i < ts.length; i++) {
    // Tutarın birimi ("20 dolar") hesap adı ("Dolar") sayılmaz
    if (ts[i].used || /^\d/.test(ts[i].f) || (isNumber(ts[i - 1]) && currencyOf(ts[i]))) continue
    let best = { len: 0, full: false, ids: [] as string[], dir: null as Dir }
    for (const { id, words } of names) {
      const left = [...words]
      let len = 0, strong = false, dir: Dir = null
      while (i + len < ts.length && !ts[i + len].used) {
        const f = ts[i + len].f
        const w = left.findIndex(x => suffixOf(f, x) !== null)
        if (w < 0) break
        dir = dirOf(suffixOf(f, left[w])!)
        if (!GENERIC.has(left[w]) && left[w].length >= 3) strong = true
        left.splice(w, 1)
        len++
      }
      const full = len > 0 && left.length === 0
      // Yalnız "kart", "iş" gibi bir kelime hesabı anlatmaz; ad ondan ibaretse anlatır
      if (!len || !(strong || full || (len >= 2 && words.some(x => !GENERIC.has(x))))) continue
      if (len > best.len || (len === best.len && full && !best.full)) best = { len, full, ids: [id], dir }
      else if (len === best.len && full === best.full) best.ids.push(id)
    }
    if (!best.len) continue
    let end = i + best.len - 1, dir = best.dir
    // "Bonus kartımdan", "Garanti hesabına", "Bonus ile"
    while (end + 1 < ts.length && !ts[end + 1].used && /^(kart|hesa[bp]|ile$)/.test(ts[end + 1].f)) {
      end++
      const f = ts[end].f
      if (/[dt][ae]n$/.test(f)) dir = 'from'
      else if (/(na|ne|[bt]a)$/.test(f)) dir = 'to'
    }
    out.push({ start: i, end, ids: best.ids, dir, full: best.full })
    i = end
  }
  return out
}

interface Amount { value: number; currency: CurrencyCode | null; from: number; to: number }

function findAmount(ts: Token[]): Amount | null {
  const all: Amount[] = []
  for (let i = 0; i < ts.length; i++) {
    if (!isNumber(ts[i])) continue
    let value = parseCurrencyInput(ts[i].f), to = i
    const scale = ts[to + 1]?.used ? 0 : ts[to + 1]?.f === 'bin' ? 1000 : ts[to + 1]?.f === 'milyon' ? 1_000_000 : 0
    if (scale) { value = toMajor(toMinor(value) * scale); to++ }
    const currency = currencyOf(ts[to + 1])
    if (currency) to++
    // "15 lira 50 kuruş"
    if (currency && isNumber(ts[to + 1]) && ts[to + 2]?.f.startsWith('kurus')) {
      value = toMajor(toMinor(value) + Math.round(parseCurrencyInput(ts[to + 1].f)))
      to += 2
    }
    if (value > 0) all.push({ value, currency, from: i, to })
    i = to
  }
  // Birimi yazılan sayı, yoksa en büyüğü ("2 kahve 180" → 180)
  const marked = all.filter(a => a.currency)
  return (marked.length ? marked : all).reduce<Amount | null>((b, a) => (!b || a.value > b.value ? a : b), null)
}

/** `places`: kullanıcının daha önce yazdığı açıklamalar (foldText'li). Hem hesap hem yer
 *  olabilen adı ("Getir" kartı / Getir) ayırt eder: cümlede başka hesap varsa o yerdir. */
export function parseQuickEntry(
  text: string, accounts: readonly QuickAccount[], today: string, places: ReadonlySet<string> = new Set(),
): QuickEntry {
  const ts = tokenize(text)
  const take = (from: number, to: number) => { for (let i = from; i <= to; i++) ts[i].used = true }
  const left = () => ts.filter(t => !t.used)

  let installments: number | null = null
  for (let i = 0; i + 1 < ts.length; i++) {
    const n = +ts[i].f
    if (/^\d{1,2}$/.test(ts[i].f) && ts[i + 1].f.startsWith('taksit') && n >= 2 && n <= 60) { installments = n; take(i, i + 1); break }
  }

  const date = takeDate(ts, today)
  const found = findAccounts(ts, accounts)
  // "Migros'a verdim": ek, adın tamamı hesap değilse yön sayılmaz
  const isPlace = (m: Match) => !(m.dir && m.full) && places.has(ts.slice(m.start, m.end + 1).map(t => t.f.split("'")[0]).join(' '))
  // Hepsi yer olabiliyorsa cümlenin başındaki yerdir: "Getir 250 kahve" / "kahve 250 Getir"
  const first = ts.findIndex(t => !t.used && !isNumber(t) && !currencyOf(t))
  const matches = found.filter(m => found.every(isPlace) ? m.start !== first : !isPlace(m))
  const amount = findAmount(ts.map((t, i) => matches.some(m => m.ids.length === 1 && i >= m.start && i <= m.end) ? { ...t, used: true } : t))
  if (amount) take(amount.from, amount.to)

  // ── Tür ───────────────────────────────────────────────────────────────────
  let type: QuickEntry['type'] = null
  let refund = false
  const others = (i: number) => ts.some((t, j) => j !== i && !t.used && !matches.some(m => j >= m.start && j <= m.end))
  for (let i = 0; i < ts.length; i++) {
    const { f, used } = ts[i], next = ts[i + 1]?.f ?? ''
    if (used) continue
    if (/^(transfer|havale|virman|aktar)/.test(f)) { type = 'transfer'; take(i, i) }
    else if (type === 'transfer') continue
    else if (f === 'geldi' || f === 'yatti') { type = 'income'; take(i, i) }
    else if (f.startsWith('gelir') && !next.startsWith('vergi')) { type = 'income'; if (f === 'gelir' && others(i)) take(i, i) }
    else if (suffixOf(f, 'maas') !== null || f === 'maasim') { if (!/^(ode|avans|ver)/.test(next)) type = 'income' }
    else if (f === 'gider') { type = 'expense'; if (others(i)) take(i, i) }
    else if (f === 'iade' || f === 'iadesi') { type = 'expense'; refund = true; if (others(i)) take(i, i) }
    else if (VERBS.has(f)) take(i, i)
  }

  // ── Hesap(lar) ────────────────────────────────────────────────────────────
  const clear = matches.filter(m => m.ids.length === 1)
  let accountId: string | null = null, toAccountId: string | null = null, ambiguous: string | null = null
  const ids = [...new Set(clear.map(m => m.ids[0]))]
  const pointed = clear.some(m => m.dir)
  if (type !== 'income' && ids.length >= 2 && (type === 'transfer' || pointed)) {
    // "Bonus'tan Nakit'e", "Vadesiz Nakit transfer": ek yoksa yazılış sırası
    const to = clear.find(m => m.dir === 'to') ?? [...clear].reverse().find(m => m.dir !== 'from')!
    const from = clear.find(m => m.dir === 'from' && m.ids[0] !== to.ids[0]) ?? clear.find(m => m.ids[0] !== to.ids[0])!
    type = 'transfer'
    accountId = from.ids[0]
    toAccountId = to.ids[0]
    take(from.start, from.end); take(to.start, to.end)
  } else if (matches.length) {
    const m = [...matches].reverse().find(x => x.dir) ?? matches[matches.length - 1]
    // Tek kelime kaldıysa o yerin adıdır ("Migros 250", hesap "Migros Kart" olsa da)
    const rest = ts.some((t, i) => !t.used && (i < m.start || i > m.end))
    if (rest || m.dir || type) {
      if (m.dir === 'to' && type !== 'income' && !rest) type = 'transfer'
      if (m.ids.length > 1) ambiguous = ts.slice(m.start, m.end + 1).map(t => t.raw).join(' ')
      else if (type === 'transfer' && m.dir !== 'from') toAccountId = m.ids[0]
      else accountId = m.ids[0]
      take(m.start, m.end)
    }
  }
  // Dövizi yazılmış tutar: o para biriminde tek hesap varsa odur
  if (amount?.currency && amount.currency !== 'TRY' && !accountId && !ambiguous && type !== 'transfer') {
    const same = accounts.filter(a => a.currency === amount.currency)
    if (same.length === 1) accountId = same[0].id
  }

  // ── Açıklama ──────────────────────────────────────────────────────────────
  const description = left()
    .map(t => { // "Migros'ta" → "Migros" ("Domino's" olduğu gibi)
      const cut = t.f.indexOf("'")
      return cut >= 2 && SUFFIXES.includes(t.f.slice(cut + 1)) ? t.raw.slice(0, cut) : t.raw
    })
    .join(' ')
  return {
    type, refund,
    amount: amount?.value ?? null,
    currency: amount?.currency ?? null,
    date, accountId, toAccountId,
    installments: type === null || (type === 'expense' && !refund) ? installments : null,
    description: description && description[0].toLocaleUpperCase('tr-TR') + description.slice(1),
    ambiguous,
  }
}
