import { foldText } from '@/lib/auto-category'
import type { QuickEntry } from '@/lib/quick-entry'
import { getCurrencySymbol } from '@/lib/utils/currency'
import type { CurrencyCode } from '@/types'
import { toAmountStr, type Suggestion, type Tab } from './form-model'

// "Tek cümleyle yaz" alanının formu doldurma kuralı (saf). Cümle her tuşta
// yeniden okunur; form alanı ancak son dolduran cümleyse (ya da hiç
// dokunulmadıysa) değişir — kullanıcının elle seçtiği değer ezilmez.

/** Cümlenin yazabildiği form alanları. */
export interface QuickFill {
  tab: Tab
  amountStr: string
  sign: 1 | -1
  date: string
  accountId: string
  toAccountId: string | undefined
  description: string
  categoryId: string
  familyMemberId: string | null | undefined
  recipientId: string | null | undefined
  tags: string[]
  installments: number
}

const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null)

/** `prev`: cümlenin formda bıraktığı son hâl. Ondan farklı olan alanı kullanıcı değiştirmiştir. */
export function mergeQuickFill(cur: QuickFill, prev: QuickFill, next: QuickFill): QuickFill {
  const out = { ...cur } as Record<string, unknown>
  for (const k of Object.keys(next) as (keyof QuickFill)[]) if (same(cur[k], prev[k])) out[k] = next[k]
  return out as unknown as QuickFill
}

/** Geçmişten tanınan açıklama: önce cümlenin türünde, tür yazılmadıysa gider sonra gelir. */
export function findQuickSuggestion(
  entry: QuickEntry, base: Tab, byKey: Record<Tab, ReadonlyMap<string, Suggestion>>,
): { tab: Tab; suggestion: Suggestion | undefined } {
  const key = foldText(entry.description)
  if (entry.type) return { tab: entry.type, suggestion: key ? byKey[entry.type].get(key) : undefined }
  if (!key) return { tab: base, suggestion: undefined }
  for (const tab of [base, 'expense', 'income'] as const) {
    const suggestion = byKey[tab].get(key)
    if (suggestion) return { tab, suggestion }
  }
  return { tab: base, suggestion: undefined }
}

/** Cümlenin tutarı seçili hesabın para birimiyle uyuşuyor mu? Uyuşmuyorsa tutar yazılmaz. */
export function quickHint(entry: QuickEntry, accountCurrency: CurrencyCode | undefined): { clash: boolean; text: string | null } {
  const clash = !!entry.currency && !!accountCurrency && entry.currency !== accountCurrency
  if (clash) {
    return { clash, text: `Cümledeki tutar ${getCurrencySymbol(entry.currency!)}, seçili hesap ${getCurrencySymbol(accountCurrency!)}. Doğru hesabı seçip tutarı kendin yaz.` }
  }
  if (entry.ambiguous) return { clash, text: `“${entry.ambiguous}” birden çok hesabına uyuyor. Hesabı aşağıdan seç.` }
  return { clash, text: null }
}

/** Ayrıştırılan cümle + geçmiş → doldurulacak alanlar. Cümlede olmayan alan `base`'teki gibi kalır. */
export function buildQuickFill(
  entry: QuickEntry, base: QuickFill, tab: Tab,
  found: { suggestion?: Suggestion; categoryId?: string; recipientId?: string | null; tags?: string[] },
  clash: boolean,
): QuickFill {
  const flow = tab !== 'transfer'
  const { suggestion: s } = found
  const accountId = entry.accountId ?? base.accountId
  const to = entry.toAccountId ?? (tab === 'transfer' ? s?.toAccountId ?? base.toAccountId : undefined)
  return {
    tab,
    amountStr: entry.amount !== null && !clash ? toAmountStr(entry.amount) : base.amountStr,
    sign: entry.refund ? -1 : 1,
    date: entry.date ?? base.date,
    // "Nakit'e 500": kaynak son kullanılan hesaptır, hedefle aynıysa boş bırakılır
    accountId: tab === 'transfer' && accountId === to && !entry.accountId ? '' : accountId,
    toAccountId: to === entry.accountId ? undefined : to,
    description: s?.description ?? (entry.description || base.description),
    categoryId: flow ? found.categoryId ?? base.categoryId : '',
    familyMemberId: flow ? s?.familyMemberId ?? base.familyMemberId : base.familyMemberId,
    recipientId: flow ? found.recipientId ?? base.recipientId : base.recipientId,
    tags: found.tags?.length ? found.tags : base.tags,
    installments: tab === 'expense' && entry.installments ? entry.installments : base.installments,
  }
}

// Son işlem cümleyle eklendiyse form bir dahakine cümle alanıyla açılır.
const KEY = 'fintrack-quick-sentence'
export function rememberQuickSentence(on: boolean) {
  try { if (on) localStorage.setItem(KEY, '1'); else localStorage.removeItem(KEY) } catch { /* özel mod */ }
}
export function prefersQuickSentence(): boolean {
  try { return localStorage.getItem(KEY) === '1' } catch { return false }
}
