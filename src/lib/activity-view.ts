import type { ActivityLogEntry } from '@/types'
import { formatDate, localDay } from '@/lib/utils/date'
import { toMajor, toMinor } from '@/lib/utils/money'

/* ────────────────────────────────────────────────────────────────────────
   İşlem kaydı — kayıt satırlarını OKUNUR eylemlere çevirir (SAF)

   Kullanıcı satıra bakınca neyin, hangi bankada değiştiğini anlamalı
   ("12 işlem değişti" yerine "Odeabank ekstresi yüklendi"). Bunun için:
   • Aynı yazmada doğan kayıtlar tek eylem olur (batchId).
   • Ekstreden hemen sonra atılan mutabakat damgası (hesapta yalnız
     `reconciliations` değişir) ayrı bir "Hesap düzenlendi" satırı olmaz,
     ekstre eylemine katılır ve onunla birlikte geri alınır.
   • Gün, damganın UTC değil YEREL günüdür.
──────────────────────────────────────────────────────────────────────── */

/** Damga bu süre içinde atıldıysa ekstrenin parçasıdır */
const STAMP_WINDOW_MS = 5 * 60_000

export interface ActivityGroup {
  /** Eylemin kimliği (batchId); geri alma `undoOf` olarak bunu yazar */
  key: string
  at: string
  day: string
  entries: ActivityLogEntry[]
}

export type RowLookup = (entity: string, id: string) => Record<string, unknown> | undefined

export interface ActivityNames {
  row: RowLookup
  /** Hesap / kategori / kişi adı */
  name: (id: string) => string | undefined
  /** Değişen bir alanın kısa yazımı */
  value: (field: string, value: unknown, currency?: unknown) => string
  fieldLabel: (field: string) => string
}

export type ActivityKind = 'import' | 'undo' | 'create' | 'update' | 'delete'

export interface ActivityView {
  kind: ActivityKind
  title: string
  sub: string | null
  /** Logosu gösterilecek hesap */
  accountId: string | null
  /** Hesabı olmayan kayıtlarda ikonun türü (tablo adı) */
  entity: string
  /** Eklenen işlemlerin toplamı; yön yoksa (transfer) işaretsiz */
  amount: { value: number; currency: string; signed: boolean } | null
}

/** "Market bütçesi eklendi": kaydın türü, adın ardından */
const NOUN: Record<string, string> = {
  accounts: 'hesabı', transactions: 'işlemi', categories: 'kategorisi', budgets: 'bütçesi', debts: 'borcu',
  investment_transactions: 'yatırım işlemi', people: 'kişisi', recurring_transactions: 'tekrarlayan işlemi',
  payment_plans: 'ödeme planı', payment_occurrences: 'ödeme takibi kaydı', savings_goals: 'hedefi', trips: 'seyahati', transaction_rules: 'kuralı',
}
/** Adı olmayan ya da birden çok kayıt: "2 bütçe" */
const PLAIN: Record<string, string> = {
  accounts: 'hesap', transactions: 'işlem', categories: 'kategori', budgets: 'bütçe', debts: 'borç',
  investment_transactions: 'yatırım işlemi', people: 'kişi', recurring_transactions: 'tekrarlayan işlem',
  payment_plans: 'ödeme planı', payment_occurrences: 'ödeme takibi kaydı', savings_goals: 'hedef', trips: 'seyahat', transaction_rules: 'kural',
}
const VERB: Record<string, string> = { create: 'eklendi', update: 'düzenlendi', delete: 'silindi', restore: 'geri getirildi' }

export const plainNoun = (entity: string) => PLAIN[entity] ?? 'kayıt'
export const actionVerb = (action: string) => VERB[action] ?? 'değişti'

const HIDDEN = new Set(['id', 'createdAt', 'workspaceId', 'user_id', 'updatedAt', 'targetKind', 'targetId', 'transactionId'])
export const visibleChanges = (e: ActivityLogEntry) =>
  Object.entries(e.changes ?? {}).filter(([f]) => !HIDDEN.has(f)) as [string, [unknown, unknown]][]

/** Hesapta yalnız mutabakat damgası değişmiş */
export const isStampOnly = (e: ActivityLogEntry) =>
  e.entity === 'accounts' && e.action === 'update' && visibleChanges(e).length > 0
  && visibleChanges(e).every(([f]) => f === 'reconciliations')

/** Değişen alan önce boştu: "— → Toplantı" yerine yalnız yeni değer yazılır */
export const isEmpty = (v: unknown) => v === undefined || v === null || v === '' || (Array.isArray(v) && v.length === 0)

