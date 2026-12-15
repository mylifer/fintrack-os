import type { Account, CurrencyCode, RecurringTransaction, Transaction } from '@/types'
import { toMinor } from '@/lib/utils/money'
import { merchantKey } from '@/lib/statement-import/merchant'
import { addMonthsIso } from '@/lib/statement-import/classify'

/* ── Taksitleri geri gruplama taraması ───────────────────────────────────────
   Bazı bankalar "dönem içi işlemler" listesine taksit bilgisi yazmaz (Odeabank,
   QNB): o ayın taksiti tek çekim olarak girilir. Aynı alımın her taksiti ayrı
   bir harcama olarak birikir; kart borcu doğrudur ama kayıtlar birbirine bağlı
   değildir, kalan taksit yükü görünmez.

   Burada aynı kartta, aynı işyerinden, aynı tutarda, birer ay arayla tekrar
   eden tek çekim harcamalar bulunur ve bir taksitli alım adayı olarak sunulur.
   Hiçbir şey kendiliğinden yazılmaz: kullanıcı hangi grubu onaracağını teker
   teker seçer (aylık abonelikler de aynı deseni gösterir, bkz. aşağıdaki not).

   KAPSAM DIŞI (elle kontrol edilsin diye ayrı listelenir): borca bağlı kayıt
   (`debtId`/`debtPrincipalId`), iadeye bağlı kayıt (`refundOfId`) ve çoklu
   kategori payı olan kayıt. Bunlara otomatik dokunulmaz (AGENTS.md).

   YANLIŞ POZİTİF: her ay aynı tutarda gelen abonelik de "aynı işyeri + aynı
   tutar + bir ay ara" desenine uyar. İki koruma var: (1) aynı hesapta, aynı
   tutarda, aylık ve etkin bir tekrarlayan şablon varsa grup hiç önerilmez,
   (2) arayüzde hiçbir kutu işaretli gelmez; kullanıcı onaylamadan yazılmaz. */

/** Taksit tarihi kaymasına izin verilen gün (banka vade günü oynatabilir). */
const DAY_SLACK = 4
const DAY = 86_400_000
const dayNum = (iso: string) => Math.round(Date.parse(`${iso}T00:00:00Z`) / DAY)
const dayDiff = (a: string, b: string) => Math.abs(dayNum(a) - dayNum(b))

export interface RegroupCandidate {
  /** Kararlı kimlik (seçim ve onarım bunun üzerinden gider) */
  key: string
  accountId: string
  accountName: string
  currency: CurrencyCode
  /** Gösterilecek ad (ilk kaydın açıklaması) */
  description: string
  /** Her taksidin tutarı (grupta hepsi aynı) */
  amount: number
  /** Alımın toplamı: tutar × taksit sayısı */
  total: number
  /** Tarih sırasında; sırası taksit numarasıdır */
  txs: Transaction[]
}

export interface RegroupManual {
  key: string
  accountName: string
  description: string
  amount: number
  currency: CurrencyCode
  /** Neden otomatik onarılmıyor */
  why: string
}

export interface RegroupScan {
  candidates: RegroupCandidate[]
  manual: RegroupManual[]
  /** Aday çıkmadığında sebebi görünür olsun diye: taranan kart ve harcama sayısı */
  scope: { cards: number; rows: number }
}

type TxLike = Transaction

/** Kaydın otomatik dokunulmaması gereken bir bağı var mı? */
function manualReason(t: TxLike): string | null {
  if (t.debtId || t.debtPrincipalId) return 'borca bağlı'
  if (t.refundOfId) return 'bir iadeye bağlı'
  if (t.categorySplits?.length) return 'çoklu kategori payı var'
  return null
}

const keyOf = (t: TxLike) =>
  `${t.accountId}|${merchantKey(t.merchant ?? t.description)}|${toMinor(t.amount)}|${t.currency}`

/** Aynı kartta aynı işyerinden, aynı tutarda, birer ay arayla gelen tek çekim
 *  harcamaları taksitli alım adayı olarak toplar. */
export function findInstallmentRegroups(
  transactions: readonly Transaction[],
  accounts: readonly Pick<Account, 'id' | 'name' | 'type'>[],
  recurring: readonly Pick<RecurringTransaction, 'accountId' | 'amount' | 'description' | 'isActive' | 'frequency'>[] = [],
): RegroupScan {
  const cards = new Map(accounts.filter(a => a.type === 'credit_card').map(a => [a.id, a.name]))
  if (cards.size === 0) return { candidates: [], manual: [], scope: { cards: 0, rows: 0 } }

  // Aylık ve etkin tekrarlayan şablonlar: abonelik deseni taksit sanılmasın
  const subs = new Set(
    recurring
      .filter(r => r.isActive && r.frequency === 'monthly')
      .map(r => `${r.accountId}|${merchantKey(r.description)}|${toMinor(r.amount)}`),
  )

  const buckets = new Map<string, TxLike[]>()
  const manual: RegroupManual[] = []
  const manualSeen = new Set<string>()
  let rows = 0

  for (const t of transactions) {
    if (t.deleted_at || t.type !== 'expense' || t.isInstallment || t.systemKind) continue
    if (!cards.has(t.accountId)) continue
    // Harcama (+); iade (−) ve sıfır tutar aday değil
    if (toMinor(t.amount) <= 0) continue
    rows++
    const k = keyOf(t)
    const why = manualReason(t)
    if (why) {
      if (!manualSeen.has(k)) {
        manualSeen.add(k)
        manual.push({ key: k, accountName: cards.get(t.accountId)!, description: t.description, amount: t.amount, currency: t.currency, why })
      }
      continue
    }
    const list = buckets.get(k)
    if (list) list.push(t)
    else buckets.set(k, [t])
  }

  const candidates: RegroupCandidate[] = []
  for (const [k, list] of buckets) {
    if (list.length < 2) continue
    const [accountId, merch] = k.split('|')
    if (subs.has(`${accountId}|${merch}|${toMinor(list[0].amount)}`)) continue
    const sorted = [...list].sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id))

    // Birer ay arayla giden en uzun zincirleri ayır
    let run: TxLike[] = [sorted[0]]
    const flush = () => {
      if (run.length < 2) return
      const first = run[0]
      candidates.push({
        key: `${k}|${first.id}`,
        accountId: first.accountId,
        accountName: cards.get(first.accountId)!,
        currency: first.currency,
        description: first.description,
        amount: first.amount,
        total: Number((first.amount * run.length).toFixed(2)),
        txs: run,
      })
    }
    for (let i = 1; i < sorted.length; i++) {
      const prev = run[run.length - 1]
      const next = sorted[i]
      if (dayDiff(addMonthsIso(prev.date, 1), next.date) <= DAY_SLACK) run.push(next)
      else { flush(); run = [next] }
    }
    flush()
  }

  candidates.sort((a, b) => b.txs[0].date.localeCompare(a.txs[0].date) || a.description.localeCompare(b.description, 'tr'))
  return { candidates, manual, scope: { cards: cards.size, rows } }
}
