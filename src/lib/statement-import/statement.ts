import type { PdfPage } from './pdf-text'
import { toMinor } from '@/lib/utils/money'
import { parseGarantiCard } from './garanti-card'
import { parseGarantiPeriod } from './garanti-period'
import { parseOdeabankAccount } from './odeabank-account'
import { parseOdeabankCard } from './odeabank-card'
import { parseOdeabankPeriod } from './odeabank-period'
import { parseKuveytCard } from './kuveyt-card'
import { parseKuveytScreenshot } from './kuveyt-period'
import { parseBurganScreenshots } from './burgan-period'
import type { OcrPage } from './ocr'
import { parseQnbPeriod, parseQnbStatement } from './qnb-card'
import { parseBurganCard } from './burgan-card'
import { parseYapiKrediCard } from './yapikredi-card'

/* ── Banka ekstresinin bankadan bağımsız biçimi ──────────────────────────────
   Her banka ayrıştırıcısı ekstreyi bu yapıya çevirir; eşleştirme motoru
   (classify.ts) yalnız bunu görür. Yeni banka = yeni ayrıştırıcı. */

export type LineKind =
  | 'purchase'   // harcama (taksitli ya da tek çekim)
  | 'refund'     // iade / alacak (ödeme değil)
  | 'payment'    // karta yapılan ödeme
  | 'fee'        // faiz, gecikme faizi, KKDF/BSMV, ücret
  | 'carry'      // önceki dönemden devir (kayıt değil, toplam kontrolü için)
  | 'bonus'      // yalnız bonus sütunu — kart borcunu etkilemez
  | 'debit'      // vadesiz hesap: hesaptan çıkan para
  | 'credit'     // vadesiz hesap: hesaba giren para

export interface StatementInstallment {
  /** Kaçıncı taksit (1 tabanlı) */
  index: number
  count: number
  /** Alımın toplam tutarı — HER ZAMAN POZİTİF büyüklük (bankanın "1.219,34x3=
   *  3.658,00" diye yazdığı tutar). Yön satırın `amount`ındadır: iade satırında
   *  amount negatiftir, total yine pozitif kalır. Tüketiciler yönü kendileri
   *  verir (classify.ts taksitli iadede `-total` kullanır); total da işaretli
   *  olursa yön iki kez uygulanıp iade borca dönüşür. */
  total: number
}

export interface StatementLine {
  /** Ekstredeki sıra (0 tabanlı) — kimlik ve kararlar bunu kullanır */
  index: number
  /** ISO tarih; tarihsiz satırlarda (faiz, devir) null */
  date: string | null
  /** Bankanın yazdığı haliyle (boşluklar tekilleştirilmiş) */
  description: string
  /** Kart borcuna etkisi: + borç (harcama, faiz), − alacak (ödeme, iade).
   *  null = yalnız bonus satırı. Vadesiz hesapta aynı yön: + hesaptan çıkan,
   *  − hesaba giren (önizleme girişleri yeşil "+" gösterir). */
  amount: number | null
  bonus: number | null
  installment: StatementInstallment | null
  /** Yurt dışı harcamanın asıl tutarı (TL dışı) */
  foreign: { amount: number; currency: string } | null
  kind: LineKind
  /** Bankanın satıra yazdığı kendi kategorisi (Garanti "Etiket": "Market",
   *  "Yeme / İçme") — kullanıcının kategorisine eşlenir */
  bankCategory?: string | null
  /** Vadesiz hesap: işlem saati ("02:43") ve işlemden sonraki bakiye */
  time?: string
  balance?: number
}

export interface StatementSummary {
  previous: number
  spending: number
  fees: number
  payments: number
  debt: number
  minPayment: number | null
}

export interface StatementCheck {
  ok: boolean
  /** Devir + satırların toplamı */
  computed: number
  /** Bankanın dönem borcu */
  expected: number
  diff: number
  issues: string[]
}

/** Vadesiz hesap dökümünün başlığı ve bakiyeleri */
export interface AccountInfo {
  iban: string
  owner: string
  periodStart: string
  periodEnd: string
  /** Dönem başı (ilk işlemden önceki) ve dönem sonu bakiyesi */
  openingBalance: number
  closingBalance: number
}

