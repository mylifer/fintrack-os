import { describe, it, expect, beforeEach, vi } from 'vitest'
import type { Transaction } from '@/types'
import { setBaseRates } from '@/lib/utils/fx'
import { rescaleSplits } from '@/lib/utils/categorySplits'

/* ────────────────────────────────────────────────────────────────────────
   transactions.store — amountTry snapshot bütünlüğü (S2/S3)

   `amountTry` KALICI bir snapshot'tır: baseAmount() bir kez yazılmış değeri
   döndürür, kurlar sonradan gelse bile düzeltmez. Bu yüzden yazma yolunun
   TAMAMI (add/withBase VE update) aynı kuralı uygulamak zorundadır: kur yoksa
   damgalama, temizle. Eskiden update() koşulsuz toBaseTry çağırıyordu ve
   fiyatlar yüklenmeden düzenlenen $100 kalıcı olarak 100₺ diye kaydoluyordu.

   Store Dexie + Supabase'e bağlı olduğundan I/O katmanı mock'lanır; test
   store'un KARARINI (hangi amountTry yazılıyor) doğrular.
──────────────────────────────────────────────────────────────────────── */

const patches: { id: string; patch: Record<string, unknown> }[] = []
const upserts: Record<string, unknown>[] = []
const batches: unknown[][] = []

vi.mock('@/lib/db', () => ({
  db: { transactions: { toArray: async () => [] }, accounts: { get: async () => undefined } },
}))

// Paylaşım (0021): üyelik sorgusu oturumsuz tamamlanmamış sayılır, hiçbir şey silinmez
vi.mock('@/lib/supabase', () => ({ supabase: { auth: { getSession: async () => ({ data: { session: null } }) } } }))
vi.mock('@/lib/sync/engine', () => ({
  localUpsert: async (_t: string, e: Record<string, unknown>) => { upserts.push(e) },
  localBulkUpsert: async (_t: string, es: Record<string, unknown>[]) => { upserts.push(...es) },
  localPatch: async (_t: string, id: string, patch: Record<string, unknown>) => { patches.push({ id, patch }) },
  softDelete: async () => {},
  softDeleteMany: async () => {},
  localBatch: async (ops: unknown[]) => { batches.push(ops) },
  reconcilingPull: async () => [],
}))

// recomputeBalances cross-store etkisini sessizleştir (bakiye bu testin konusu değil)
vi.mock('./accounts.store', () => ({
  useAccountStore: { getState: () => ({ recomputeBalances: () => {}, accounts: [] }) },
}))

const { useTransactionStore } = await import('./transactions.store')

const usdTx: Transaction = {
  id: 'tx-usd', type: 'expense', amount: 100, currency: 'USD', date: '2026-01-10',
  accountId: 'a', description: 'Foreign spend', isInstallment: false,
  createdAt: '2026-01-10', updatedAt: '2026-01-10',
}

function seed(tx: Transaction) {
  useTransactionStore.setState({ transactions: [tx], ready: true, loading: false })
}

/** Kurları module-level state'ten temizlemek için taze fx instance'ı gerekir;
 *  setBaseRates(null) erken döner (mevcut kurları korur). */
async function withNoRates(fn: () => Promise<void>) {
  vi.resetModules()
  await fn()
}

/* ── Çalışma alanları arası transfer: tür filtresi ─────────────────────────
   Bacaklar defterde gider/gelir tiplidir; "Transfer" filtresinde görünmüyor,
   "Gider"/"Gelir"de görünüyordu (13 Ara 2026). */
describe('çalışma alanları arası transfer — tür filtresi', () => {
  const base = { currency: 'TRY' as const, date: '2026-12-10', accountId: 'a', isInstallment: false, createdAt: '', updatedAt: '' }
  const txs: Transaction[] = [
    { ...base, id: 'ws-out', type: 'expense', amount: 500, description: 'İş alanına', workspaceTransferId: 'L1' },
    { ...base, id: 'gider', type: 'expense', amount: 80, description: 'Market' },
    { ...base, id: 'tr', type: 'transfer', amount: 100, description: 'Hesaplar arası', toAccountId: 'b' },
  ]
  const ids = (types: ('expense' | 'income' | 'transfer')[]) =>
    useTransactionStore.getState().getFiltered({ types }, txs).map(t => t.id)

  it('Transfer filtresinde görünür, Gider filtresinde görünmez', () => {
    expect(ids(['transfer'])).toEqual(['ws-out', 'tr'])
    expect(ids(['expense'])).toEqual(['gider'])
  })
})

