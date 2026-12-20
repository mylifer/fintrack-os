import type { Account, ReconcileStamp, Transaction } from '@/types'
import { toMajor, toMinor } from '@/lib/utils/money'
import { systemBalance } from './classify-account'
import type { ParsedStatement } from './statement'

/* Sistemdeki bakiye bankanın ekstredeki rakamıyla tutuyor mu?

   Kart: kesim tarihindeki borç (bakiyenin eksisi) ↔ ekstrenin dönem borcu.
   Vadesiz: dönem sonu bakiyesi ↔ dökümün dönem sonu bakiyesi.

   Taksitler ayrı ayrı, her biri kendi ayına tarihli kayıt olduğu için kesim
   tarihine kadarki kayıtlar tam olarak o ekstreye yansıyan borcu verir;
   ileri tarihli taksitler dışarıda kalır. Fark varsa bir kayıt eksik,
   fazla ya da yanlış tutarlıdır (ör. işareti bozuk taksitli iade — Aralık
   2026'da kullanılabilir limiti 2.970 ₺ kaydıran sorun buydu). */

export interface BankDiff {
  kind: 'card' | 'checking'
  /** Kıyas tarihi: kesim tarihi / dönem sonu */
  date: string
  /** Sistemde, bu ekstre girilmeden önce (kart: borç, pozitif) */
  before: number
  /** Onaydan sonra */
  after: number
  /** Bankanın rakamı */
  bank: number
  /** bank − after; 0 = birebir */
  diff: number
}

/**
 * @param effect Bu ekstrenin onayla hesaba net etkisi, YALNIZ kıyas tarihine
 *   kadarki kayıtlar (+ çıkış / kartta borç artışı). Onaydan sonra 0 verilir:
 *   kayıtlar zaten `transactions` içindedir.
 */
export function bankDiff(
  statement: Pick<ParsedStatement, 'type' | 'summary' | 'account' | 'statementDate' | 'provisional' | 'mapped'>,
  account: Pick<Account, 'id' | 'type' | 'initialBalance' | 'currency'> | null | undefined,
  transactions: readonly Transaction[],
  effect: number,
): BankDiff | null {
  if (!account || account.currency !== 'TRY') return null
  const fx = toMinor(effect)

  if (statement.type === 'credit_card') {
    // Kesilmemiş dönem ya da elle eşlenmiş döküm: bankanın dönem borcu yok
    if (account.type !== 'credit_card' || !statement.summary || statement.provisional || statement.mapped) return null
    const date = statement.statementDate
    const before = -toMinor(systemBalance(account, transactions, date))
    const after = before + fx
    const bank = toMinor(statement.summary.debt)
    return { kind: 'card', date, before: toMajor(before), after: toMajor(after), bank: toMajor(bank), diff: toMajor(bank - after) }
  }

  const info = statement.account
  if (!info || account.type === 'credit_card' || (statement.mapped && !statement.mapped.hasBalance)) return null
  const date = info.periodEnd
  const before = toMinor(systemBalance(account, transactions, date))
  const after = before - fx
  const bank = toMinor(info.closingBalance)
  return { kind: 'checking', date, before: toMajor(before), after: toMajor(after), bank: toMajor(bank), diff: toMajor(bank - after) }
}

/** Banka rakamı birebir tuttuysa atılacak mutabakat damgası; tutmadıysa null.
 *  Bakiye hesabın İŞARETLİ bakiyesidir (kartta borç eksi), Bakiye Eşitle'nin
 *  yazdığıyla aynı biçim. Fark sıfır olduğu için düzeltme işlemi yazılmaz. */
export function statementStamp(d: BankDiff | null, nowIso: string): ReconcileStamp | null {
  if (!d || toMinor(d.diff) !== 0) return null
  const balance = d.kind === 'card' ? toMajor(-toMinor(d.after)) : d.after
  return { at: nowIso, through: d.date, balance, diff: 0 }
}
