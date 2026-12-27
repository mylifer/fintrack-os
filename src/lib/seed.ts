import { clearHealthDecisions } from '@/lib/data-health/dismiss'
import { db } from '@/lib/db'
import { supabase } from '@/lib/supabase'
import { getUserId } from '@/lib/auth'
import { localBulkUpsert } from '@/lib/sync/engine'
import { rowInActiveWorkspace } from '@/lib/workspace-context'
import { isLive } from '@/lib/sync/tombstone'
import { createCloudBackup } from '@/lib/auto-backup'
import { sharedOwnedWorkspaceIds } from '@/lib/sharing'
import { removeAllDocuments } from '@/lib/account-documents'
import type {
  Account, Transaction, Budget, Debt,
  Person, RecurringTransaction, InvestmentTransaction,
} from '@/types'

// ── Demo IDs ─────────────────────────────────────────────────────────────────
// Supabase id columns are type uuid. Kimlikler her yüklemede RASTGELE üretilir:
// sabit UUID'ler, demo verisini birden fazla kullanıcı yüklediğinde bulutta
// aynı satır kimliğinin iki hesap tarafından sahiplenilmesine ve kalıcı RLS
// çakışmalarına yol açıyordu (Temmuz 2026 vakası — bkz. lib/demo-cleanup.ts).

let ACC_CHK  = ''
let ACC_SAV  = ''
let ACC_CC   = ''
let ACC_CSH  = ''

let PRS_SPOUSE = ''
let PRS_CHILD  = ''
let PRS_AYSE   = ''
let PRS_MEHMET = ''

let DEBT_CAR    = ''
let DEBT_MEHMET = ''
let DEBT_AYSE   = ''

let INST_PHONE  = ''
let INST_LAPTOP = ''

// ── Guard ────────────────────────────────────────────────────────────────────

const DEMO_CHK_NAME = 'Garanti BBVA Vadesiz'

export async function isDemoLoaded(): Promise<boolean> {
  const accounts = (await db.accounts.toArray()).filter(rowInActiveWorkspace)
  const acc = accounts.find(a => a.name === DEMO_CHK_NAME && !a.deleted_at)
  if (!acc) return false
  const txCount = await db.transactions.where('accountId').equals(acc.id).count()
  return txCount > 5
}

// ── Main ─────────────────────────────────────────────────────────────────────

