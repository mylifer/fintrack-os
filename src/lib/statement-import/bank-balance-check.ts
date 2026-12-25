import type { Account, Transaction } from '@/types'
import { toMinor } from '@/lib/utils/money'
import { bankDiff, type BankDiff } from './bank-diff'
import type { ParsedStatement } from './statement'

/* ── Bakiye bankayla hâlâ tutuyor mu? ────────────────────────────────────────
   Ekstre onaylanırken bakılan fark (bankDiff) o ekranda kalıyordu: kullanıcı
   farkı kapatmadan çıkarsa ya da SONRADAN geçmiş bir kayıt silinir, değişir,
   onarılırsa kimse haber vermiyordu; tek yol elle "kalan limiti bankayla
   karşılaştır"dı (kullanıcı: "elle test etmem gereken açıklar kalmasın",
   24 Ara 2026). Burada her hesabın EN SON ekstresi güncel kayıtlarla yeniden
   kıyaslanır; veri sağlığı taraması bunu her veri değişikliğinde yapar.

   Sessiz kalınanlar: 1 liradan küçük fark; arşivlenmiş hesap; o ekstreden
   sonraki bir tarihe Bakiye Eşitle yapılmış hesap (kullanıcı bakiyeyi daha
   yeni bir günde bankaya eşitlemiş, eski fark artık bugünü etkilemiyor).

   Anahtarda farkın tutarı var: "Sorun değil" denen fark aynı kaldıkça sonraki
   ekstrede de susar; tutar değişirse yeni bir sorundur, yeniden görünür. */

export const BALANCE_TOLERANCE_MINOR = 100

export interface BankBalanceIssue {
  key: string
  accountId: string
  draftId: string
  statement: ParsedStatement
  diff: BankDiff
}

export interface CommittedStatement {
  id: string
  accountId: string
  committedAt?: string
  statement: ParsedStatement
}

export function findBankBalanceIssues(
  drafts: readonly CommittedStatement[],
  accounts: readonly Account[],
  transactions: readonly Transaction[],
): BankBalanceIssue[] {
  const byAccount = new Map<string, CommittedStatement[]>()
  for (const d of drafts) {
    if (!d.committedAt) continue
    const list = byAccount.get(d.accountId)
    if (list) list.push(d)
    else byAccount.set(d.accountId, [d])
  }
  const out: BankBalanceIssue[] = []
  for (const account of accounts) {
    if (account.isArchived) continue
    let latest: { d: CommittedStatement; diff: BankDiff } | null = null
    const list = (byAccount.get(account.id) ?? [])
      .sort((a, b) => b.statement.statementDate.localeCompare(a.statement.statementDate) || b.committedAt!.localeCompare(a.committedAt!))
    for (const d of list) {
      // Bankanın rakamını taşımayan belgeler (dönem içi liste, bakiyesiz döküm) atlanır
      const diff = bankDiff(d.statement, account, transactions, 0)
      if (diff) { latest = { d, diff }; break }
    }
    if (!latest) continue
    const { d, diff } = latest
    if (Math.abs(toMinor(diff.diff)) < BALANCE_TOLERANCE_MINOR) continue
    if (account.reconciliations?.some(s => s.through.slice(0, 10) > diff.date)) continue
    out.push({ key: `${account.id}|${toMinor(diff.diff)}`, accountId: account.id, draftId: d.id, statement: d.statement, diff })
  }
  return out
}
