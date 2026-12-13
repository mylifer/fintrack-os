import { differenceInCalendarDays, parseISO } from 'date-fns'
import { computeTransactionEffect, excludeFuture, txTouchesAccount } from './calculations'
import { today } from './date'
import { toMinor, toMajor } from './money'
import { isReconciliation } from './reconciliation'
import type { Account, ReconcileStamp, Transaction } from '@/types'

/* ── Hesap mutabakatı ────────────────────────────────────────────────────────

   Muhasebedeki banka mutabakatının karşılığı: "şu tarih itibarıyla bakiye şu
   kadardı ve bankayla tuttu". Üç ayrı bilgiyi birbirine karıştırmadan tutar:

   1. MUTABAKAT (`ReconcileStamp`) — kullanıcının elle onayladığı an. Bakiye
      Eşitle penceresinden gelir; fark sıfır olsa bile damga düşer (eskiden
      fark yoksa hiç iz kalmıyordu, "kontrol ettim, tutuyor" bilgisi kayboluyordu).
   2. KAPSAMA (`Coverage`) — yüklenmiş ekstrelerden TÜRETİLİR, hiçbir yeni alan
      yazmaz: onaylanmış ekstrelerin en geç dönem sonu. "İşlemler bu tarihe
      kadar eksiksiz" demektir; bakiyenin tuttuğunu söylemez.
   3. SON İŞLEM — hesapta kayıtlı en geç işlem tarihi. "Aylarca bir şey
      girmedim mi, yoksa gerçekten hareket yok mu" sorusunu ayırır.

   Neden önemli: fark analizinde aramanın başlangıç noktası budur. Mutabakat
   30 Kasım'daysa bugün çıkan uyuşmazlık 30 Kasım SONRASINDAKİ kayıtlardan
   gelir; 1400 işlemin tamamı şüpheli olmaktan çıkar.

   Modül saftır: store ya da db import etmez, `new Date()` yalnız çağıranın
   verdiği `asOf` boşsa kullanılır (testler tarih sabitleyebilir).
──────────────────────────────────────────────────────────────────────────── */

/** Bu kadar günden eski mutabakat "tazeliğini yitirmiş" sayılır (ayda bir
 *  mutabakat pratiğine göre bir ay + payda). */
export const STALE_DAYS = 45

/** Hesapta saklanan en fazla damga: geçmiş defteri sınırsız büyümesin. */
export const STAMP_LIMIT = 24

/** Ekstreden türetilen kapsama. */
export interface Coverage {
  /** Onaylanmış en geç ekstrenin dönem sonu (yyyy-MM-dd) */
  through: string
  /** O ekstrenin onaylandığı an (ISO) */
  committedAt: string
  fileName: string
  /** Dönem içi liste (ekstresi kesilmemiş): kapsar ama toplam kontrolü yoktur */
  provisional: boolean
}

/** `statementCoverage` için gereken en az alan — StatementDraft bu şekle uyar. */
export interface CoverageSource {
  accountId: string
  committedAt?: string
  fileName: string
  statement: { statementDate: string; provisional?: boolean }
}

export interface ReconcileState {
  /** En son mutabakat damgası */
  stamp: ReconcileStamp | null
  /** Ekstrelerden türetilen kapsama */
  coverage: Coverage | null
  /** Hesaptaki en geç işlem tarihi */
  lastEntry: string | null
  /** Mutabakat ve kapsamadan hangisi daha ileriyse onun tarihi: "buraya kadar
   *  doğrulanmış" noktası. Fark analizi bu tarihten sonrasına bakar. */
  verifiedThrough: string | null
  /** `verifiedThrough` üstünden geçen gün; doğrulama hiç yoksa null */
  staleDays: number | null
  /** none: hiç doğrulama yok · stale: eskimiş · ok: taze */
  status: 'none' | 'stale' | 'ok'
}

const day = (iso: string) => iso.slice(0, 10)

/** İki gün arasındaki tam gün farkı (b − a). */
export function daysBetween(a: string, b: string): number {
  return differenceInCalendarDays(parseISO(day(b)), parseISO(day(a)))
}

/** En son (en yeni) mutabakat damgası. Liste sırasına güvenilmez: `through`
 *  en ileri olan seçilir, eşitlikte daha sonra atılan damga kazanır. */
export function lastStamp(account: Pick<Account, 'reconciliations'>): ReconcileStamp | null {
  const list = account.reconciliations
  if (!list || list.length === 0) return null
  return list.reduce((best, s) =>
    s.through > best.through || (s.through === best.through && s.at > best.at) ? s : best)
}