export async function loadDemoData(): Promise<void> {
  if (await isDemoLoaded()) return

  ACC_CHK = crypto.randomUUID()
  ACC_SAV = crypto.randomUUID()
  ACC_CC  = crypto.randomUUID()
  ACC_CSH = crypto.randomUUID()
  PRS_SPOUSE = crypto.randomUUID()
  PRS_CHILD  = crypto.randomUUID()
  PRS_AYSE   = crypto.randomUUID()
  PRS_MEHMET = crypto.randomUUID()
  DEBT_CAR    = crypto.randomUUID()
  DEBT_MEHMET = crypto.randomUUID()
  DEBT_AYSE   = crypto.randomUUID()
  INST_PHONE  = crypto.randomUUID()
  INST_LAPTOP = crypto.randomUUID()

  // Yalnız aktif çalışma alanının canlı kategorileri: başka alanın ya da
  // silinmiş (tombstone) aynı adlı kategorisi demo işlemlerine bağlanmasın.
  const cats = (await db.categories.toArray()).filter(cat => isLive(cat) && rowInActiveWorkspace(cat))
  const c = Object.fromEntries(cats.map(cat => [cat.name, cat.id])) as Record<string, string>

  const now = new Date().toISOString()

  // ── Accounts ─────────────────────────────────────────────────────────────
  const accounts: Account[] = [
    {
      id: ACC_CHK, name: 'Garanti BBVA Vadesiz', type: 'checking', currency: 'TRY',
      balance: 0, initialBalance: 25000, color: '#1A5CA3', icon: '🏦',
      isArchived: false, createdAt: now,
    },
    {
      id: ACC_SAV, name: 'Akbank Birikim', type: 'savings', currency: 'TRY',
      balance: 0, initialBalance: 60000, color: '#059669', icon: '🏦',
      isArchived: false, createdAt: now,
    },
    {
      id: ACC_CC, name: 'Yapı Kredi Platinum', type: 'credit_card', currency: 'TRY',
      balance: 0, initialBalance: 0, color: '#111110', icon: '💳',
      isArchived: false, createdAt: now,
      creditLimit: 60000, statementDay: 28, dueDay: 10, minPayPct: 3,
    },
    {
      id: ACC_CSH, name: 'Nakit', type: 'cash', currency: 'TRY',
      balance: 0, initialBalance: 1200, color: '#C4732A', icon: '💵',
      isArchived: false, createdAt: now,
    },
  ]

  // ── People ────────────────────────────────────────────────────────────────
  const people: Person[] = [
    { id: PRS_SPOUSE,  name: 'Eş',          role: 'family_member', createdAt: now },
    { id: PRS_CHILD,   name: 'Çocuk',        role: 'family_member', createdAt: now },
    { id: PRS_AYSE,    name: 'Ayşe Kaya',    role: 'recipient',     createdAt: now },
    { id: PRS_MEHMET,  name: 'Mehmet Demir', role: 'recipient',     createdAt: now },
  ]

  // ── Transactions ──────────────────────────────────────────────────────────
  function d(m: number, day: number) {
    return `2026-${String(m).padStart(2, '0')}-${String(day).padStart(2, '0')}`
  }

  function tx(opts: {
    date: string
    type: 'expense' | 'income' | 'transfer'
    amount: number
    currency?: 'TRY' | 'USD' | 'EUR' | 'GBP'
    accountId: string
    toAccountId?: string
    catName?: string
    description: string
    notes?: string
    tags?: string[]
    merchant?: string
    familyMemberId?: string
    recipientId?: string
    isInstallment?: boolean
    installTotal?: number
    installIndex?: number
    installGroupId?: string
    debtId?: string
  }): Transaction {
    return {
      id: crypto.randomUUID(),
      type: opts.type,
      amount: opts.amount,
      amountTry: opts.amount, // demo data is TRY → base value equals amount (S2/S3)
      currency: opts.currency ?? 'TRY',
      date: opts.date,
      accountId: opts.accountId,
      toAccountId: opts.toAccountId,
      categoryId: opts.catName ? (c[opts.catName] ?? undefined) : undefined,
      description: opts.description,
      notes: opts.notes,
      tags: opts.tags,
      merchant: opts.merchant,
      familyMemberId: opts.familyMemberId ?? null,
      recipientId: opts.recipientId ?? null,
      isInstallment: opts.isInstallment ?? false,
      installTotal: opts.installTotal,
      installIndex: opts.installIndex,
      installGroupId: opts.installGroupId,
      debtId: opts.debtId,
      createdAt: now,
      updatedAt: now,
    }
  }

  const txs: Transaction[] = [

    // ══════════════════ JANUARY ══════════════════
    tx({ date: d(1,1),  type: 'expense', amount: 18500, accountId: ACC_CHK, catName: 'Kira', description: 'Ocak Kirası', notes: 'Ev kirası — aylık ödeme', tags: ['sabit-gider'], merchant: 'Apartman Yönetimi' }),
    tx({ date: d(1,5),  type: 'expense', amount: 1240,  accountId: ACC_CC,  catName: 'Market',        description: 'Migros Alışveriş', merchant: 'Migros', familyMemberId: PRS_SPOUSE }),
    tx({ date: d(1,5),  type: 'expense', amount: 4500,  accountId: ACC_CHK, catName: 'Diğer Gider',   description: 'Araba Kredisi Taksiti', tags: ['kredi','sabit-gider'], debtId: DEBT_CAR }),
    tx({ date: d(1,7),  type: 'expense', amount: 1380,  accountId: ACC_CC,  catName: 'Ulaşım',        description: 'Akaryakıt', merchant: 'Shell', notes: 'Haftalık yakıt' }),
    tx({ date: d(1,8),  type: 'expense', amount: 620,   accountId: ACC_CC,  catName: 'Yemek',  description: 'Nusret Steakhouse', merchant: 'Nusret', familyMemberId: PRS_SPOUSE }),
    tx({ date: d(1,10), type: 'expense', amount: 520,   accountId: ACC_CHK, catName: 'Faturalar',     description: 'Elektrik Faturası', tags: ['fatura','sabit-gider'] }),
    tx({ date: d(1,11), type: 'expense', amount: 380,   accountId: ACC_CHK, catName: 'Faturalar',     description: 'Doğalgaz Faturası', tags: ['fatura','sabit-gider'] }),
    tx({ date: d(1,12), type: 'expense', amount: 350,   accountId: ACC_CHK, catName: 'Faturalar',     description: 'İnternet Faturası', tags: ['fatura','sabit-gider'] }),
    tx({ date: d(1,13), type: 'expense', amount: 970,   accountId: ACC_CC,  catName: 'Market',        description: 'Carrefour Market', merchant: 'CarrefourSA', familyMemberId: PRS_SPOUSE }),
    tx({ date: d(1,15), type: 'expense', amount: 320,   accountId: ACC_CC,  catName: 'Eğlence',       description: 'Netflix & Spotify', merchant: 'Netflix', tags: ['abonelik'] }),
    tx({ date: d(1,17), type: 'expense', amount: 680,   accountId: ACC_CC,  catName: 'Market',        description: 'BİM Alışveriş', merchant: 'BİM' }),
    tx({ date: d(1,18), type: 'expense', amount: 1050,  accountId: ACC_CC,  catName: 'Ulaşım',        description: 'Akaryakıt', merchant: 'BP' }),
    tx({ date: d(1,20), type: 'expense', amount: 480,   accountId: ACC_CC,  catName: 'Yemek',  description: 'Çıtır Ev Yemekleri', merchant: 'Getir' }),
    tx({ date: d(1,22), type: 'expense', amount: 1800,  accountId: ACC_CC,  catName: 'Giyim',         description: 'Zara', merchant: 'Zara', familyMemberId: PRS_SPOUSE }),
    tx({ date: d(1,23), type: 'expense', amount: 750,   accountId: ACC_CC,  catName: 'Market',        description: 'Migros Market', merchant: 'Migros' }),
    tx({ date: d(1,25), type: 'income',  amount: 42000, accountId: ACC_CHK, catName: 'Maaş',          description: 'Ocak Maaşı', notes: 'Ocak 2026 maaş ödemesi' }),
    tx({ date: d(1,25), type: 'income',  amount: 15000, accountId: ACC_CHK, catName: 'Maaş',          description: 'Eş Maaşı', familyMemberId: PRS_SPOUSE }),
    tx({ date: d(1,26), type: 'expense', amount: 350,   accountId: ACC_CC,  catName: 'Eğlence',       description: 'Sinema', merchant: 'Cinemaximum', familyMemberId: PRS_CHILD }),
    tx({ date: d(1,28), type: 'transfer', amount: 5000, accountId: ACC_CHK, toAccountId: ACC_SAV,     description: 'Aylık Birikim' }),
    tx({ date: d(1,30), type: 'expense', amount: 280,   accountId: ACC_CSH, catName: 'Yemek',  description: 'Simitçi & Kahve' }),

    // ══════════════════ FEBRUARY ══════════════════
    tx({ date: d(2,1),  type: 'expense', amount: 18500, accountId: ACC_CHK, catName: 'Kira', description: 'Şubat Kirası', tags: ['sabit-gider'], merchant: 'Apartman Yönetimi' }),
    tx({ date: d(2,4),  type: 'expense', amount: 890,   accountId: ACC_CC,  catName: 'Market',        description: 'Migros Market', merchant: 'Migros', familyMemberId: PRS_SPOUSE }),
    tx({ date: d(2,5),  type: 'expense', amount: 4500,  accountId: ACC_CHK, catName: 'Diğer Gider',   description: 'Araba Kredisi Taksiti', tags: ['kredi'], debtId: DEBT_CAR }),
    tx({ date: d(2,6),  type: 'expense', amount: 1350,  accountId: ACC_CC,  catName: 'Ulaşım',        description: 'Akaryakıt', merchant: 'Shell' }),
    tx({ date: d(2,8),  type: 'expense', amount: 420,   accountId: ACC_CC,  catName: 'Yemek',  description: 'Köfteci Yusuf', merchant: 'Köfteci Yusuf' }),
    tx({ date: d(2,10), type: 'expense', amount: 610,   accountId: ACC_CHK, catName: 'Faturalar',     description: 'Elektrik Faturası', tags: ['fatura'] }),
    tx({ date: d(2,11), type: 'expense', amount: 410,   accountId: ACC_CHK, catName: 'Faturalar',     description: 'Doğalgaz Faturası', tags: ['fatura'] }),
    tx({ date: d(2,12), type: 'expense', amount: 350,   accountId: ACC_CHK, catName: 'Faturalar',     description: 'İnternet Faturası', tags: ['fatura'] }),
    tx({ date: d(2,14), type: 'expense', amount: 2400,  accountId: ACC_CC,  catName: 'Giyim',         description: 'Mavi & LC Waikiki', merchant: 'Mavi', familyMemberId: PRS_CHILD }),
    tx({ date: d(2,15), type: 'expense', amount: 5000,  accountId: ACC_CHK, catName: 'Diğer Gider',   description: 'Mehmet\'e Ödeme', notes: 'Borç geri ödemesi', recipientId: PRS_MEHMET, debtId: DEBT_MEHMET }),
    tx({ date: d(2,16), type: 'expense', amount: 1050,  accountId: ACC_CC,  catName: 'Market',        description: 'Carrefour Market', merchant: 'CarrefourSA' }),
    tx({ date: d(2,18), type: 'expense', amount: 320,   accountId: ACC_CC,  catName: 'Eğlence',       description: 'Netflix & Spotify', tags: ['abonelik'] }),
    tx({ date: d(2,19), type: 'expense', amount: 1100,  accountId: ACC_CC,  catName: 'Ulaşım',        description: 'Akaryakıt', merchant: 'BP' }),
    tx({ date: d(2,21), type: 'expense', amount: 680,   accountId: ACC_CC,  catName: 'Market',        description: 'A101 Market', merchant: 'A101' }),
    tx({ date: d(2,22), type: 'expense', amount: 850,   accountId: ACC_CC,  catName: 'Yemek',  description: 'Burger Lab', merchant: 'Burger Lab', familyMemberId: PRS_CHILD }),
    tx({ date: d(2,25), type: 'income',  amount: 42000, accountId: ACC_CHK, catName: 'Maaş',          description: 'Şubat Maaşı' }),
    tx({ date: d(2,25), type: 'income',  amount: 15000, accountId: ACC_CHK, catName: 'Maaş',          description: 'Eş Maaşı', familyMemberId: PRS_SPOUSE }),
    tx({ date: d(2,26), type: 'expense', amount: 450,   accountId: ACC_CC,  catName: 'Sağlık',        description: 'Eczane', merchant: 'Eczane' }),
    tx({ date: d(2,27), type: 'expense', amount: 780,   accountId: ACC_CC,  catName: 'Market',        description: 'Migros Market', merchant: 'Migros' }),
    tx({ date: d(2,28), type: 'transfer', amount: 4000, accountId: ACC_CHK, toAccountId: ACC_SAV,     description: 'Aylık Birikim' }),

    // ══════════════════ MARCH ══════════════════
    tx({ date: d(3,1),  type: 'expense', amount: 18500, accountId: ACC_CHK, catName: 'Kira', description: 'Mart Kirası', tags: ['sabit-gider'] }),
    tx({ date: d(3,3),  type: 'expense', amount: 920,   accountId: ACC_CC,  catName: 'Market',        description: 'Migros Market', merchant: 'Migros' }),
    tx({ date: d(3,5),  type: 'expense', amount: 4500,  accountId: ACC_CHK, catName: 'Diğer Gider',   description: 'Araba Kredisi Taksiti', tags: ['kredi'], debtId: DEBT_CAR }),
    tx({ date: d(3,5),  type: 'expense', amount: 1280,  accountId: ACC_CC,  catName: 'Ulaşım',        description: 'Akaryakıt', merchant: 'Shell' }),
    tx({ date: d(3,7),  type: 'expense', amount: 560,   accountId: ACC_CC,  catName: 'Yemek',  description: 'Şişhane Restaurant', merchant: 'Şişhane' }),
    tx({ date: d(3,10), type: 'expense', amount: 580,   accountId: ACC_CHK, catName: 'Faturalar',     description: 'Elektrik Faturası', tags: ['fatura'] }),
    tx({ date: d(3,11), type: 'expense', amount: 290,   accountId: ACC_CHK, catName: 'Faturalar',     description: 'Doğalgaz Faturası', tags: ['fatura'] }),
    tx({ date: d(3,12), type: 'expense', amount: 350,   accountId: ACC_CHK, catName: 'Faturalar',     description: 'İnternet Faturası', tags: ['fatura'] }),
    tx({ date: d(3,14), type: 'expense', amount: 1100,  accountId: ACC_CC,  catName: 'Market',        description: 'Carrefour Market', merchant: 'CarrefourSA' }),
    tx({ date: d(3,16), type: 'expense', amount: 320,   accountId: ACC_CC,  catName: 'Eğlence',       description: 'Netflix & Spotify', tags: ['abonelik'] }),
    tx({ date: d(3,18), type: 'expense', amount: 4500,  accountId: ACC_CC,  catName: 'Teknoloji',     description: 'iPhone 16 Pro (1/12)', isInstallment: true, installTotal: 12, installIndex: 1, installGroupId: INST_PHONE, merchant: 'Apple' }),
    tx({ date: d(3,19), type: 'expense', amount: 1050,  accountId: ACC_CC,  catName: 'Ulaşım',        description: 'Akaryakıt', merchant: 'BP' }),
    tx({ date: d(3,20), type: 'expense', amount: 720,   accountId: ACC_CC,  catName: 'Market',        description: 'BİM Market', merchant: 'BİM' }),
    tx({ date: d(3,22), type: 'expense', amount: 480,   accountId: ACC_CC,  catName: 'Yemek',  description: 'Burger King', merchant: 'Burger King', familyMemberId: PRS_CHILD }),
    tx({ date: d(3,24), type: 'expense', amount: 1800,  accountId: ACC_CC,  catName: 'Giyim',         description: 'H&M', merchant: 'H&M' }),
    tx({ date: d(3,25), type: 'income',  amount: 42000, accountId: ACC_CHK, catName: 'Maaş',          description: 'Mart Maaşı' }),
    tx({ date: d(3,25), type: 'income',  amount: 15000, accountId: ACC_CHK, catName: 'Maaş',          description: 'Eş Maaşı', familyMemberId: PRS_SPOUSE }),
    tx({ date: d(3,25), type: 'income',  amount: 8000,  accountId: ACC_CHK, catName: 'Diğer Gelir',   description: 'Freelance Proje', notes: 'Web projesi', recipientId: PRS_AYSE }),
    tx({ date: d(3,26), type: 'expense', amount: 380,   accountId: ACC_CC,  catName: 'Sağlık',        description: 'Doktor Muayenesi', merchant: 'Özel Muayene', familyMemberId: PRS_CHILD }),
    tx({ date: d(3,28), type: 'transfer', amount: 6000, accountId: ACC_CHK, toAccountId: ACC_SAV,     description: 'Aylık Birikim' }),
    tx({ date: d(3,30), type: 'expense', amount: 650,   accountId: ACC_CC,  catName: 'Market',        description: 'Migros Market', merchant: 'Migros' }),

    // ══════════════════ APRIL ══════════════════
    tx({ date: d(4,1),  type: 'expense', amount: 18500, accountId: ACC_CHK, catName: 'Kira', description: 'Nisan Kirası', tags: ['sabit-gider'] }),
    tx({ date: d(4,3),  type: 'expense', amount: 1050,  accountId: ACC_CC,  catName: 'Market',        description: 'Migros Market', merchant: 'Migros' }),
    tx({ date: d(4,5),  type: 'expense', amount: 4500,  accountId: ACC_CHK, catName: 'Diğer Gider',   description: 'Araba Kredisi Taksiti', tags: ['kredi'], debtId: DEBT_CAR }),
    tx({ date: d(4,5),  type: 'expense', amount: 1320,  accountId: ACC_CC,  catName: 'Ulaşım',        description: 'Akaryakıt', merchant: 'Shell' }),
    tx({ date: d(4,7),  type: 'expense', amount: 620,   accountId: ACC_CC,  catName: 'Yemek',  description: 'Sunset Grill', merchant: 'Sunset Grill', familyMemberId: PRS_SPOUSE }),
    tx({ date: d(4,10), type: 'expense', amount: 540,   accountId: ACC_CHK, catName: 'Faturalar',     description: 'Elektrik Faturası', tags: ['fatura'] }),
    tx({ date: d(4,11), type: 'expense', amount: 180,   accountId: ACC_CHK, catName: 'Faturalar',     description: 'Doğalgaz Faturası', tags: ['fatura'] }),
    tx({ date: d(4,12), type: 'expense', amount: 350,   accountId: ACC_CHK, catName: 'Faturalar',     description: 'İnternet Faturası', tags: ['fatura'] }),
    tx({ date: d(4,14), type: 'expense', amount: 820,   accountId: ACC_CC,  catName: 'Market',        description: 'Carrefour Market', merchant: 'CarrefourSA' }),
    tx({ date: d(4,15), type: 'income',  amount: 3500,  accountId: ACC_CHK, catName: 'Diğer Gelir',   description: 'Freelance Gelir', recipientId: PRS_AYSE }),
    tx({ date: d(4,16), type: 'expense', amount: 320,   accountId: ACC_CC,  catName: 'Eğlence',       description: 'Netflix & Spotify', tags: ['abonelik'] }),
    tx({ date: d(4,18), type: 'expense', amount: 4500,  accountId: ACC_CC,  catName: 'Teknoloji',     description: 'iPhone 16 Pro (2/12)', isInstallment: true, installTotal: 12, installIndex: 2, installGroupId: INST_PHONE, merchant: 'Apple' }),
    tx({ date: d(4,18), type: 'expense', amount: 980,   accountId: ACC_CC,  catName: 'Ulaşım',        description: 'Akaryakıt', merchant: 'BP' }),
    tx({ date: d(4,19), type: 'expense', amount: 1450,  accountId: ACC_CC,  catName: 'Market',        description: 'Migros Market', merchant: 'Migros', familyMemberId: PRS_SPOUSE }),
    tx({ date: d(4,22), type: 'expense', amount: 750,   accountId: ACC_CC,  catName: 'Yemek',  description: 'Mandabatmaz & Karaköy', merchant: 'Mandabatmaz' }),
    tx({ date: d(4,23), type: 'expense', amount: 2800,  accountId: ACC_CC,  catName: 'Giyim',         description: 'Vakko', merchant: 'Vakko', familyMemberId: PRS_SPOUSE }),
    tx({ date: d(4,25), type: 'income',  amount: 42000, accountId: ACC_CHK, catName: 'Maaş',          description: 'Nisan Maaşı' }),
    tx({ date: d(4,25), type: 'income',  amount: 15000, accountId: ACC_CHK, catName: 'Maaş',          description: 'Eş Maaşı', familyMemberId: PRS_SPOUSE }),
    tx({ date: d(4,27), type: 'expense', amount: 1200,  accountId: ACC_CC,  catName: 'Sağlık',        description: 'Özel Hastane Muayene', merchant: 'Acıbadem', familyMemberId: PRS_CHILD }),
    tx({ date: d(4,28), type: 'transfer', amount: 5000, accountId: ACC_CHK, toAccountId: ACC_SAV,     description: 'Aylık Birikim' }),
    tx({ date: d(4,29), type: 'expense', amount: 580,   accountId: ACC_CC,  catName: 'Market',        description: 'A101 Market', merchant: 'A101' }),

    // ══════════════════ MAY ══════════════════
    tx({ date: d(5,1),  type: 'expense', amount: 18500, accountId: ACC_CHK, catName: 'Kira', description: 'Mayıs Kirası', tags: ['sabit-gider'] }),
    tx({ date: d(5,2),  type: 'expense', amount: 880,   accountId: ACC_CC,  catName: 'Market',        description: 'Migros Market', merchant: 'Migros' }),
    tx({ date: d(5,4),  type: 'expense', amount: 1150,  accountId: ACC_CC,  catName: 'Ulaşım',        description: 'Akaryakıt', merchant: 'Shell' }),
    tx({ date: d(5,5),  type: 'expense', amount: 4500,  accountId: ACC_CHK, catName: 'Diğer Gider',   description: 'Araba Kredisi Taksiti', tags: ['kredi'], debtId: DEBT_CAR }),
    tx({ date: d(5,6),  type: 'expense', amount: 480,   accountId: ACC_CC,  catName: 'Yemek',  description: 'Fasulyeci Ali Baba', merchant: 'Fasulyeci Ali Baba' }),
    tx({ date: d(5,10), type: 'expense', amount: 560,   accountId: ACC_CHK, catName: 'Faturalar',     description: 'Elektrik Faturası', tags: ['fatura'] }),
    tx({ date: d(5,11), type: 'expense', amount: 320,   accountId: ACC_CHK, catName: 'Faturalar',     description: 'Su Faturası', tags: ['fatura'] }),
    tx({ date: d(5,12), type: 'expense', amount: 350,   accountId: ACC_CHK, catName: 'Faturalar',     description: 'İnternet Faturası', tags: ['fatura'] }),
    tx({ date: d(5,13), type: 'expense', amount: 1200,  accountId: ACC_CC,  catName: 'Market',        description: 'Carrefour Market', merchant: 'CarrefourSA', familyMemberId: PRS_SPOUSE }),
    tx({ date: d(5,15), type: 'expense', amount: 320,   accountId: ACC_CC,  catName: 'Eğlence',       description: 'Netflix & Spotify', tags: ['abonelik'] }),
    tx({ date: d(5,16), type: 'expense', amount: 4500,  accountId: ACC_CC,  catName: 'Teknoloji',     description: 'MacBook Air M3 (1/6)', isInstallment: true, installTotal: 6, installIndex: 1, installGroupId: INST_LAPTOP, merchant: 'Apple' }),
    tx({ date: d(5,18), type: 'expense', amount: 4500,  accountId: ACC_CC,  catName: 'Teknoloji',     description: 'iPhone 16 Pro (3/12)', isInstallment: true, installTotal: 12, installIndex: 3, installGroupId: INST_PHONE, merchant: 'Apple' }),
    tx({ date: d(5,18), type: 'expense', amount: 1100,  accountId: ACC_CC,  catName: 'Ulaşım',        description: 'Akaryakıt', merchant: 'BP' }),
    tx({ date: d(5,20), type: 'expense', amount: 680,   accountId: ACC_CC,  catName: 'Market',        description: 'BİM Market', merchant: 'BİM' }),
    tx({ date: d(5,21), type: 'expense', amount: 920,   accountId: ACC_CC,  catName: 'Yemek',  description: 'Zübeyir Ocakbaşı', merchant: 'Zübeyir', familyMemberId: PRS_SPOUSE }),
    tx({ date: d(5,23), type: 'expense', amount: 650,   accountId: ACC_CC,  catName: 'Eğlence',       description: 'Konser Bileti', notes: 'Müzik festivali', merchant: 'Biletix', familyMemberId: PRS_SPOUSE }),
    tx({ date: d(5,25), type: 'income',  amount: 42000, accountId: ACC_CHK, catName: 'Maaş',          description: 'Mayıs Maaşı' }),
    tx({ date: d(5,25), type: 'income',  amount: 15000, accountId: ACC_CHK, catName: 'Maaş',          description: 'Eş Maaşı', familyMemberId: PRS_SPOUSE }),
    tx({ date: d(5,26), type: 'expense', amount: 780,   accountId: ACC_CC,  catName: 'Market',        description: 'Migros Market', merchant: 'Migros' }),
    tx({ date: d(5,28), type: 'transfer', amount: 5000, accountId: ACC_CHK, toAccountId: ACC_SAV,     description: 'Aylık Birikim' }),
    tx({ date: d(5,30), type: 'expense', amount: 420,   accountId: ACC_CC,  catName: 'Yemek',  description: 'Nişantaşı Kahvaltı', merchant: 'Gram Kahve', familyMemberId: PRS_SPOUSE }),

    // ══════════════════ JUNE ══════════════════
    tx({ date: d(6,1),  type: 'expense', amount: 18500, accountId: ACC_CHK, catName: 'Kira', description: 'Haziran Kirası', tags: ['sabit-gider'] }),
    tx({ date: d(6,3),  type: 'expense', amount: 1050,  accountId: ACC_CC,  catName: 'Market',        description: 'Migros Market', merchant: 'Migros', familyMemberId: PRS_SPOUSE }),
    tx({ date: d(6,5),  type: 'expense', amount: 4500,  accountId: ACC_CHK, catName: 'Diğer Gider',   description: 'Araba Kredisi Taksiti', tags: ['kredi'], debtId: DEBT_CAR }),
    tx({ date: d(6,5),  type: 'expense', amount: 1380,  accountId: ACC_CC,  catName: 'Ulaşım',        description: 'Akaryakıt', merchant: 'Shell' }),
    tx({ date: d(6,7),  type: 'expense', amount: 540,   accountId: ACC_CC,  catName: 'Yemek',  description: 'Vogue Restaurant', merchant: 'Vogue', familyMemberId: PRS_SPOUSE }),
    tx({ date: d(6,10), type: 'expense', amount: 620,   accountId: ACC_CHK, catName: 'Faturalar',     description: 'Elektrik Faturası', tags: ['fatura'] }),
    tx({ date: d(6,11), type: 'expense', amount: 220,   accountId: ACC_CHK, catName: 'Faturalar',     description: 'Su Faturası', tags: ['fatura'] }),
    tx({ date: d(6,12), type: 'expense', amount: 350,   accountId: ACC_CHK, catName: 'Faturalar',     description: 'İnternet Faturası', tags: ['fatura'] }),
    tx({ date: d(6,14), type: 'expense', amount: 960,   accountId: ACC_CC,  catName: 'Market',        description: 'Carrefour Market', merchant: 'CarrefourSA' }),
    tx({ date: d(6,15), type: 'expense', amount: 320,   accountId: ACC_CC,  catName: 'Eğlence',       description: 'Netflix & Spotify', tags: ['abonelik'] }),
    tx({ date: d(6,16), type: 'expense', amount: 4500,  accountId: ACC_CC,  catName: 'Teknoloji',     description: 'MacBook Air M3 (2/6)', isInstallment: true, installTotal: 6, installIndex: 2, installGroupId: INST_LAPTOP, merchant: 'Apple' }),
    tx({ date: d(6,17), type: 'expense', amount: 1250,  accountId: ACC_CC,  catName: 'Ulaşım',        description: 'Akaryakıt', merchant: 'BP' }),
    tx({ date: d(6,18), type: 'expense', amount: 4500,  accountId: ACC_CC,  catName: 'Teknoloji',     description: 'iPhone 16 Pro (4/12)', isInstallment: true, installTotal: 12, installIndex: 4, installGroupId: INST_PHONE, merchant: 'Apple' }),
    tx({ date: d(6,18), type: 'expense', amount: 820,   accountId: ACC_CC,  catName: 'Market',        description: 'Migros Market', merchant: 'Migros' }),
    tx({ date: d(6,20), type: 'expense', amount: 680,   accountId: ACC_CC,  catName: 'Yemek',  description: 'Brasserie Lola', merchant: 'Brasserie Lola' }),
    tx({ date: d(6,21), type: 'expense', amount: 450,   accountId: ACC_CSH, catName: 'Yemek',  description: 'Simit Sarayı', merchant: 'Simit Sarayı' }),
    tx({ date: d(6,22), type: 'expense', amount: 280,   accountId: ACC_CC,  catName: 'Eğlence',       description: 'Kitap & Dergi', merchant: 'D&R', familyMemberId: PRS_CHILD }),
    tx({ date: d(6,23), type: 'income',  amount: 42000, accountId: ACC_CHK, catName: 'Maaş',          description: 'Haziran Maaşı' }),
    tx({ date: d(6,23), type: 'income',  amount: 15000, accountId: ACC_CHK, catName: 'Maaş',          description: 'Eş Maaşı', familyMemberId: PRS_SPOUSE }),
    tx({ date: d(6,23), type: 'income',  amount: 12000, accountId: ACC_CHK, catName: 'Kira Geliri',   description: 'Kiracı Ödemesi', notes: 'Şişli dairesi kira geliri', recipientId: PRS_AYSE }),
  ]

  txs.sort((a, b) => b.date.localeCompare(a.date))

  // ── Budgets (Haziran 2026) ─────────────────────────────────────────────────
  const budgets: Budget[] = [
    { id: crypto.randomUUID(), categoryId: c['Market']       ?? '', amount: 5000,  period: 'monthly', year: 2026, month: 6, rollover: false, alertThreshold: 80 },
    { id: crypto.randomUUID(), categoryId: c['Kira'] ?? '', amount: 19000, period: 'monthly', year: 2026, month: 6, rollover: false, alertThreshold: 90 },
    { id: crypto.randomUUID(), categoryId: c['Ulaşım']       ?? '', amount: 3000,  period: 'monthly', year: 2026, month: 6, rollover: false, alertThreshold: 80 },
    { id: crypto.randomUUID(), categoryId: c['Faturalar']    ?? '', amount: 2000,  period: 'monthly', year: 2026, month: 6, rollover: false, alertThreshold: 85 },
    { id: crypto.randomUUID(), categoryId: c['Yemek'] ?? '', amount: 2500,  period: 'monthly', year: 2026, month: 6, rollover: false, alertThreshold: 80 },
    { id: crypto.randomUUID(), categoryId: c['Eğlence']      ?? '', amount: 1200,  period: 'monthly', year: 2026, month: 6, rollover: false, alertThreshold: 75 },
    { id: crypto.randomUUID(), categoryId: c['Teknoloji']    ?? '', amount: 5000,  period: 'monthly', year: 2026, month: 6, rollover: false, alertThreshold: 80 },
    { id: crypto.randomUUID(), categoryId: c['Sağlık']       ?? '', amount: 2000,  period: 'monthly', year: 2026, month: 6, rollover: false, alertThreshold: 80 },
  ].filter(b => b.categoryId) as Budget[]

  // ── Debts ──────────────────────────────────────────────────────────────────
  const debts: Debt[] = [
    {
      id: DEBT_CAR,
      name: 'Araba Kredisi',
      type: 'bank_loan',
      direction: 'owe',
      totalAmount: 180000,
      paidAmount: 27000,
      interestRate: 4.5,
      startDate: '2025-12-01',
      dueDate: '2026-07-05',
      monthlyPayment: 4500,
      totalInstallments: 48,
      paidInstallments: 6,
      counterparty: 'Garanti BBVA',
      accountId: ACC_CHK,
      notes: 'Sıfır araç kredisi — 4 yıl vadeli',
      isSettled: false,
      createdAt: now,
    },
    {
      id: DEBT_MEHMET,
      name: 'Mehmet\'e Borç',
      type: 'personal',
      direction: 'owe',
      totalAmount: 10000,
      paidAmount: 5000,
      startDate: '2026-01-15',
      dueDate: '2026-08-15',
      counterparty: 'Mehmet Demir',
      notes: 'Taşınma masrafları için alınan borç',
      isSettled: false,
      createdAt: now,
    },
    {
      id: DEBT_AYSE,
      name: 'Ayşe\'den Alacak',
      type: 'personal',
      direction: 'owed',
      totalAmount: 7500,
      paidAmount: 2500,
      startDate: '2026-03-01',
      dueDate: '2026-09-01',
      counterparty: 'Ayşe Kaya',
      notes: 'Ortak proje masrafları',
      isSettled: false,
      createdAt: now,
    },
  ]

  // ── Recurring Transactions ─────────────────────────────────────────────────
  const recurring: RecurringTransaction[] = [
    {
      id: crypto.randomUUID(),
      name: 'Maaş',
      type: 'income',
      amount: 42000,
      currency: 'TRY',
      accountId: ACC_CHK,
      categoryId: c['Maaş'] ?? undefined,
      description: 'Aylık Maaş',
      frequency: 'monthly',
      dayOfMonth: 25,
      startDate: '2026-01-25',
      nextDueDate: '2026-07-25',
      lastGeneratedDate: '2026-06-23',
      isActive: true,
      createdAt: now,
    },
    {
      id: crypto.randomUUID(),
      name: 'Kira',
      type: 'expense',
      amount: 18500,
      currency: 'TRY',
      accountId: ACC_CHK,
      categoryId: c['Kira'] ?? undefined,
      description: 'Aylık Kira Ödemesi',
      notes: 'Her ayın 1\'inde',
      frequency: 'monthly',
      dayOfMonth: 1,
      startDate: '2026-01-01',
      nextDueDate: '2026-07-01',
      lastGeneratedDate: '2026-06-01',
      isActive: true,
      createdAt: now,
    },
    {
      id: crypto.randomUUID(),
      name: 'Netflix & Spotify',
      type: 'expense',
      amount: 320,
      currency: 'TRY',
      accountId: ACC_CC,
      categoryId: c['Eğlence'] ?? undefined,
      description: 'Netflix & Spotify Aboneliği',
      frequency: 'monthly',
      dayOfMonth: 15,
      startDate: '2026-01-15',
      nextDueDate: '2026-07-15',
      lastGeneratedDate: '2026-06-15',
      isActive: true,
      createdAt: now,
    },
    {
      id: crypto.randomUUID(),
      name: 'Araba Kredisi',
      type: 'expense',
      amount: 4500,
      currency: 'TRY',
      accountId: ACC_CHK,
      categoryId: c['Diğer Gider'] ?? undefined,
      description: 'Araba Kredisi Taksiti',
      frequency: 'monthly',
      dayOfMonth: 5,
      startDate: '2026-01-05',
      nextDueDate: '2026-07-05',
      lastGeneratedDate: '2026-06-05',
      isActive: true,
      createdAt: now,
    },
    {
      id: crypto.randomUUID(),
      name: 'Eş Maaşı',
      type: 'income',
      amount: 15000,
      currency: 'TRY',
      accountId: ACC_CHK,
      categoryId: c['Maaş'] ?? undefined,
      description: 'Eş Aylık Maaş',
      frequency: 'monthly',
      dayOfMonth: 25,
      startDate: '2026-01-25',
      nextDueDate: '2026-07-25',
      lastGeneratedDate: '2026-06-23',
      isActive: true,
      createdAt: now,
      familyMemberId: PRS_SPOUSE,
    },
    {
      id: crypto.randomUUID(),
      name: 'İnternet Faturası',
      type: 'expense',
      amount: 350,
      currency: 'TRY',
      accountId: ACC_CHK,
      categoryId: c['Faturalar'] ?? undefined,
      description: 'Aylık İnternet Faturası',
      frequency: 'monthly',
      dayOfMonth: 12,
      startDate: '2026-01-12',
      nextDueDate: '2026-07-12',
      lastGeneratedDate: '2026-06-12',
      isActive: true,
      createdAt: now,
    },
  ]

  // ── Investment Transactions ─────────────────────────────────────────────────
  const investTxs: InvestmentTransaction[] = [
    { id: crypto.randomUUID(), type: 'buy',  asset: 'GOLD_GRAM',    quantity: 10,  pricePerUnit: 3200, sourceAccountId: ACC_SAV, date: '2026-01-15', note: 'Altın alımı — birikim amaçlı', createdAt: now },
    { id: crypto.randomUUID(), type: 'buy',  asset: 'USD',          quantity: 500, pricePerUnit: 34.2, sourceAccountId: ACC_CHK, date: '2026-02-10', note: 'Döviz alımı', createdAt: now },
    { id: crypto.randomUUID(), type: 'buy',  asset: 'GOLD_GRAM',    quantity: 5,   pricePerUnit: 3450, sourceAccountId: ACC_SAV, date: '2026-03-20', note: 'Altın alımı', createdAt: now },
    { id: crypto.randomUUID(), type: 'buy',  asset: 'EUR',          quantity: 200, pricePerUnit: 37.5, sourceAccountId: ACC_CHK, date: '2026-04-05', note: 'Yaz tatili için Euro', createdAt: now },
    { id: crypto.randomUUID(), type: 'buy',  asset: 'GOLD_QUARTER', quantity: 2,   pricePerUnit: 5600, sourceAccountId: ACC_SAV, date: '2026-05-01', note: 'Çeyrek altın', createdAt: now },
    { id: crypto.randomUUID(), type: 'buy',  asset: 'USD',          quantity: 300, pricePerUnit: 35.8, sourceAccountId: ACC_CHK, date: '2026-06-01', note: 'Dolar alımı', createdAt: now },
    { id: crypto.randomUUID(), type: 'sell', asset: 'USD',          quantity: 100, pricePerUnit: 36.5, targetAccountId: ACC_CHK, date: '2026-06-20', note: 'Kısmi satış — nakit ihtiyacı', createdAt: now },
  ]

  // ── Durable local write + outbox (C1) ─────────────────────────────────────
  // Each entity lands in Dexie AND the outbox atomically; the background sync
  // engine pushes it to Supabase (retry/backoff). No direct fire-and-forget.
  await localBulkUpsert('accounts', accounts)
  await localBulkUpsert('people', people)
  await localBulkUpsert('transactions', txs)
  await localBulkUpsert('budgets', budgets)
  await localBulkUpsert('debts', debts)
  await localBulkUpsert('recurring_transactions', recurring)
  await localBulkUpsert('investment_transactions', investTxs)
}