const text = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v : null)

/** Kaydın alanı: önce bu eylemdeki yeni değer, yoksa kaydın şu anki hâli */
export function fieldOf(e: ActivityLogEntry, field: string, row: RowLookup): unknown {
  const pair = e.changes?.[field]
  if (pair) return pair[1] ?? pair[0]
  return row(e.entity, e.entityId)?.[field]
}

/** Ödeme Takibi kayıtları (kart ya da borca bağlı; kendi adları yok) */
const isPayment = (e: ActivityLogEntry) => e.entity === 'payment_occurrences' || e.entity === 'payment_plans'

function accountOf(e: ActivityLogEntry, row: RowLookup): string | null {
  if (e.entity === 'accounts') return e.entityId
  if (isPayment(e)) return fieldOf(e, 'targetKind', row) === 'card' ? text(fieldOf(e, 'targetId', row)) : null
  return text(fieldOf(e, 'accountId', row))
}

/** Kaydın okunur adı. Kendi adı olmayanlar neye bağlıysa onunla anılır:
 *  ödeme kaydı "Enpara Kart, Kasım 2026", bütçe kategorisiyle. */
export function entryLabel(e: ActivityLogEntry, names: ActivityNames): string | null {
  if (e.label) return e.label
  if (isPayment(e)) {
    const target = text(fieldOf(e, 'targetId', names.row))
    const month = e.entity === 'payment_occurrences' ? text(fieldOf(e, 'month', names.row)) : null
    const who = (target && names.name(target)) || (fieldOf(e, 'targetKind', names.row) === 'debt' ? 'Silinmiş borç' : target ? 'Silinmiş kart' : null)
    return [who, month && formatDate(`${month}-01`, 'MMMM yyyy')].filter(Boolean).join(', ') || null
  }
  const category = text(fieldOf(e, 'categoryId', names.row))
  return (category && names.name(category)) ?? null
}

/** Tutarın para birimi; ödeme kaydında kartınki (borçlar TL) */
export function currencyOf(e: ActivityLogEntry, row: RowLookup): unknown {
  const account = isPayment(e) ? accountOf(e, row) : null
  return account ? row('accounts', account)?.currency : fieldOf(e, 'currency', row)
}

/** Ayrıntıda gösterilecek alanlar; eklenen ödeme kaydında yalnız dolu olanlar */
export function detailChanges(e: ActivityLogEntry): [string, [unknown, unknown]][] {
  if (e.action === 'update') return visibleChanges(e)
  if (e.action !== 'create' || !isPayment(e)) return []
  return visibleChanges(e).filter(([f, [, b]]) => !isEmpty(b) && f !== 'month' && f !== 'deleted_at')
}

/** Ay kaydında ne oldu: "Enpara Kart Kasım 2026 ödemesi atlandı" */
function occurrenceVerb(e: ActivityLogEntry): string {
  if (e.action === 'delete') return 'ödemesinin elle yapılan ayarı silindi'
  if (e.action === 'restore') return 'ödemesinin ayarı geri getirildi'
  const status = e.changes?.status as [unknown, unknown] | undefined
  if (status?.[1] === 'paid') return 'ödemesi "ödendi" işaretlendi'
  if (status?.[1] === 'skipped') return 'ödemesi atlandı'
  if (status?.[0] === 'paid') return 'ödemesinin "ödendi" işareti kaldırıldı'
  if (status?.[0] === 'skipped') return 'ödemesinin atlanması geri alındı'
  return 'ödemesinin ayarı değişti'
}

export function groupActivities(rows: ActivityLogEntry[], row: RowLookup): ActivityGroup[] {
  const map = new Map<string, ActivityGroup>()
  for (const r of rows) {
    const key = r.batchId ?? r.id
    const g = map.get(key)
    if (g) {
      g.entries.push(r)
      if (r.at > g.at) { g.at = r.at; g.day = localDay(r.at) }
    } else {
      map.set(key, { key, at: r.at, day: localDay(r.at), entries: [r] })
    }
  }
  const undone = new Set(rows.map(r => r.undoOf).filter(Boolean))
  const out: ActivityGroup[] = []
  let lastImport: ActivityGroup | null = null
  for (const g of [...map.values()].sort((a, b) => a.at.localeCompare(b.at))) {
    const imp: ActivityGroup | null = lastImport
    const stamp = g.entries[0]
    // Tek başına geri alınmış damga ayrı kalır: ekstreye katılırsa durumu kaybolur
    if (imp && g.entries.length === 1 && isStampOnly(stamp) && stamp.source !== 'undo' && !undone.has(g.key)
      && Date.parse(g.at) - Date.parse(imp.at) <= STAMP_WINDOW_MS
      && imp.entries.some(e => e.entity === 'transactions'
        && (accountOf(e, row) === stamp.entityId || fieldOf(e, 'toAccountId', row) === stamp.entityId))) {
      imp.entries.push(stamp)
      continue
    }
    out.push(g)
    if (g.entries.some(e => e.source === 'import' && e.entity === 'transactions')) lastImport = g
  }
  return out.reverse()
}