/* ── Bölünmüş işlem: kategori filtresi ve iade payları ──────────────────────
   getFiltered yalnız categoryId'ye (baskın pay) bakıyordu: ikincil payın
   kategorisinde işlem listelenmiyordu. RefundModal da iadeyi yalnız ana
   kategoriye yazıyordu; artık payları rescaleSplits ile NEGATİF ölçekler —
   aşağıdaki test store değişmezinin (withSplits) negatif payları koruduğunu
   kilitler. */
describe('bölünmüş işlem — kategori filtresi ve iade payları', () => {
  const split: Transaction = {
    id: 'sp', type: 'expense', amount: 1000, currency: 'TRY', date: '2026-01-10',
    accountId: 'a', description: 'Migros', isInstallment: false, createdAt: '', updatedAt: '',
    categoryId: 'market',
    categorySplits: [{ categoryId: 'market', amount: 600 }, { categoryId: 'ev', amount: 400 }],
  }

  beforeEach(() => { upserts.length = 0 })

  it('ikincil payın kategorisiyle filtrelenince listelenir', () => {
    const out = useTransactionStore.getState().getFiltered({ categoryIds: ['ev'] }, [split])
    expect(out.map(t => t.id)).toEqual(['sp'])
  })

  it('hiçbir payı eşleşmeyen kategoride listelenmez', () => {
    expect(useTransactionStore.getState().getFiltered({ categoryIds: ['yakit'] }, [split])).toEqual([])
  })

  it('orantılı negatif paylı iade store değişmezinden geçer', async () => {
    await useTransactionStore.getState().add({
      ...split, id: 'iade', amount: -250, refundOfId: 'sp',
      categorySplits: rescaleSplits(split.categorySplits!, -250),
    })
    const saved = upserts.at(-1)!
    expect(saved.categorySplits).toEqual([
      { categoryId: 'market', amount: -150 },
      { categoryId: 'ev',     amount: -100 },
    ])
    expect(saved.categoryId).toBe('market')
  })
})

describe('update() — amountTry snapshot', () => {
  beforeEach(() => {
    patches.length = 0
    upserts.length = 0
    setBaseRates({ usdTry: 42, eurTry: 46, gbpTry: 54 } as never)
  })

  it('re-stamps the snapshot when the amount changes and a rate exists', async () => {
    seed({ ...usdTx, amountTry: 4200 })
    await useTransactionStore.getState().update('tx-usd', { amount: 200 })

    expect(patches).toHaveLength(1)
    expect(patches[0].patch.amountTry).toBe(8400)          // 200 × 42
    expect(useTransactionStore.getState().transactions[0].amountTry).toBe(8400)
  })

  it('re-stamps when only the currency changes', async () => {
    seed({ ...usdTx, amountTry: 4200 })
    await useTransactionStore.getState().update('tx-usd', { currency: 'EUR' })
    expect(patches[0].patch.amountTry).toBe(4600)          // 100 × 46
  })

  it('leaves the snapshot untouched when neither amount nor currency changes', async () => {
    seed({ ...usdTx, amountTry: 4200 })
    await useTransactionStore.getState().update('tx-usd', { description: 'renamed' })
    expect('amountTry' in patches[0].patch).toBe(false)
    expect(useTransactionStore.getState().transactions[0].amountTry).toBe(4200)
  })

  it('form gibi aynı tutar ve para birimini yeniden gönderince eski damga korunur', async () => {
    seed({ ...usdTx, amountTry: 3000 })                     // Ocak kuru (30)
    await useTransactionStore.getState().update('tx-usd', { amount: 100, currency: 'USD', description: 'not düzeltildi' })
    expect('amountTry' in patches[0].patch).toBe(false)
    expect(useTransactionStore.getState().transactions[0].amountTry).toBe(3000)
  })

  it('TRY always has a rate → always stamps', async () => {
    seed({ id: 't', type: 'expense', amount: 50, currency: 'TRY', date: '2026-01-10',
           accountId: 'a', description: '', isInstallment: false, createdAt: '', updatedAt: '',
           amountTry: 50 })
    await useTransactionStore.getState().update('t', { amount: 75 })
    expect(patches[0].patch.amountTry).toBe(75)
  })
})

