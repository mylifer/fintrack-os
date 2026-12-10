import type { CurrencyCode, Transaction } from '@/types'
import { toMinor, toMajor } from '@/lib/utils/money'

/* ── Taksit grubunda işaret bozulması (taksitli iade onarımı) ────────────────
   Bir taksit grubu YA tamamen borç YA tamamen iadedir; işaretleri karışık bir
   grup her zaman bozuktur.

   Böyle gruplar, Garanti "Dönem İçi İşlemler" dökümünden gelen taksitli
   iadelerde oluştu: döküm iadenin tutarını taksit başına basar (1/3 … 495,00−),
   toplamı kod taksit sayısıyla çarparak türetiyordu ve çarparken işareti
   koruyordu. Taksitleri bölüşen kural (ilk taksidi toplamdan düş, kalanı
   paylaştır) negatif ilk taksit + ters işaretli toplamla çalışınca sonraki
   taksitler BORCA dönüyordu:

     −495 (1/3)   +990 (2/3)   +990 (3/3)      → net +1.485 borç

   İçe aktarma tarafı düzeltildi (bkz. StatementInstallment: `total` her zaman
   pozitif büyüklüktür) ama o sırada kaydedilmiş satırlar olduğu gibi kaldı;
   kartın kullanılabilir limiti onlar düzelene kadar şişik kalır. Burası onları
   bulur, Ayarlar'daki onarım kartı da ne değişeceğini gösterip uygular.

   Doğru tutar İLK TAKSİTTEN okunur: ekstrede/dökümde basılı olan tek gerçek
   rakam odur (bozulma yalnız türetilen taksitlerde). Grubun her taksidi ilk
   taksit tutarına eşitlenir.

   Dokunulmayanlar (onarım veri kaybetmez):
   • borca bağlı taksitler (`debtId`) — başka bir defterin parçası,
   • çoklu kategori payı olan satırlar — tutar değişince paylar da yeniden
     dağıtılmalı; bunlar "elle kontrol et" diye ayrı listelenir,
   • 1. taksidi olmayan ya da işaretleri zaten tutarlı gruplar. */

export interface RefundSignChange {
  tx: Transaction
  from: number
  /** Düzeltilmiş tutar (ilk taksitle aynı, negatif) */
  to: number
}

export interface RefundSignFix {
  groupId: string
  accountId: string
  description: string
  currency: CurrencyCode
  count: number
  changes: RefundSignChange[]
  /** Kart borcundaki düzeltme (pozitif: borç bu kadar azalır) */
  debtDelta: number
}

export interface RefundSignUnresolved {
  groupId: string
  description: string
  /** Neden otomatik onarılamadı (kullanıcıya gösterilir) */
  reason: string
}

export interface RefundSignScan {
  fixes: RefundSignFix[]
  unresolved: RefundSignUnresolved[]
}

export function findRefundSignFixes(transactions: readonly Transaction[]): RefundSignScan {
  const groups = new Map<string, Transaction[]>()
  for (const t of transactions) {
    if (!t.isInstallment || !t.installGroupId || t.type !== 'expense') continue
    const g = groups.get(t.installGroupId)
    if (g) g.push(t)
    else groups.set(t.installGroupId, [t])
  }

  const fixes: RefundSignFix[] = []
  const unresolved: RefundSignUnresolved[] = []

  for (const [groupId, members] of groups) {
    const first = members.find(t => t.installIndex === 1)
    if (!first || toMinor(first.amount) >= 0) continue
    // Karışık işaret = bozuk grup. İadede tüm taksitler negatif olmalı.
    if (!members.some(t => toMinor(t.amount) > 0)) continue

    const description = first.description || 'Taksitli iade'
    if (members.some(t => t.debtId)) {
      unresolved.push({ groupId, description, reason: 'borca bağlı taksitler' })
      continue
    }
    if (members.some(t => t.categorySplits?.length)) {
      unresolved.push({ groupId, description, reason: 'çoklu kategori payı var' })
      continue
    }

    const to = first.amount
    const changes = members
      .filter(t => toMinor(t.amount) !== toMinor(to))
      .sort((a, b) => (a.installIndex ?? 0) - (b.installIndex ?? 0))
      .map(t => ({ tx: t, from: t.amount, to }))
    if (!changes.length) continue

    fixes.push({
      groupId,
      accountId: first.accountId,
      description,
      currency: first.currency,
      count: first.installTotal ?? members.length,
      changes,
      debtDelta: toMajor(changes.reduce((s, c) => s + (toMinor(c.from) - toMinor(c.to)), 0)),
    })
  }

  fixes.sort((a, b) => b.debtDelta - a.debtDelta)
  return { fixes, unresolved }
}

/** Önizlemedeki "kart borcu X azalır" toplamı: para birimine göre ayrı ve
 *  kuruş üzerinden. Eskiden dolar ve TL kartların düzeltmesi ondalıkla tek
 *  sayıya toplanıp ilk grubun para biriminde yazılıyordu. */
export function debtDeltaByCurrency(fixes: readonly RefundSignFix[]): { currency: CurrencyCode; amount: number }[] {
  const byCur = new Map<CurrencyCode, number>()
  for (const f of fixes) byCur.set(f.currency, (byCur.get(f.currency) ?? 0) + toMinor(f.debtDelta))
  return [...byCur.entries()].map(([currency, minor]) => ({ currency, amount: toMajor(minor) }))
}