/** Eylemin en çok dokunduğu hesap. Ekstrede bir satır transferse iki bacak da
 *  sayılır; ekstrenin hesabı her satırda bulunduğu için öne çıkar. */
function mainAccount(entries: ActivityLogEntry[], row: RowLookup): string | null {
  const stamped = entries.find(isStampOnly)
  if (stamped) return stamped.entityId
  const count = new Map<string, number>()
  for (const e of entries) {
    for (const id of new Set([accountOf(e, row), e.entity === 'transactions' ? text(fieldOf(e, 'toAccountId', row)) : null])) {
      if (id) count.set(id, (count.get(id) ?? 0) + 1)
    }
  }
  let best: string | null = null
  for (const [id, n] of count) if (best === null || n > count.get(best)!) best = id
  return best
}

function amountOf(entries: ActivityLogEntry[], row: RowLookup): ActivityView['amount'] {
  const txs = entries.filter(e => e.entity === 'transactions')
  // Düzenlemede tutar yalnız tek işlemse söylenir; toplu düzenlemede toplam yanıltır
  const list = txs.filter(e => e.action === 'create')
  const use = list.length ? list : txs.length === 1 ? txs : []
  if (!use.length) return null
  let minor = 0
  let currency: string | null = null
  let transfers = 0
  for (const e of use) {
    const amount = fieldOf(e, 'amount', row)
    const type = fieldOf(e, 'type', row)
    const cur = text(fieldOf(e, 'currency', row)) ?? 'TRY'
    if (typeof amount !== 'number') return null
    if (currency !== null && currency !== cur) return null   // farklı para birimleri toplanmaz
    currency = cur
    if (type === 'transfer') { transfers++; if (use.length === 1) minor = Math.abs(toMinor(amount)); continue }
    minor += type === 'income' ? toMinor(amount) : -toMinor(amount)
  }
  if (transfers === use.length && use.length > 1) return null
  return { value: toMajor(minor), currency: currency ?? 'TRY', signed: transfers === 0 || use.length > 1 }
}

const count = (n: number, entity: string, verb: string) => `${n} ${plainNoun(entity)} ${verb}`

function counts(entries: ActivityLogEntry[]): string[] {
  const m = new Map<string, number>()
  for (const e of entries) {
    if (isStampOnly(e)) continue
    const k = `${e.entity}|${e.action}`
    m.set(k, (m.get(k) ?? 0) + 1)
  }
  // İşlemler başta
  return [...m].sort(([a], [b]) => Number(b.startsWith('transactions|')) - Number(a.startsWith('transactions|')))
    .map(([k, n]) => { const [entity, action] = k.split('|'); return count(n, entity, actionVerb(action)) })
}

const upperFirst = (s: string) => s.charAt(0).toLocaleUpperCase('tr-TR') + s.slice(1)
const STAMP_TEXT = 'bakiye bankayla tuttu'

