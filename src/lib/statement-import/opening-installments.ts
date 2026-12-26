import type { Account, Transaction } from '@/types'
import { toMinor } from '@/lib/utils/money'
import { purchaseDateOf } from './classify-helpers'
import type { ParsedStatement } from './statement'

/* ── Açılış bakiyesindeki gelecek taksitler ──────────────────────────────────
   Kart eklenirken açılış borcu çoğu zaman bankanın "toplam borç"u (kullanılan
   limit) olarak girilir; içinde hesap açılmadan önce yapılmış alımların HENÜZ
   vadesi gelmemiş taksitleri de vardır. Ekstre yüklerken bu taksitlerin
   satırları bu yüzden kayıt olarak girilmez (classify.ts → 'opening'). Bankanın
   dönem borcu ise yalnız vadesi gelen taksitleri içerir: kıyasta gelecek
   taksitler düşülmezse sistem hep o kadar "fazla borçlu" görünür ve "bankayla
   tutmuyor" uyarısı yanlış çıkar.

   Açılış borcunun gelecek taksitleri içerip içermediği hesapta yazmaz; iki
   okumadan bankaya YAKIN olanı seçilir. Kalan gerçek hata her iki okumada da
   fark olarak görünmeye devam eder, yalnız taksit payı düşülür. */

export interface OpeningInstallments {
  /** Kesimden sonra vadesi gelecek, açılış borcunda duran taksitler (kuruş) */
  future: number
  /** Bu ekstredeki taksitleri açılış borcunda duran satırlar */
  lines: ReadonlySet<number>
}

const NONE: OpeningInstallments = { future: 0, lines: new Set() }

/** Hesabın açılışı: oluşturulma günü ile ilk işlemin erkeni. Bundan önceki
 *  alımların kalan taksitleri açılış bakiyesinin içinde sayılır. */
export function accountOpeningDate(createdAt: string | undefined, firstTxDate: string | null): string | null {
  return [createdAt?.slice(0, 10) || null, firstTxDate].filter((x): x is string => !!x).sort()[0] ?? null
}

/** @param systemDebt kesim tarihinde sistemdeki borç (kuruş, + borç)
 *  @param bankDebt bankanın dönem borcu (kuruş) */
export function openingInstallments(
  statement: Pick<ParsedStatement, 'statementDate'> & Partial<Pick<ParsedStatement, 'lines'>>,
  account: Pick<Account, 'id' | 'initialBalance'> & Partial<Pick<Account, 'createdAt'>>,
  transactions: readonly Transaction[],
  systemDebt: number,
  bankDebt: number,
): OpeningInstallments {
  const candidates = (statement.lines ?? []).filter(l => l.installment && l.amount !== null && l.amount > 0)
  if (!candidates.length) return NONE
  const own = transactions.filter(t => !t.deleted_at && (t.accountId === account.id || t.toAccountId === account.id))
  const opened = accountOpeningDate(account.createdAt, own.reduce<string | null>((m, t) => (!m || t.date < m ? t.date : m), null))
  if (!opened) return NONE

  const lines = new Set<number>()
  let future = 0
  let now = 0
  let rounding = 0
  for (const l of candidates) {
    const inst = l.installment!
    if (purchaseDateOf(l, statement.statementDate) >= opened) continue
    const amount = toMinor(l.amount!)
    // "Yine de gir" denmiş ya da elle girilmiş taksit kendi kaydıyla sayılıyor
    if (own.some(t => t.isInstallment && t.installIndex === inst.index && t.installTotal === inst.count && Math.abs(toMinor(t.amount) - amount) <= 5)) continue
    const left = inst.count - inst.index
    lines.add(l.index)
    future += amount * left
    now += amount
    rounding += left
  }
  if (!lines.size) return NONE

  const excess = systemDebt - bankDebt
  // Açılış borcu bu kadar taksidi içeremeyecek kadar küçükse içermiyordur
  if (-toMinor(account.initialBalance ?? 0) < (future || now)) return NONE
  // İçeriyorsa sistem gelecek taksitler kadar fazla borçludur; içermiyorsa en az
  // bu ayki taksitler kadar eksik. Hepsi son taksitse (gelecek pay 0) yalnız
  // ikincisine bakılır.
  if (future > 0 ? excess * 2 <= future : excess * 2 <= -now) return NONE
  // Bölmedeki kuruş yuvarlaması (333,34 + 333,33 + 333,33) fark sayılmaz
  if (Math.abs(excess - future) <= rounding) future = excess
  return { future, lines }
}