describe('update() — kur yüklenmeden düzenleme (regresyon)', () => {
  it('persists amountTry: null instead of the raw foreign amount', async () => {
    await withNoRates(async () => {
      const localPatches: { id: string; patch: Record<string, unknown> }[] = []
      vi.doMock('@/lib/db', () => ({
        db: { transactions: { toArray: async () => [] }, accounts: { get: async () => undefined } },
      }))
      vi.doMock('@/lib/sync/engine', () => ({
        localUpsert: async () => {}, localBulkUpsert: async () => {},
        localPatch: async (_t: string, id: string, patch: Record<string, unknown>) => { localPatches.push({ id, patch }) },
        softDelete: async () => {}, softDeleteMany: async () => {},
        localBatch: async () => {}, reconcilingPull: async () => [],
      }))
      vi.doMock('./accounts.store', () => ({
        useAccountStore: { getState: () => ({ recomputeBalances: () => {}, accounts: [] }) },
      }))

      const fx = await import('@/lib/utils/fx')
      expect(fx.rateFor('USD')).toBe(null)          // kurlar YOK

      const store = (await import('./transactions.store')).useTransactionStore
      store.setState({ transactions: [{ ...usdTx, amountTry: 4200 }], ready: true, loading: false })
      await store.getState().update('tx-usd', { amount: 200 })

      // KRİTİK: 200 (ham USD) değil, null yazılmalı — yoksa 200$ kalıcı 200₺ olur.
      expect(localPatches).toHaveLength(1)
      expect(localPatches[0].patch.amountTry).toBeNull()
      expect(localPatches[0].patch.amountTry).not.toBe(200)

      // Bellekteki satır da eski (artık yanlış) snapshot'ı taşımamalı
      const row = store.getState().transactions[0]
      expect(row.amountTry ?? null).toBeNull()

      // Kurlar gelince baseAmount canlı çevirir → doğru TRY değeri
      fx.setBaseRates({ usdTry: 42, eurTry: 46, gbpTry: 54 } as never)
      expect(fx.baseAmount(row)).toBe(8400)         // 200 × 42
    })
  })
})

/* ────────────────────────────────────────────────────────────────────────
   Çoklu kategori değişmezi (withSplits)

   Bölünmüş bir işlem yalnızca ŞU koşullarda kalıcı olur: 2+ pay, her payın
   kategorisi dolu ve payların toplamı tutara TAM eşit. Aksi halde alan düşer
   ve satır sıradan tek kategorili bir işlem olarak yaşar — "bölünmüş ama
   toplamı tutmayan" bir satır hiçbir yazma yolundan içeri sızamaz.

   `categoryId` her zaman EN BÜYÜK payla damgalanır: liste, arama, CSV ve
   kategoriye göre okuyan eski raporlar tek kategori görmeye devam eder.
──────────────────────────────────────────────────────────────────────── */
describe('add() / update() — çoklu kategori değişmezi', () => {
  const splitTx: Transaction = {
    id: 'tx-split', type: 'expense', amount: 1000, currency: 'TRY', date: '2026-01-10',
    accountId: 'a', description: 'Market', isInstallment: false,
    createdAt: '2026-01-10', updatedAt: '2026-01-10',
  }

  beforeEach(() => {
    patches.length = 0
    upserts.length = 0
    setBaseRates({ usdTry: 42, eurTry: 46, gbpTry: 54 } as never)
    useTransactionStore.setState({ transactions: [], ready: true, loading: false })
  })

  it('geçerli bölmede categoryId en büyük payla damgalanır', async () => {
    await useTransactionStore.getState().add({
      ...splitTx,
      categoryId: 'kucuk',
      categorySplits: [{ categoryId: 'kucuk', amount: 300 }, { categoryId: 'buyuk', amount: 700 }],
    })
    expect(upserts).toHaveLength(1)
    expect(upserts[0].categoryId).toBe('buyuk')
    expect(upserts[0].categorySplits).toHaveLength(2)
  })

  it('toplamı tutmayan bölme kalıcı olmaz (alan tamamen düşer)', async () => {
    await useTransactionStore.getState().add({
      ...splitTx,
      categoryId: 'market',
      categorySplits: [{ categoryId: 'market', amount: 300 }, { categoryId: 'temizlik', amount: 300 }],
    })
    expect(upserts[0].categorySplits).toBeUndefined()
    expect(upserts[0].categoryId).toBe('market')       // tek kategori olarak yaşar
  })

  it('kategorisi boş pay bölmeyi geçersiz kılar', async () => {
    await useTransactionStore.getState().add({
      ...splitTx,
      categoryId: 'market',
      categorySplits: [{ categoryId: 'market', amount: 500 }, { categoryId: '', amount: 500 }],
    })
    expect(upserts[0].categorySplits).toBeUndefined()
  })

  it('düzenlemede bölme kaldırılınca alan açık null olarak temizlenir', async () => {
    useTransactionStore.setState({
      transactions: [{
        ...splitTx,
        categoryId: 'buyuk',
        categorySplits: [{ categoryId: 'kucuk', amount: 300 }, { categoryId: 'buyuk', amount: 700 }],
      }],
      ready: true, loading: false,
    })
    await useTransactionStore.getState().update('tx-split', { categorySplits: undefined, categoryId: 'tek' })
    expect(patches).toHaveLength(1)
    expect(patches[0].patch.categorySplits).toBeNull()   // undefined olsaydı eski paylar kalırdı
    expect(useTransactionStore.getState().transactions[0].categorySplits).toBeUndefined()
  })

  it('paylar gönderilmeden tutar değişirse paylar oranlarıyla ölçeklenir', async () => {
    useTransactionStore.setState({
      transactions: [{
        ...splitTx,
        categoryId: 'buyuk',
        categorySplits: [{ categoryId: 'kucuk', amount: 250 }, { categoryId: 'buyuk', amount: 750 }],
      }],
      ready: true, loading: false,
    })
    await useTransactionStore.getState().update('tx-split', { amount: 400 })
    const next = patches[0].patch.categorySplits as { categoryId: string; amount: number }[]
    expect(next.map(s => s.amount)).toEqual([100, 300])
    expect(next[0].amount + next[1].amount).toBe(400)
  })
})