export function describeActivity(g: ActivityGroup, all: Map<string, ActivityGroup>, names: ActivityNames): ActivityView {
  const { row, name } = names
  const entries = g.entries
  const accountId = mainAccount(entries, row)
  const accountName = accountId ? name(accountId) ?? null : null
  const txs = entries.filter(e => e.entity === 'transactions')
  const lead = txs.length === 1 ? txs[0] : entries.length === 1 ? entries[0] : null
  const base = { accountId, entity: (lead ?? entries[0]).entity, amount: amountOf(entries, row) }

  const undoOf = entries.find(e => e.undoOf)?.undoOf
  if (undoOf || entries.some(e => e.source === 'undo')) {
    const target = undoOf ? all.get(undoOf) : undefined
    const was = target && target !== g ? describeActivity(target, new Map(), names) : null
    return {
      kind: 'undo', amount: null, accountId: was?.accountId ?? accountId, entity: was?.entity ?? base.entity,
      title: was ? `Geri alındı: ${was.title}` : 'Bir değişiklik geri alındı',
      sub: `${entries.length} kayıt eski hâline döndü`,
    }
  }

  if (entries.some(e => e.source === 'import')) {
    const parts = counts(entries)
    if (entries.some(isStampOnly)) parts.push(STAMP_TEXT)
    return { ...base, kind: 'import', title: accountName ? `${accountName} ekstresi yüklendi` : 'Ekstre yüklendi', sub: upperFirst(parts.join(', ')) || null }
  }

  if (!lead) {
    const actions = new Set(entries.map(e => e.action))
    const entities = new Set(entries.map(e => e.entity))
    const labels = [...new Set(entries.map(e => entryLabel(e, names)).filter((l): l is string => !!l))]
    const rest = labels.length - 2
    return {
      ...base,
      kind: actions.size === 1 ? (entries[0].action === 'create' ? 'create' : entries[0].action === 'delete' ? 'delete' : 'update') : 'update',
      title: `${entries.length} ${entities.size === 1 ? plainNoun(entries[0].entity) : 'kayıt'} ${actions.size === 1 ? actionVerb(entries[0].action) : 'değişti'}`,
      sub: labels.length ? labels.slice(0, 2).join(', ') + (rest > 0 ? ` ve ${rest} tane daha` : '') : null,
    }
  }

  const kind: ActivityKind = lead.action === 'create' ? 'create' : lead.action === 'delete' ? 'delete' : 'update'
  if (isStampOnly(lead)) {
    return { ...base, kind, title: `${accountName ?? lead.label ?? 'Hesap'} bakiyesi kontrol edildi`, sub: upperFirst(STAMP_TEXT) }
  }
  const label = entryLabel(lead, names)
  const title = label && lead.entity === 'payment_occurrences'
    ? `${label.replace(', ', ' ')} ${occurrenceVerb(lead)}`
    : label
    ? `${label} ${NOUN[lead.entity] ?? 'kaydı'} ${actionVerb(lead.action)}`
    : `${upperFirst(plainNoun(lead.entity))} ${actionVerb(lead.action)}`
  const parts: string[] = []
  if (lead.action === 'update') {
    // amountTry tutarla birlikte değişir; ikisi birden yazılmaz
    const changes = visibleChanges(lead).filter(([f]) => f !== 'amountTry')
    const currency = currencyOf(lead, row)
    parts.push(...changes.slice(0, 2).map(([f, [a, b]]) => `${names.fieldLabel(f)}: ${isEmpty(a) ? '' : `${names.value(f, a, currency)} → `}${names.value(f, b, currency)}`))
    if (changes.length > 2) parts.push(`${changes.length - 2} alan daha`)
  } else if (isPayment(lead)) {
    const currency = currencyOf(lead, row)
    parts.push(...detailChanges(lead).filter(([f]) => f !== 'status' && f !== 'isActive').slice(0, 2)
      .map(([f, [, b]]) => `${names.fieldLabel(f)}: ${names.value(f, b, currency)}`))
  } else if (lead.entity === 'transactions') {
    const to = text(fieldOf(lead, 'toAccountId', row))
    const from = accountOf(lead, row)
    const where = [from, to].map(id => (id ? name(id) : null)).filter(Boolean).join(' → ')
    const cat = text(fieldOf(lead, 'categoryId', row))
    if (where) parts.push(where)
    if (cat && name(cat)) parts.push(name(cat)!)
  }
  if (entries.length > 1) parts.push(`${entries.length - 1} bağlı kayıt da değişti`)
  return { ...base, kind, title, sub: parts.join(', ') || null }
}

/** "2 işlem silinir, 1 kayıt önceki hâline döner." */
export function undoEffect(entries: ActivityLogEntry[]): string {
  const created = new Map<string, Set<string>>()
  const changed = new Set<string>()
  for (const e of entries) if (e.action === 'create') created.set(e.entity, (created.get(e.entity) ?? new Set()).add(e.entityId))
  for (const e of entries) if (!created.get(e.entity)?.has(e.entityId)) changed.add(`${e.entity}:${e.entityId}`)
  const parts = [...created].map(([entity, ids]) => count(ids.size, entity, 'silinir'))
  if (changed.size) parts.push(`${changed.size} kayıt önceki hâline döner`)
  // "ödeme silinir" sanılmasın: bunlar yalnız Ödeme Takibi'nin işaretleri
  const only = entries.every(isPayment) ? ' Hesaplarındaki para hareketlerine dokunulmaz.' : ''
  return `${parts.join(', ')}.${only} Geri almayı da sonradan geri alabilirsin.`
}