export interface ParsedStatement {
  /** custom: tanınmayan ekstre, sütunları kullanıcı eşledi (column-map.ts) */
  bank: 'garanti' | 'odeabank' | 'qnb' | 'burgan' | 'yapikredi' | 'kuveyt' | 'custom'
  bankLabel: string
  /** credit_card: kart ekstresi · checking: vadesiz hesap dökümü */
  type: 'credit_card' | 'checking'
  currency: 'TRY'
  /** Maskeli kart numaraları (son 4 hane), ekstrede geçtiği sırayla */
  cards: string[]
  /** Kart: hesap kesim tarihi · vadesiz: dönem sonu */
  statementDate: string
  dueDate: string | null
  prevStatementDate: string | null
  nextStatementDate: string | null
  nextDueDate: string | null
  summary: StatementSummary | null
  lines: StatementLine[]
  /** Kart: devir + satırlar = dönem borcu · vadesiz: bakiye zinciri */
  check: StatementCheck
  /** Yalnız vadesiz hesap dökümünde */
  account?: AccountInfo
  /** Henüz ekstresi kesilmemiş dönem içi işlem listesi: toplam kontrolü yok,
   *  tarihleri Kart Takvimi'ne yazılmaz */
  provisional?: boolean
  /** Yalnız elle sütun eşlenen ekstrede: eşleme hafızası anahtarı ve vadesiz
   *  dökümde bakiye sütunu okunup okunmadığı (yoksa bakiye kıyası gösterilmez) */
  mapped?: { signature: string; hasBalance: boolean }
}

/** Biçim tanınmadı: arayüz bu durumda hata yerine elle sütun eşleme adımını açar. */
export class UnrecognizedStatementError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'UnrecognizedStatementError'
  }
}

/** Desteklenen bankalardan birini tanıyıp ayrıştırır; tanınmazsa açıklayıcı hata. */
export function parseStatement(pages: PdfPage[]): ParsedStatement {
  const parsed = parseGarantiCard(pages) ?? parseQnbStatement(pages) ?? parseBurganCard(pages) ?? parseYapiKrediCard(pages) ?? parseQnbPeriod(pages) ?? parseGarantiPeriod(pages) ?? parseOdeabankCard(pages) ?? parseKuveytCard(pages) ?? parseOdeabankPeriod(pages) ?? parseOdeabankAccount(pages)
  if (parsed) return withDiffHint(parsed)
  throw new UnrecognizedStatementError('Bu ekstrenin biçimi henüz tanınmıyor. Şimdilik Garanti BBVA, QNB, Burgan (ON), Yapı Kredi, Odeabank ve Kuveyt Türk kredi kartı ekstresi, Garanti BBVA, QNB ve Odeabank dönem içi işlemler ve Odeabank vadesiz hesap dökümü (PDF) destekleniyor.')
}

/** Toplam tutmadığında farkın nereden geldiğine dair ipucu ekler: fark tam
 *  olarak kart ödemelerinin toplamına ya da tek bir satıra eşitse onu söyler.
 *  Yanlış satırı bulmak (kullanıcı için de, düzeltme için de) çok kolaylaşır. */
export function withDiffHint(st: ParsedStatement): ParsedStatement {
  const { check } = st
  if (check.ok || st.type !== 'credit_card' || !check.diff) return st
  const d = Math.abs(toMinor(check.diff))
  const tl = (n: number) => n.toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
  const payments = st.lines.filter(l => l.kind === 'payment' && l.amount !== null)
  const paySum = Math.abs(payments.reduce((s, l) => s + toMinor(l.amount!), 0))
  let hint: string | null = null
  if (payments.length && paySum === d) {
    hint = `Fark, kart ödemelerinin toplamına (${tl(paySum / 100)} TL) eşit: banka bu toplamda ödemeleri saymıyor olabilir.`
  } else {
    const same = st.lines.filter(l => l.amount !== null && Math.abs(toMinor(l.amount)) === d)
    if (same.length === 1) {
      const l = same[0]
      hint = `Fark, "${l.description}"${l.date ? ` (${l.date.slice(8, 10)}.${l.date.slice(5, 7)})` : ''} satırının tutarına eşit: bu satır yanlış okunmuş ya da banka toplamına katmıyor olabilir.`
    } else if (check.diff < 0) {
      hint = 'Okunan toplam bankanınkinden az: bazı satırlar (ör. sayfa geçişinde) okunamamış olabilir.'
    }
  }
  return hint ? { ...st, check: { ...check, issues: [...check.issues, hint] } } : st
}

/** Ekran görüntüsü (OCR) — yalnız ekstresi PDF olarak alınamayan dönem içi listeler.
 *  Uzun liste birden çok ekran görüntüsüyle (aşağı kaydırarak) gelebilir. */
export function parseScreenshots(pages: OcrPage[]): ParsedStatement {
  const kuveyt = pages.map(p => parseKuveytScreenshot(p))
  if (pages.length === 1 && kuveyt[0]) return kuveyt[0]
  if (kuveyt.some(Boolean)) throw new Error('Kuveyt Türk "Dönem İçi Harcamalar" ekranını tek ekran görüntüsü olarak yükleyin.')
  const burgan = parseBurganScreenshots(pages)
  if (burgan) return burgan
  throw new Error('Bu ekran görüntüsünün biçimi henüz tanınmıyor. Şimdilik Kuveyt Türk "Dönem İçi Harcamalar" ve Burgan (ON) "Kart Hareketleri → Dönem İçi" ekranları destekleniyor; diğer bankalar için PDF ekstre yükleyin.')
}

export const parseScreenshot = (page: OcrPage): ParsedStatement => parseScreenshots([page])