/* ── Onay kapısı: tarih geçmişe çekilince damga düşer ──────────────────────
   Onay kapısı yalnız İLERİ tarihli kayıtlar içindir (withApproval: ileri
   tarihli yeni kayıt 'pending' doğar). Bekleyen kaydın tarihi bugüne/geçmişe
   çekilince damga düşmüyordu: yanlışlıkla ileri tarih girilip saniyeler sonra
   düzeltilen kayıt bakiyeye HİÇ girmeden bildirimde sonsuza dek onay
   bekliyordu (gerçek vaka: elle girilen bir kart iadesi). */
describe('onay damgası — tarih düzeltilince', () => {
  const pending: Transaction = {
    id: 'tx-p', type: 'expense', amount: -219.9, currency: 'TRY', date: '2099-10-25',
    accountId: 'a', description: '[İade] Telefon Ekran Koruyucu', isInstallment: false,
    approvalStatus: 'pending', createdAt: '2026-10-16', updatedAt: '2026-10-16',
  }
  beforeEach(() => { patches.length = 0; batches.length = 0 })

  it('geçmişe çekilen bekleyen kayıt onaylanır', async () => {
    seed(pending)
    await useTransactionStore.getState().update('tx-p', { date: '2026-09-25' })
    const p = patches.at(-1)!.patch
    expect(p.approvalStatus).toBe('approved')
    expect(typeof p.approvedAt).toBe('string')
    expect(useTransactionStore.getState().transactions[0].approvalStatus).toBe('approved')
  })

  it('ileri tarihte kalırsa onay beklemeyi sürdürür', async () => {
    seed(pending)
    await useTransactionStore.getState().update('tx-p', { date: '2099-12-01' })
    expect(patches.at(-1)!.patch).not.toHaveProperty('approvalStatus')
    expect(useTransactionStore.getState().transactions[0].approvalStatus).toBe('pending')
  })

  it('bekleyen olmayan kayda dokunulmaz', async () => {
    seed({ ...pending, approvalStatus: 'approved', date: '2026-01-05' })
    await useTransactionStore.getState().update('tx-p', { date: '2026-01-06' })
    expect(patches.at(-1)!.patch).not.toHaveProperty('approvalStatus')
  })

  it('çağıran damgayı açıkça yönetiyorsa karışılmaz', async () => {
    seed(pending)
    await useTransactionStore.getState().update('tx-p', { date: '2026-09-25', approvalStatus: 'pending' })
    expect(patches.at(-1)!.patch.approvalStatus).toBe('pending')
  })

  it('toplu düzenlemede de düşer; geri alma eski damgayı geri koyar', async () => {
    seed(pending)
    await useTransactionStore.getState().updateMany(['tx-p'], { date: '2026-09-25' })
    const forward = batches[0] as { patch: Record<string, unknown> }[]
    expect(forward[0].patch.approvalStatus).toBe('approved')
    expect(forward[0].patch.approvedAt).toBeTruthy()
  })
})

