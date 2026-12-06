import type { Transaction, Person, Category, Account } from '@/types'

import { trLower as lc } from './trLower'

/* İşlem başına aranacak metin (açıklama, satıcı, not, etiketler, tutar)
   küçük harfe çevrilmiş tek dize olarak bir kez hazırlanır. İşlem nesneleri
   değişmez (düzenleme yeni nesne üretir), bu yüzden WeakMap önbelleği güvenli;
   aramada her harfte 25 bin dönüşüm yapılmaz (Ara 2026 hız ölçümü). Alanlar
   arasına \u0000 konur: "Mig" + "ros" gibi iki alanın birleşimi eşleşmesin. */
const hayCache = new WeakMap<Transaction, string>()
function haystack(t: Transaction): string {
  let h = hayCache.get(t)
  if (h === undefined) {
    h = [
      lc(t.description), t.merchant != null ? lc(t.merchant) : '', t.notes != null ? lc(t.notes) : '',
      ...(t.tags ?? []).map(lc), String(t.amount), t.amount.toFixed(2).replace('.', ','),
    ].join('\u0000')
    hayCache.set(t, h)
  }
  return h
}

/**
 * Tüm alanlarda arama: açıklama, satıcı, not, etiket ve tutarın yanı sıra
 * kişi (aile üyesi / alıcı), kategori ve hesap ADLARI da eşleşir.
 * Ad eşleşmeleri önden id kümelerine çevrilir; işlem başına yalnız Set lookup yapılır.
 */
export function makeTxSearchMatcher(
  query: string,
  ctx: { people: Person[]; categories: Category[]; accounts: Account[] },
): (t: Transaction) => boolean {
  const q = lc(query.trim())
  if (!q) return () => true

  const personIds   = new Set(ctx.people.filter(p => lc(p.name).includes(q)).map(p => p.id))
  const categoryIds = new Set(ctx.categories.filter(c => lc(c.name).includes(q)).map(c => c.id))
  const accountIds  = new Set(ctx.accounts.filter(a => lc(a.name).includes(q)).map(a => a.id))

  return t =>
    haystack(t).includes(q) ||
    (t.familyMemberId != null && personIds.has(t.familyMemberId)) ||
    (t.recipientId    != null && personIds.has(t.recipientId)) ||
    // Çoklu kategori: bölünmüş işlem paylarından HERHANGİ biri eşleşirse bulunur.
    (t.categorySplits?.length
      ? t.categorySplits.some(s => categoryIds.has(s.categoryId))
      : (t.categoryId != null && categoryIds.has(t.categoryId))) ||
    accountIds.has(t.accountId) ||
    (t.toAccountId != null && accountIds.has(t.toAccountId))
}
