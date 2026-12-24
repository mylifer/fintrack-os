import type { Account, Debt, RecurringTransaction, Transaction } from '@/types'
import { scanInstallmentRounding, findInstallmentSplitFixes } from '@/lib/utils/installments'
import { findRefundSignFixes } from '@/lib/utils/refund-installments'
import { findInstallmentRegroups } from '@/lib/utils/installment-regroup'
import { findDuplicateTransactions } from '@/lib/utils/duplicate-transactions'
import { findDebtPaidFixes } from '@/lib/utils/debt-ledger'
import { findInstallmentAnomalies } from '@/lib/utils/installment-anomalies'
import { findBankBalanceIssues, type CommittedStatement } from '@/lib/statement-import/bank-balance-check'

/* ────────────────────────────────────────────────────────────────────────
   Veri sağlığı — arka plan taraması

   Ayarlar → Veri sağlığı'ndaki onarımların TARAMA adımları burada, yazmadan,
   tek seferde çalışır. Sonuç yalnız bir sayıya dönüşür: başlıktaki
   "N sorun" işareti ve menüdeki Ayarlar rozeti. Onarım yine Veri sağlığı
   sayfasında, önizleyip onaylayarak ve geri alınabilir biçimde yapılır.

   Burada YALNIZ işlem/borç verisinden hızla ve kararlı biçimde hesaplanan
   kontroller var. Ağ ya da veritabanı isteyenler (vadesiz döküm iadeleri,
   döviz hesabındaki yatırımlar, demo kalıntıları) ve canlı kura bağlı olan
   satış kâr/zarar kontrolü burada çalışmaz; onlar sayfadaki "Tümünü tara"da.

   Her bulgunun kararlı bir anahtarı var (`check:key`): kullanıcı bulguları
   "başlıkta gösterme" diye gizleyebilir; YENİ bir bulgu çıkınca işaret geri
   gelir (bkz. dismiss.ts).
──────────────────────────────────────────────────────────────────────── */

export type HealthCheckId =
  | 'kurus' | 'pay' | 'iade-isaret' | 'tek-cekim' | 'mukerrer' | 'borc' | 'taksit-tutar' | 'banka'

export interface HealthFinding {
  check: HealthCheckId
  /** Kontrol içinde kararlı kimlik (grup, kova, borç…) */
  key: string
}

/** Ayarlar'daki satırın adı ve kaydırma çapası — işaretin açıklaması için. */
export const HEALTH_CHECKS: Record<HealthCheckId, { title: string; anchor: string }> = {
  'kurus':        { title: 'Taksit kuruşları',            anchor: 'ayar-onar-kurus' },
  'pay':          { title: 'Kategori payları',            anchor: 'ayar-onar-pay' },
  'iade-isaret':  { title: 'Taksitli iadelerin işareti',  anchor: 'ayar-onar-iade-isaret' },
  'tek-cekim':    { title: 'Tek çekim girilmiş taksitler', anchor: 'ayar-onar-taksit-birlestir' },
  'mukerrer':     { title: 'Mükerrer işlemler',           anchor: 'ayar-onar-mukerrer' },
  'borc':         { title: 'Borç ödemeleri',              anchor: 'ayar-onar-borc' },
  'taksit-tutar': { title: 'Taksit tutarları',            anchor: 'ayar-onar-taksit-tutar' },
  'banka':        { title: 'Bankayla tutmayan bakiyeler', anchor: 'ayar-onar-banka' },
}

export const findingId = (f: HealthFinding) => `${f.check}:${f.key}`

export interface HealthInput {
  transactions: readonly Transaction[]
  accounts: readonly Account[]
  recurring: readonly RecurringTransaction[]
  debts: readonly Debt[]
  /** Yüklenen ekstreler: en sonuncusu güncel bakiyeyle kıyaslanır */
  statements?: readonly CommittedStatement[]
  /** "Taksit değil" denmiş kart + işyeri ikilileri */
  regroupIgnored?: ReadonlySet<string>
  /** "Sorun değil" denmiş bulgular (`check:key`) — sayılmaz */
  ignored?: ReadonlySet<string>
}

export function scanDataHealth({ transactions, accounts, recurring, debts, statements, regroupIgnored, ignored }: HealthInput): HealthFinding[] {
  const out: HealthFinding[] = []
  const add = (check: HealthCheckId, keys: Iterable<string>) => {
    const seen = new Set<string>()
    for (const key of keys) {
      if (seen.has(key) || ignored?.has(`${check}:${key}`)) continue
      seen.add(key)
      out.push({ check, key })
    }
  }

  const rounding = scanInstallmentRounding(transactions)
  add('kurus', [...rounding.fixes, ...rounding.unresolved].map(f => f.groupId))

  const splits = findInstallmentSplitFixes(transactions)
  add('pay', [...splits.fixes, ...splits.unresolved].map(f => f.groupId))

  const refunds = findRefundSignFixes(transactions)
  add('iade-isaret', [...refunds.fixes, ...refunds.unresolved].map(f => f.groupId))

  const regroup = findInstallmentRegroups(transactions, accounts, recurring, { ignored: regroupIgnored })
  add('tek-cekim', [...regroup.candidates, ...regroup.manual].map(c => c.key))

  const dups = findDuplicateTransactions(transactions, accounts)
  add('mukerrer', [...dups.buckets.map(b => b.key), ...dups.manual.map(m => m.id)])

  // Yalnız kesin bozulma: ödenen toplamı defterden az olan borç. Fazlası
  // meşru olabildiği için (önceden ödenmiş tutar) işarete girmez.
  add('borc', findDebtPaidFixes(debts, transactions).map(f => f.debt.id))

  add('taksit-tutar', findInstallmentAnomalies(transactions).map(a => `${a.groupId}|${a.kind}`))

  if (statements?.length) add('banka', findBankBalanceIssues(statements, accounts, transactions).map(i => i.key))

  return out
}