// ── Clear ─────────────────────────────────────────────────────────────────────

export async function clearAllData(): Promise<void> {
  const userId = await getUserId()

  // Veri bütünlüğü kuralı: geri dönüşü olmayan bir silmeden önce güvenlik
  // yedeği ŞART. Yedek alınamazsa silme İPTAL edilir — tersini yapmak
  // (yedeksiz silmek) tek tıkla tüm canlı verinin kaybı demektir.
  // createCloudBackup boş veri setinde null döner; silinecek bir şey de
  // olmadığından bu durumda devam etmek güvenlidir.
  if (userId) {
    await createCloudBackup('pre-restore')

    // Tombstone, hard delete DEĞİL: reconcilingPull silmeyi artık yalnızca
    // buluttan gelen `deleted_at` satırından öğrenir (yokluğa göre silme
    // kaldırıldı). Sert silinen satırlar başka bir cihazın yerel kopyasında
    // "buluta hiç ulaşmamış" gibi görünüp yeniden push edilirdi.
    //
    // "updatedAt" da damgalanır: öteki cihaz yerelde daha yeni sandığı kaydı
    // diriltmesin. Aileyle paylaşılan alanların (sahibi benim, başka üye de
    // var) kayıtlarına DOKUNULMAZ — onlar aile üyelerinin de girdileridir.
    // Paylaşım bilgisi okunamazsa silme iptal edilir (yanlışlıkla aileninkini
    // silmektense hiç silmemek).
    const shared = await sharedOwnedWorkspaceIds()
    if (shared === null) throw new Error('Paylaşılan alan bilgisi alınamadı; silme iptal edildi. Bağlantını kontrol edip tekrar dene.')
    const ts = new Date().toISOString()
    const notShared = `("${shared.join('","')}")`
    const wipe = (table: string) => {
      const q = supabase.from(table).update({ deleted_at: ts, updatedAt: ts }).eq('user_id', userId).is('deleted_at', null)
      return shared.length ? q.or(`workspaceId.is.null,workspaceId.not.in.${notShared}`) : q
    }
    const results = await Promise.all([
      ...['transactions', 'accounts', 'budgets', 'debts', 'investment_transactions', 'people',
        'recurring_transactions', 'payment_plans', 'payment_occurrences', 'savings_goals', 'trips',
        'transaction_history', 'activity_log'].map(wipe),
      // Ekstre taslakları kişiseldir (alan paylaşımına girmez)
      supabase.from('statement_drafts').update({ deleted_at: ts, updatedAt: ts }).eq('user_id', userId).is('deleted_at', null),
      // Veri sağlığı kararları da kişiseldir
      supabase.from('health_ignored').delete().eq('user_id', userId),
    ])
    // Bulut tombstone'u başarısızsa kullanıcıya "silindi" denmemeli; yerel
    // veri de bu yüzden ANCAK bulut silmesi başarıyla bittikten sonra
    // temizlenir (aksi halde yerel boş, bulut dolu kalır ve sonraki çekiş
    // hepsini geri getirirdi).
    const failed = results.find(r => r.error)
    if (failed?.error) {
      throw new Error(`Buluttaki veriler silinemedi: ${failed.error.message}`)
    }
    // Hesap belge arşivi (ekstrelerin asılları) da silinir — paylaşılan alan
    // yoksa: belgeler hesaba bağlıdır ve paylaşılan alandaki hesaplar kalıyor.
    if (shared.length === 0) {
      const docs = await supabase.from('account_documents').update({ deleted_at: ts, updatedAt: ts })
        .eq('user_id', userId).is('deleted_at', null)
      if (docs.error) console.error('[clearAllData:documents]', docs.error.message)
      else await removeAllDocuments().catch(err => console.error('[clearAllData:documents]', err))
    }
  }

  await db.transactions.clear()
  await db.accounts.clear()
  await db.budgets.clear()
  await db.debts.clear()
  await db.investmentTransactions.clear()
  await db.people.clear()
  await db.recurringTransactions.clear()
  // Ödeme takibi kayıtları hesaplara/borçlara bağlı — onlar silinince yetim kalmasın.
  await db.paymentPlans.clear()
  await db.paymentOccurrences.clear()
  // İşlem kuralları (transaction_rules) bilerek SİLİNMEZ — kategoriler gibi ayardır;
  // silinmiş hesaba koşullu kural artık tutmaz, silinmiş alıcı eylemi atlanır (ruleOutcome).
  // Birikim hedefleri hesaplara bağlanabilir — hesaplar silinince yetim kalmasın.
  await db.savingsGoals.clear()
  await db.trips.clear()
  await db.transactionHistory.clear()
  await db.activityLog.clear()
  clearHealthDecisions()
  await db._outbox.clear() // discard pending mutations — this is an explicit wipe
}