/** Yeni damgayı listeye ekler: en yenisi başta, sınır aşılırsa en eskisi düşer.
 *  Aynı `through` için ikinci damga eskisinin YERİNE geçer — aynı gün iki kez
 *  mutabakat yapınca defter aynı tarihten iki satırla şişmesin. */
export function pushStamp(
  list: readonly ReconcileStamp[] | undefined,
  stamp: ReconcileStamp,
): ReconcileStamp[] {
  const rest = (list ?? []).filter(s => s.through !== stamp.through)
  return [stamp, ...rest]
    .sort((a, b) => (a.through === b.through ? b.at.localeCompare(a.at) : b.through.localeCompare(a.through)))
    .slice(0, STAMP_LIMIT)
}

/** Bir damgayı defterden çıkarır. Kimlik `at` + `through` ikilisidir: `at`
 *  damganın atıldığı an olduğu için tek başına da ayırt eder, ama `through`
 *  karşılaştırması aynı anda yazılmış iki satırın karışmasını da engeller.
 *  Liste değişmezdir; yeni dizi döner (eşleşme yoksa aynı içerikle). */
export function removeStamp(
  list: readonly ReconcileStamp[] | undefined,
  stamp: Pick<ReconcileStamp, 'at' | 'through'>,
): ReconcileStamp[] {
  return (list ?? []).filter(s => !(s.at === stamp.at && s.through === stamp.through))
}

/** Bu damganın oluşturduğu düzeltme ("hayalet") işlemi — varsa.
 *
 *  Fark sıfırsa düzeltme yoktur. Fark varsa Bakiye Eşitle penceresi mutabakat
 *  GÜNÜNE, farkın büyüklüğü kadar, `systemKind: 'reconciliation'` bir satır
 *  yazar; burada aynı üçlüyle (hesap + gün + tutar) geri bulunur. Tutar
 *  karşılaştırması kuruşta yapılır: ondalık toplamada 0.01'lik kaymalar olur.
 *
 *  Aynı gün aynı tutarda iki düzeltme varsa ilki döner — damgalar `through`
 *  başına tek olduğu için bu ancak elle girilmiş bir satırla olabilir. */
export function stampCorrection<T extends Pick<Transaction, 'accountId' | 'date' | 'amount' | 'tags' | 'systemKind'>>(
  transactions: readonly T[],
  accountId: string,
  stamp: Pick<ReconcileStamp, 'through' | 'diff'>,
): T | null {
  if (stamp.diff === 0) return null
  const want = Math.round(Math.abs(stamp.diff) * 100)
  for (const t of transactions) {
    if (t.accountId !== accountId) continue
    if (day(t.date) !== day(stamp.through)) continue
    if (!isReconciliation(t)) continue
    if (Math.round(Math.abs(t.amount) * 100) !== want) continue
    return t
  }
  return null
}

/** Onaylanmış ekstrelerden hesabın kapsama tarihi.
 *
 *  Tarih DÖNEM SONUNA göre seçilir, yükleme sırasına göre değil: eski bir
 *  ekstre sonradan yüklenince kapsama geriye kaymaz. Yarım kalan taslak
 *  (committedAt yok) kapsama sağlamaz — kararlar henüz yazılmamıştır. */
export function statementCoverage(
  sources: readonly CoverageSource[],
  accountId: string,
): Coverage | null {
  let best: Coverage | null = null
  for (const s of sources) {
    if (s.accountId !== accountId || !s.committedAt) continue
    const through = day(s.statement.statementDate)
    if (best && through <= best.through) continue
    best = { through, committedAt: s.committedAt, fileName: s.fileName, provisional: !!s.statement.provisional }
  }
  return best
}

/** Hesaptaki en geç işlem tarihi. Gelecek tarihli (planlanmış) kayıtlar
 *  sayılmaz: onlar "girdiğim son işlem" değil, henüz olmamış işlemdir. */
export function lastEntryDate(
  transactions: readonly Transaction[],
  accountId: string,
  asOf: string = today(),
): string | null {
  let best: string | null = null
  for (const t of transactions) {
    if (t.accountId !== accountId && t.toAccountId !== accountId) continue
    const d = day(t.date)
    if (d > asOf) continue
    if (!best || d > best) best = d
  }
  return best
}