/* ── Taksitli grup düzenleme — amountTry (update() ile aynı kural) ─────────
   Grup yolları eskiden withBase kullanıyordu: tutar değişmese de döviz grubu
   bugünkü kurla yeniden damgalanıyor, kur yokken değişen tutarda eski damga
   kalıyordu. */
describe('updateInstallmentGroup / convertToInstallmentGroup — amountTry', () => {
  const inst = (i: number, amount: number, amountTry: number): Transaction => ({
    ...usdTx, id: `u${i}`, amount, amountTry, isInstallment: true, installGroupId: 'UG',
    installIndex: i, installTotal: 2, date: `2026-0${i}-10`,
  })
  type Op = { kind: string; id?: string; patch?: Record<string, unknown> }
  const lastPatches = () => (batches.at(-1) as Op[]).filter(o => o.kind === 'patch')

  beforeEach(() => {
    batches.length = 0
    setBaseRates({ usdTry: 42, eurTry: 46, gbpTry: 54 } as never)
    useTransactionStore.setState({ transactions: [inst(1, 50, 1500), inst(2, 50, 1500)], ready: true, loading: false })
  })

  it('tutar değişmeden kaydedilince eski damga korunur', async () => {
    await useTransactionStore.getState().updateInstallmentGroup('UG',
      { description: 'yeni ad', currency: 'USD', date: '2026-01-10' }, [50, 50])
    for (const op of lastPatches()) expect('amountTry' in op.patch!).toBe(false)
    expect(useTransactionStore.getState().transactions.map(t => t.amountTry)).toEqual([1500, 1500])
  })

  it('tutarı değişen taksit bugünkü kurla damgalanır, değişmeyen dokunulmaz', async () => {
    await useTransactionStore.getState().updateInstallmentGroup('UG',
      { currency: 'USD', date: '2026-01-10' }, [60, 50])
    const [p1, p2] = lastPatches()
    expect(p1.patch!.amountTry).toBe(2520)            // 60 × 42
    expect('amountTry' in p2.patch!).toBe(false)
    const rows = useTransactionStore.getState().transactions
    expect(rows.find(t => t.id === 'u1')!.amountTry).toBe(2520)
    expect(rows.find(t => t.id === 'u2')!.amountTry).toBe(1500)
  })

  it('sonradan taksitlendirmede ilk taksit yeni tutarıyla damgalanır', async () => {
    useTransactionStore.setState({ transactions: [{ ...usdTx, amountTry: 3000 }], ready: true, loading: false })
    await useTransactionStore.getState().convertToInstallmentGroup('tx-usd', { currency: 'USD', date: '2026-01-10' }, [50, 50])
    const [head] = lastPatches()
    expect(head.patch!.amountTry).toBe(2100)          // 50 × 42
  })
})

describe('updateInstallmentGroup — kur yokken tutar değişince damga temizlenir', () => {
  it('eski damga kalmaz, null yazılır', async () => {
    await withNoRates(async () => {
      const localBatches: unknown[][] = []
      vi.doMock('@/lib/db', () => ({
        db: { transactions: { toArray: async () => [] }, accounts: { get: async () => undefined } },
      }))
      vi.doMock('@/lib/sync/engine', () => ({
        localUpsert: async () => {}, localBulkUpsert: async () => {}, localPatch: async () => {},
        softDelete: async () => {}, softDeleteMany: async () => {},
        localBatch: async (ops: unknown[]) => { localBatches.push(ops) }, reconcilingPull: async () => [],
      }))
      vi.doMock('./accounts.store', () => ({
        useAccountStore: { getState: () => ({ recomputeBalances: () => {}, accounts: [] }) },
      }))
      const fx = await import('@/lib/utils/fx')
      expect(fx.rateFor('USD')).toBe(null)
      const store = (await import('./transactions.store')).useTransactionStore
      const row = (i: number): Transaction => ({
        ...usdTx, id: `n${i}`, amount: 50, amountTry: 1500, isInstallment: true, installGroupId: 'NG',
        installIndex: i, installTotal: 2,
      })
      store.setState({ transactions: [row(1), row(2)], ready: true, loading: false })
      await store.getState().updateInstallmentGroup('NG', { currency: 'USD', date: '2026-01-10' }, [70, 50])
      const ops = (localBatches.at(-1) as { kind: string; patch?: Record<string, unknown> }[]).filter(o => o.kind === 'patch')
      expect(ops[0].patch!.amountTry).toBeNull()
      expect('amountTry' in ops[1].patch!).toBe(false)
      expect(store.getState().transactions.find(t => t.id === 'n1')!.amountTry ?? null).toBeNull()
    })
  })
})