export function reconcileState(
  account: Pick<Account, 'id' | 'reconciliations'>,
  transactions: readonly Transaction[],
  sources: readonly CoverageSource[],
  asOf: string = today(),
): ReconcileState {
  const stamp    = lastStamp(account)
  const coverage = statementCoverage(sources, account.id)
  const lastEntry = lastEntryDate(transactions, account.id, asOf)

  const verifiedThrough = stamp && coverage
    ? (stamp.through > coverage.through ? stamp.through : coverage.through)
    : (stamp?.through ?? coverage?.through ?? null)

  const staleDays = verifiedThrough === null ? null : Math.max(0, daysBetween(verifiedThrough, asOf))
  const status: ReconcileState['status'] =
    staleDays === null ? 'none' : staleDays > STALE_DAYS ? 'stale' : 'ok'

  return { stamp, coverage, lastEntry, verifiedThrough, staleDays, status }
}

/** Yüklenmek üzere olan ekstrenin dönemi zaten kapsanıyor mu?
 *  Mükerrer yüklemeyi yüklemeden ÖNCE söylemek için kullanılır. */
export function alreadyCovered(coverage: Coverage | null, statementDate: string): boolean {
  return !!coverage && day(statementDate) <= coverage.through
}

/* ── "Mutabakattan bu yana" ──────────────────────────────────────────────────

   Mutabakat damgası bir ÇAPADIR: o gün bakiyenin şu olduğu bankayla teyit
   edildi. O günden bugüne giren işlemlerin net etkisi çapaya eklenince
   bugünkü bakiye ÇIKMALIDIR. Çıkmıyorsa fark, mutabakat gününden ÖNCEKİ
   kayıtlarda sonradan yapılan bir değişiklikten gelir (silinen, tutarı
   düzeltilen ya da geriye dönük eklenen bir satır). Aranacak yer orasıdır.

   Çapası olmayan hesapta (yalnız ekstre kapsaması var, elle mutabakat yok)
   beklenen bakiye hesaplanamaz; yalnız o tarihten sonraki hareket listelenir.
──────────────────────────────────────────────────────────────────────────── */

export interface SinceReview {
  /** Hangi tarihten sonrasına bakılıyor (verifiedThrough) */
  from: string | null
  /** Çapa var mı: elle atılmış mutabakat damgası */
  anchored: boolean
  /** O gün teyit edilen bakiye */
  anchorBalance: number | null
  /** O tarihten bugüne işlemlerin hesaba net etkisi */
  movement: number
  /** Çapa + hareket = bugün olması gereken bakiye */
  expected: number | null
  /** Hesabın bugünkü bakiyesi */
  actual: number
  /** Gerçek − beklenen. 0 değilse mutabakat gününden ÖNCESİ değişmiş. */
  drift: number | null
  /** Listedeki işlemler, yeniden eskiye */
  transactions: Transaction[]
  /** Listedeki para girişleri ve çıkışları (hesap para biriminde) */
  inflow: number
  outflow: number
}

export function sinceReview(
  account: Pick<Account, 'id' | 'currency' | 'balance' | 'reconciliations'>,
  transactions: readonly Transaction[],
  sources: readonly CoverageSource[],
  asOf: string = today(),
): SinceReview {
  const state = reconcileState(account, transactions, sources, asOf)
  const from = state.verifiedThrough

  // Bakiyeyle aynı kümeye bakılır: gelecek tarihli ve onay bekleyen kayıtlar
  // bakiyeye girmediği için beklenen bakiyeye de girmemeli.
  const posted = excludeFuture([...transactions], asOf)
  const since = from === null
    ? []
    : posted.filter(t => txTouchesAccount(t, account.id) && day(t.date) > from)
  since.sort((a, b) => (a.date === b.date ? b.createdAt.localeCompare(a.createdAt) : b.date.localeCompare(a.date)))

  const movement = computeTransactionEffect(account, since)

  let inMinor = 0, outMinor = 0
  for (const t of since) {
    const effect = computeTransactionEffect(account, [t])
    if (effect >= 0) inMinor += toMinor(effect)
    else outMinor -= toMinor(effect)
  }

  const anchored = state.stamp !== null && state.stamp.through === from
  const anchorBalance = anchored ? state.stamp!.balance : null
  const expected = anchorBalance === null ? null : toMajor(toMinor(anchorBalance) + toMinor(movement))
  const actual = account.balance
  const drift = expected === null ? null : toMajor(toMinor(actual) - toMinor(expected))

  return {
    from, anchored, anchorBalance, movement, expected, actual, drift,
    transactions: since, inflow: toMajor(inMinor), outflow: toMajor(outMinor),
  }
}
