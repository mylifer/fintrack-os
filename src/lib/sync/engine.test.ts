import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'

/* ────────────────────────────────────────────────────────────────────────
   sync/engine — dayanıklı outbox, flush ve uzlaştıran çekiş

   Denetim öncesi 527 satırlık bu modülün HİÇ testi yoktu; offline-first
   mimarinin tüm veri kaybı riski burada toplanıyor. Dexie ve Supabase
   bellek-içi sahtelerle değiştirilir; testler motorun KARARLARINI doğrular:
   ne kuyruğa girer, ne zaman silinir, çekiş neyi ezer, neyi korur.

   Not: test ortamı 'node' → `typeof window === 'undefined'`, dolayısıyla
   kickSync() erken döner ve arka plan flush'ı testlere karışmaz. Flush her
   testte açıkça çağrılır.
──────────────────────────────────────────────────────────────────────── */

type Row = Record<string, unknown> & { id: string }

class FakeTable {
  rows = new Map<string, Row>()

  async put(r: Row) { this.rows.set(r.id, { ...r }) }
  async bulkPut(rs: Row[]) { for (const r of rs) await this.put(r) }
  async get(id: string) { const r = this.rows.get(id); return r ? { ...r } : undefined }
  async toArray() { return [...this.rows.values()].map(r => ({ ...r })) }
  async count() { return this.rows.size }
  async clear() { this.rows.clear() }
  async delete(id: string) { this.rows.delete(id) }
  async bulkDelete(ids: string[]) { for (const id of ids) this.rows.delete(id) }

  async update(id: string, patch: Record<string, unknown>) {
    const r = this.rows.get(id)
    if (!r) return 0
    // Dexie semantiği: undefined değer anahtarı SİLER (engine bunu nullifyPatch
    // ile önlemeye çalışır — testin bu davranışı taklit etmesi şart).
    for (const [k, v] of Object.entries(patch)) {
      if (v === undefined) delete r[k]
      else r[k] = v
    }
    return 1
  }

  where(field: string) {
    const rows = this.rows
    return {
      equals: (val: unknown) => ({
        toArray: async () => [...rows.values()].filter(r => r[field] === val).map(r => ({ ...r })),
      }),
      anyOf: (ids: string[]) => ({
        toArray: async () => [...rows.values()].filter(r => ids.includes(r[field] as string)).map(r => ({ ...r })),
        modify: async (patch: Record<string, unknown>) => {
          for (const r of rows.values()) {
            if (!ids.includes(r[field] as string)) continue
            for (const [k, v] of Object.entries(patch)) {
              if (v === undefined) delete r[k]
              else r[k] = v
            }
          }
        },
      }),
    }
  }

  orderBy(field: string) {
    const rows = this.rows
    return {
      toArray: async () => [...rows.values()]
        .sort((a, b) => String(a[field]).localeCompare(String(b[field])))
        .map(r => ({ ...r })),
    }
  }
}

const tables = {
  accounts: new FakeTable(), transactions: new FakeTable(), categories: new FakeTable(),
  budgets: new FakeTable(), debts: new FakeTable(), investmentTransactions: new FakeTable(),
  people: new FakeTable(), recurringTransactions: new FakeTable(), workspaces: new FakeTable(),
  paymentPlans: new FakeTable(), paymentOccurrences: new FakeTable(), savingsGoals: new FakeTable(), trips: new FakeTable(),
  transactionRules: new FakeTable(),
  transactionHistory: new FakeTable(),
  activityLog: new FakeTable(),
  _outbox: new FakeTable(),
}

vi.mock('@/lib/db', () => ({
  db: {
    ...tables,
    // Sahte transaction: son argüman geri çağrıdır, atomiklik simüle edilmez
    // (testler tek iş parçacığında koştuğu için gerek yok).
    transaction: async (_mode: string, ...args: unknown[]) => {
      const fn = args[args.length - 1] as () => Promise<unknown>
      return fn()
    },
  },
}))

// ── Sahte Supabase ────────────────────────────────────────────────────────
// `data`: sunucunun sakladığı satır (`.upsert().select()`); verilmezse motor
// eski davranışla girdiyi ACK sayar.
let upsertImpl: (table: string, payload: Record<string, unknown>) => Promise<{ error: { message: string } | null; data?: Row[] | null }>
let selectImpl: (table: string) => Promise<{ data: Row[] | null; error: { message: string } | null }>
const upsertCalls: { table: string; payload: Record<string, unknown> }[] = []
const selectCalls: { table: string; afterId: string | null; filter?: string; since?: string | null }[] = []
// synced_at sütunu yokmuş gibi davran (0037 uygulanmamış bulut)
let noSyncedAtColumn = false

vi.mock('@/lib/supabase', () => ({
  supabase: {
    from: (table: string) => ({
      upsert: (payload: Record<string, unknown>) => {
        upsertCalls.push({ table, payload })
        const res = upsertImpl(table, payload)
        return Object.assign(res, { select: () => res })
      },
      // Anahtar tabanlı sayfalama zinciri: eq → (gt) → order → limit. Sahte,
      // selectImpl'in tüm kümesini id'ye göre sıralar, gt ve limit'i uygular —
      // gerçek PostgREST gibi.
      select: () => {
        let afterId: string | null = null
        let since: string | null = null
        let filter: string | undefined
        const q = {
          eq: (col: string, v: string) => { filter = `${col}.eq.${v}`; return q },
          or: (f: string) => { filter = f; return q },
          gt: (col: string, v: string) => { if (col === 'synced_at') since = v; else afterId = v; return q },
          order: () => q,
          limit: async (n: number) => {
            selectCalls.push({ table, afterId, filter, since })
            if (since !== null && noSyncedAtColumn) {
              return { data: null, error: { code: '42703', message: 'column transactions.synced_at does not exist' } }
            }
            const res = await selectImpl(table)
            if (res.error || !res.data) return res
            const rows = [...res.data]
              .sort((a, b) => a.id.localeCompare(b.id))
              .filter(r => afterId === null || r.id > afterId)
              .filter(r => since === null || Date.parse(String(r.synced_at)) > Date.parse(since))
              .slice(0, n)
            return { data: rows, error: null }
          },
        }
        return q
      },
    }),
  },
}))

let currentUid: string | null = 'user-1'
vi.mock('@/lib/auth', () => ({ getUserId: async () => currentUid }))

const notifications: string[] = []
vi.mock('@/store/sync-status.store', () => ({
  useSyncStatusStore: {
    getState: () => ({
      report: () => {},
      notify: (msg: string) => { notifications.push(msg) },
    }),
  },
}))

const {
  localUpsert, localPatch, localPatchMany, localBulkUpsert, localBatch,
  softDelete, flushOutbox, reconcilingPull, pendingCount, retryDeadLetters,
  MAX_SYNC_ATTEMPTS, lastPullWasAuthoritative, purgeWorkspacesLocal, stampAfter, dropReadOnlyPending,
  withLocalOnlyPulls, isLocalOnlyPull, resetPullCursors, keptCloudVersion, onCloudVersionAdopted,
} = await import('./engine')
const { setMemberWorkspaceIds, setReadOnlyWorkspaceIds, setActiveWorkspaceId } = await import('@/lib/workspace-context')

const outbox = tables._outbox
const txTable = tables.transactions
const historyTable = tables.transactionHistory

/* İşlem değişiklik geçmişi (audit log) aynı dayanıklı outbox'tan gider: bir
   `transactions` yazması artık kuyruğa İKİ girdi bırakır (satırın kendisi +
   geçmiş satırı). Aşağıdaki testlerin konusu işlem satırının kuyruk davranışı
   olduğundan, sayımlar o tabloya göre yapılır. Geçmişin kendi testleri
   dosyanın sonundaki "işlem geçmişi" bloğunda. */
const entriesOf = async (table: string) => (await outbox.toArray()).filter(e => e.table === table)
const pendingOf = async (table: string) => (await entriesOf(table)).length
const pushesOf  = (table: string) => upsertCalls.filter(c => c.table === table)

const tx = (id: string, over: Record<string, unknown> = {}) => ({
  id, type: 'expense', amount: 250, currency: 'TRY', date: '2026-03-01',
  accountId: 'a1', description: 'Alışveriş', isInstallment: false,
  createdAt: '2026-03-01', updatedAt: '2026-03-01', ...over,
})

beforeEach(() => {
  for (const t of Object.values(tables)) t.rows.clear()
  upsertCalls.length = 0
  selectCalls.length = 0
  noSyncedAtColumn = false
  notifications.length = 0
  currentUid = 'user-1'
  upsertImpl = async () => ({ error: null })
  selectImpl = async () => ({ data: [], error: null })
  setMemberWorkspaceIds([])
  setReadOnlyWorkspaceIds([])
  setActiveWorkspaceId(null)
})

/* ── Yerel mutasyon primitive'leri ──────────────────────────────────────── */

describe('localUpsert / localPatch — varlık + outbox aynı anda', () => {
  it('varlığı yazar ve tek bir outbox girdisi bırakır', async () => {
    await localUpsert('transactions', tx('t1'))
    expect((await txTable.get('t1'))!.amount).toBe(250)

    const entries = await entriesOf('transactions')
    expect(entries).toHaveLength(1)
    expect(entries[0].id).toBe('transactions:t1')
    expect(entries[0].entityId).toBe('t1')
    expect(entries[0].ownerId).toBe('user-1')
  })

  it('aynı kayda ikinci yazma girdiyi ÜZERİNE yazar (kuyruk şişmez)', async () => {
    await localUpsert('transactions', tx('t1'))
    const firstEnqueuedAt = (await outbox.get('transactions:t1'))!.enqueuedAt

    await localPatch('transactions', 't1', { amount: 999 })

    expect(await pendingOf('transactions')).toBe(1)
    const entry = (await outbox.get('transactions:t1'))!
    expect((entry.snapshot as Record<string, unknown>).amount).toBe(999)
    // İlk görülme sırası korunur (FK-güvenli flush sırası)
    expect(entry.enqueuedAt).toBe(firstEnqueuedAt)
  })

  it('snapshot hesaplanan alanları atar ve user_id taşımaz', async () => {
    await localUpsert('accounts', { id: 'a1', name: 'Vadesiz', initialBalance: 100, balance: 999, user_id: 'sizinti' })
    const snap = (await outbox.get('accounts:a1'))!.snapshot as Record<string, unknown>
    expect(snap.balance).toBeUndefined()   // COMPUTED['accounts']
    expect(snap.user_id).toBeUndefined()   // flush anında oturumdan basılır
    expect(snap.initialBalance).toBe(100)
  })

  it('deleted_at snapshot\'ta HER ZAMAN açıktır (tombstone diriltmesi için)', async () => {
    await localUpsert('transactions', tx('t1'))
    const snap = (await outbox.get('transactions:t1'))!.snapshot as Record<string, unknown>
    expect('deleted_at' in snap).toBe(true)
    expect(snap.deleted_at).toBe(null)
  })

  it('temizlenen alan undefined yerine null olarak yazılır ve push edilir', async () => {
    await localUpsert('transactions', tx('t1', { categoryId: 'c1' }))
    await localPatch('transactions', 't1', { categoryId: undefined })

    // Dexie undefined anahtarı silerdi; nullifyPatch bunu null'a çevirmeli
    expect((await txTable.get('t1'))!.categoryId).toBe(null)
    const snap = (await outbox.get('transactions:t1'))!.snapshot as Record<string, unknown>
    expect(snap.categoryId).toBe(null)
  })

  it('softDelete tombstone damgalar ve kuyruğa bir GÜNCELLEME olarak girer', async () => {
    await localUpsert('transactions', tx('t1'))
    await softDelete('transactions', 't1')

    const row = (await txTable.get('t1'))!
    expect(row.deleted_at).toBeTruthy()   // satır SİLİNMEZ, işaretlenir
    const snap = (await outbox.get('transactions:t1'))!.snapshot as Record<string, unknown>
    expect(snap.deleted_at).toBeTruthy()
  })

  it('localBulkUpsert her varlık için girdi bırakır', async () => {
    await localBulkUpsert('transactions', [tx('t1'), tx('t2'), tx('t3')])
    expect(await pendingOf('transactions')).toBe(3)
  })

  it('localPatchMany toplu tombstone\'u tek geçişte kuyruğa alır', async () => {
    await localBulkUpsert('transactions', [tx('t1'), tx('t2')])
    await localPatchMany('transactions', ['t1', 't2'], { deleted_at: '2026-03-05T00:00:00Z' })
    const entries = await entriesOf('transactions')
    expect(entries.every(e => (e.snapshot as Record<string, unknown>).deleted_at === '2026-03-05T00:00:00Z')).toBe(true)
  })

  it('localBatch tablolar arası işlemi tek blokta kuyruğa alır', async () => {
    await localUpsert('transactions', tx('t1'))
    await localUpsert('accounts', { id: 'a1', name: 'Vadesiz', initialBalance: 0 })

    await localBatch([
      { kind: 'patchMany', table: 'transactions', ids: ['t1'], patch: { deleted_at: 'ts' } },
      { kind: 'patch', table: 'accounts', id: 'a1', patch: { deleted_at: 'ts' } },
    ])

    expect(((await outbox.get('transactions:t1'))!.snapshot as Record<string, unknown>).deleted_at).toBe('ts')
    expect(((await outbox.get('accounts:a1'))!.snapshot as Record<string, unknown>).deleted_at).toBe('ts')
  })

  it('var olmayan kaydı patch\'lemek kuyruğa girdi eklemez', async () => {
    await localPatch('transactions', 'yok', { amount: 1 })
    expect(await pendingCount()).toBe(0)
  })
})

/* ── Salt okuma kilidi (0028) ───────────────────────────────────────────── */

describe('salt okuma alanı — yazma yerel katmanda reddedilir', () => {
  const RO = 'ws-ro'

  it('salt okuma alanına yeni kayıt: hata, bildirim; ne tablo ne outbox değişir', async () => {
    setReadOnlyWorkspaceIds([RO])
    setActiveWorkspaceId(RO)
    await expect(localUpsert('transactions', tx('t1'))).rejects.toMatchObject({ name: 'ReadOnlyWorkspaceError' })
    expect(await txTable.get('t1')).toBeUndefined()
    expect(await pendingCount()).toBe(0)
    expect(notifications.some(n => /salt okuma/.test(n))).toBe(true)
  })

  it('salt okuma alanındaki satırı düzenleme/silme reddedilir (localPatch, softDelete, localPatchMany)', async () => {
    await txTable.put(tx('t1', { workspaceId: RO }))
    await txTable.put(tx('t2', { workspaceId: RO }))
    setReadOnlyWorkspaceIds([RO])
    await expect(localPatch('transactions', 't1', { amount: 1 })).rejects.toThrow(/salt okuma/)
    await expect(softDelete('transactions', 't1')).rejects.toThrow(/salt okuma/)
    await expect(localPatchMany('transactions', ['t1', 't2'], { deleted_at: 'x' })).rejects.toThrow(/salt okuma/)
    expect((await txTable.get('t1'))!.amount).toBe(250)
    expect((await txTable.get('t1'))!.deleted_at).toBeUndefined()
    expect(await pendingCount()).toBe(0)
  })

  it('kendi alanından salt okuma alanına taşıma da yazmadır', async () => {
    await txTable.put(tx('t1', { workspaceId: 'ws-me' }))
    setReadOnlyWorkspaceIds([RO])
    await expect(localPatch('transactions', 't1', { workspaceId: RO })).rejects.toThrow(/salt okuma/)
    await expect(localUpsert('transactions', tx('t1', { workspaceId: RO }))).rejects.toThrow(/salt okuma/)
    expect((await txTable.get('t1'))!.workspaceId).toBe('ws-me')
  })

  it('localBatch: tek işlem salt okuma alanına dokunsa TAMAMI reddedilir (önce doğrulanır)', async () => {
    await txTable.put(tx('t-ro', { workspaceId: RO }))
    setReadOnlyWorkspaceIds([RO])
    await expect(localBatch([
      { kind: 'upsert', table: 'transactions', entity: tx('t-me', { workspaceId: 'ws-me' }) },
      { kind: 'patch', table: 'transactions', id: 't-ro', patch: { amount: 1 } },
    ])).rejects.toThrow(/salt okuma/)
    expect(await txTable.get('t-me')).toBeUndefined()
    expect(await pendingCount()).toBe(0)
  })

  it('kendi alanlarına ve eski (workspaceId\'siz) satırlara yazma serbest', async () => {
    setReadOnlyWorkspaceIds([RO])
    setActiveWorkspaceId('ws-me')
    await localUpsert('transactions', tx('t1'))
    await localBulkUpsert('transactions', [tx('t2', { workspaceId: null })])
    await localBatch([{ kind: 'patch', table: 'transactions', id: 't1', patch: { amount: 5 } }])
    expect(await pendingOf('transactions')).toBe(2)
  })

  it('açılış/yükleme sırasında da KULLANICI yazması sessizce atlanmaz — bildirilir', async () => {
    await txTable.put(tx('t-ro', { workspaceId: RO }))
    setReadOnlyWorkspaceIds([RO])
    // Eskiden yükleme penceresinde global bir "arka plan" bayrağı reddi
    // sessizce yutuyordu; artık engine'de böyle bir kip yok
    await expect(localPatch('transactions', 't-ro', { amount: 1 })).rejects.toThrow(/salt okuma/)
    expect(notifications).toHaveLength(1)
  })

  it('workspaces tablosu kilitten muaf (alan satırı kuralı sunucuda, 0021)', async () => {
    setReadOnlyWorkspaceIds([RO])
    await localUpsert('workspaces', { id: RO, name: 'Aile', isDefault: false, createdAt: '2026-01-01' })
    expect(await pendingCount()).toBe(1)
  })

  it('dropReadOnlyPending salt okumaya düşen alanın bekleyen yazmalarını ve yerel satırlarını düşürür', async () => {
    await localUpsert('transactions', tx('t-ro', { workspaceId: RO }))
    await localUpsert('transactions', tx('t-me', { workspaceId: 'ws-me' }))
    // 3 girdi düşer: satırın kendisi + o satırın geçmiş satırı + işlem kaydı
    // satırı (hepsi salt okuma alanına ait, hiçbiri buluta itilemez).
    expect(await dropReadOnlyPending([RO])).toBe(3)
    expect(await txTable.get('t-ro')).toBeUndefined()
    expect((await entriesOf('transactions')).map(e => e.id)).toEqual(['transactions:t-me'])
  })

  it('çekiş, salt okuma alanının bulutta olmayan yerel satırını buluta GERİ İTMEZ', async () => {
    await txTable.put(tx('t-ro', { workspaceId: RO }))
    setReadOnlyWorkspaceIds([RO])
    setMemberWorkspaceIds([RO])
    await reconcilingPull('transactions')
    expect(await pendingCount()).toBe(0)
  })
})

/* ── Flush ──────────────────────────────────────────────────────────────── */

describe('"Tüm alanlar" birleşik görünümü — hiçbir veri yazılmaz', () => {
  it('yeni kayıt, düzenleme ve silme reddedilir; bildirim çıkar, outbox boş kalır', async () => {
    const { ALL_WORKSPACES } = await import('@/lib/workspace-context')
    await txTable.put(tx('t1', { workspaceId: 'ws-a' }))
    setActiveWorkspaceId(ALL_WORKSPACES)
    await expect(localUpsert('transactions', tx('t2'))).rejects.toMatchObject({ name: 'ReadOnlyWorkspaceError' })
    await expect(localPatch('transactions', 't1', { amount: 1 })).rejects.toThrow(/Tüm alanlar/)
    await expect(softDelete('transactions', 't1')).rejects.toThrow(/Tüm alanlar/)
    expect(await txTable.get('t2')).toBeUndefined()
    expect((await txTable.get('t1'))!.amount).toBe(250)
    expect(await pendingCount()).toBe(0)
    expect(notifications.some(n => /Tüm alanlar görünümü salt okunur/.test(n))).toBe(true)
  })
})

describe('flushOutbox — ACK, hata ve kimlik koruması', () => {
  it('başarılı push girdiyi siler ve user_id\'yi oturumdan basar', async () => {
    await localUpsert('transactions', tx('t1'))
    await flushOutbox()

    expect(await pendingCount()).toBe(0)
    expect(upsertCalls[0].payload.user_id).toBe('user-1')
  })

  it('kalıcı hata girdiyi KORUR ve deneme sayacını artırır', async () => {
    upsertImpl = async () => ({ error: { code: '23514', message: 'check violation' } as { message: string } })
    await localUpsert('transactions', tx('t1'))
    await flushOutbox()

    const entry = (await outbox.get('transactions:t1'))!
    expect(entry.attempts).toBe(1)
    expect(entry.lastError).toBe('check violation')
  })

  it('ağ hatası girdiyi korur ama deneme bütçesinden düşmez (çevrimdışı dead-letter yok)', async () => {
    upsertImpl = async () => ({ error: { message: 'TypeError: Failed to fetch' } })
    await localUpsert('transactions', tx('t1'))
    for (let i = 0; i < 15; i++) await flushOutbox()

    const entry = (await outbox.get('transactions:t1'))!
    expect(entry.attempts).toBe(0)
    expect(entry.lastError).toBe('TypeError: Failed to fetch')
  })

  it('oturum yokken hiçbir şey push etmez, kuyruğu dayanıklı bırakır', async () => {
    await localUpsert('transactions', tx('t1'))
    currentUid = null
    await flushOutbox()

    expect(upsertCalls).toHaveLength(0)
    expect(await pendingOf('transactions')).toBe(1)
  })

  it('BAŞKA kullanıcının girdisini asla oynatmaz — düşürür (kiracılar arası sızıntı)', async () => {
    await localUpsert('transactions', tx('t1'))   // ownerId: user-1
    currentUid = 'user-2'
    await flushOutbox()

    expect(upsertCalls).toHaveLength(0)
    expect(await pendingCount()).toBe(0)          // girdi düşürüldü, push EDİLMEDİ
  })

  it('MAX_SYNC_ATTEMPTS sonrası otomatik denemeyi bırakır (dead-letter)', async () => {
    await localUpsert('transactions', tx('t1'))
    await outbox.update('transactions:t1', { attempts: MAX_SYNC_ATTEMPTS })

    await flushOutbox()
    expect(pushesOf('transactions')).toHaveLength(0)
    expect(await pendingOf('transactions')).toBe(1)   // dayanıklı kalır (inceleme için)
  })

  it('retryDeadLetters sayaçları sıfırlar ve yeniden dener', async () => {
    await localUpsert('transactions', tx('t1'))
    await outbox.update('transactions:t1', { attempts: MAX_SYNC_ATTEMPTS })

    await retryDeadLetters()
    expect(pushesOf('transactions')).toHaveLength(1)
    expect(await pendingCount()).toBe(0)
  })

  it('boş string kimlik referanslarını PUSH SINIRINDA temizler (kuyruk takılmasın)', async () => {
    // Kuyrukta ZATEN bozuk olan satır da kendiliğinden düzelmeli
    await localUpsert('transactions', tx('t1', { accountId: '', categoryId: '', toAccountId: '' }))
    await flushOutbox()

    const payload = upsertCalls[0].payload
    expect(payload.accountId).toBe(null)
    expect(payload.categoryId).toBe(null)
    expect(payload.toAccountId).toBe(null)
    expect(payload.id).toBe('t1')   // birincil anahtar ASLA null'a çevrilmez
  })

  it('bir girdinin hatası diğerlerinin push edilmesini engellemez', async () => {
    upsertImpl = async (_t, payload) =>
      payload.id === 't1' ? ({ error: { message: 'poison' } }) : ({ error: null })

    await localUpsert('transactions', tx('t1'))
    await localUpsert('transactions', tx('t2'))
    await flushOutbox()

    expect(await outbox.get('transactions:t1')).toBeDefined()   // takılı kalan
    expect(await outbox.get('transactions:t2')).toBeUndefined() // ACK'lenen
  })
})

/* ── Uzlaştıran çekiş ───────────────────────────────────────────────────── */

describe('reconcilingPull — yerel veriyi yok etmeden birleştirme', () => {
  it('bulut satırlarını yerele yazar ve canlı olanları döndürür', async () => {
    selectImpl = async () => ({ data: [tx('c1') as Row, tx('c2') as Row], error: null })
    const rows = await reconcilingPull<{ id: string }>('transactions')
    expect(rows.map(r => r.id).sort()).toEqual(['c1', 'c2'])
    expect(await txTable.get('c1')).toBeDefined()
  })

  it('tombstone\'lu bulut satırını yazar ama SONUÇTAN eler', async () => {
    selectImpl = async () => ({ data: [tx('c1', { deleted_at: '2026-03-02T00:00:00Z' }) as Row], error: null })
    const rows = await reconcilingPull<{ id: string }>('transactions')

    expect(rows).toHaveLength(0)                          // UI'da görünmez
    expect((await txTable.get('c1'))!.deleted_at).toBeTruthy()  // ama yerelde DURUR
  })

  it('bekleyen yerel yazmayı bulut sürümüyle EZMEZ', async () => {
    await localUpsert('transactions', tx('t1', { amount: 999 }))   // henüz push edilmedi
    selectImpl = async () => ({ data: [tx('t1', { amount: 250 }) as Row], error: null })

    await reconcilingPull('transactions')
    expect((await txTable.get('t1'))!.amount).toBe(999)   // yerel kazanır
  })

  it('bulutta olmayan yerel satırı SİLMEZ — yeniden kuyruğa alır ve kullanıcıyı uyarır', async () => {
    await txTable.put(tx('orphan') as Row)   // outbox girdisi olmadan (push kaybolmuş)
    selectImpl = async () => ({ data: [], error: null })

    const rows = await reconcilingPull<{ id: string }>('transactions')
    expect(rows.map(r => r.id)).toEqual(['orphan'])       // yok edilmedi
    expect(await outbox.get('transactions:orphan')).toBeDefined()
    expect(notifications[0]).toContain('bulutta yoktu')
  })

  it('EKSİK çekişte yerel duruma HİÇ dokunmaz (çevrimdışı güvenliği)', async () => {
    await txTable.put(tx('local') as Row)
    selectImpl = async () => ({ data: null, error: { message: 'offline' } })

    const rows = await reconcilingPull<{ id: string }>('transactions')
    expect(rows.map(r => r.id)).toEqual(['local'])
    expect(await pendingCount()).toBe(0)   // yeniden kuyruğa alma YOK
  })

  it('oturum yokken çekişi tamamen atlar (boş RLS sonucu silme sanılmasın)', async () => {
    await txTable.put(tx('local') as Row)
    currentUid = null

    const rows = await reconcilingPull<{ id: string }>('transactions')
    expect(rows.map(r => r.id)).toEqual(['local'])
    expect(await pendingCount()).toBe(0)
  })

  it('silmeden DAHA YENİ bekleyen düzenleme korunur (ör. bu cihazda "Geri al")', async () => {
    // Denetim #21 politikası: zaman damgası kazanır. Bulut tombstone'u
    // 2026-03-02 tarihli; yerel düzenleme şimdi damgalandı → daha yeni →
    // yerel yazma bekler ve push kaydı bilinçli olarak diriltir.
    await localUpsert('transactions', tx('t1', { amount: 2500 }))   // B'nin bekleyen düzenlemesi
    selectImpl = async () => ({ data: [tx('t1', { deleted_at: '2026-03-02T00:00:00Z' }) as Row], error: null })

    const rows = await reconcilingPull<{ id: string }>('transactions')

    expect(rows.map(r => r.id)).toEqual(['t1'])                    // silme UYGULANMADI
    expect((await txTable.get('t1'))!.deleted_at).toBeUndefined()
    const snap = (await outbox.get('transactions:t1'))!.snapshot as Record<string, unknown>
    expect(snap.deleted_at).toBe(null)                             // push kaydı diriltecek
  })

  it('çekiş sürerken ACK\'lenen düzenleme bayat bulut kopyasıyla EZİLMEZ', async () => {
    // Yarış: çekiş T'nin v1'ini okur → kullanıcı tutarı 999 yapar → flush
    // ACK'leyip outbox girdisini siler → birleştirme bayat v1'i yazardı ve
    // sonraki localPatch 250'yi buluta geri gönderirdi.
    await txTable.put(tx('t1', { amount: 250 }) as Row)
    let release!: () => void
    const gate = new Promise<void>(r => { release = r })
    selectImpl = async () => { await gate; return { data: [tx('t1', { amount: 250 }) as Row], error: null } }

    const pulling = reconcilingPull<{ id: string; amount: number }>('transactions')
    await Promise.resolve()
    await localPatch('transactions', 't1', { amount: 999 })
    await flushOutbox()
    expect(await pendingOf('transactions')).toBe(0)       // ACK'lendi, girdi yok
    release()
    const rows = await pulling

    expect((await txTable.get('t1'))!.amount).toBe(999)
    expect(rows.find(r => r.id === 't1')!.amount).toBe(999)

    await localPatch('transactions', 't1', { description: 'Market' })
    await flushOutbox()
    const txPushes = pushesOf('transactions')
    expect(txPushes[txPushes.length - 1].payload.amount).toBe(999)
  })

  it('updatedAt damgası bulut satırından YENİ yerel satır ezilmez', async () => {
    await txTable.put(tx('t1', { amount: 999, updatedAt: '2026-03-05T00:00:00.000Z' }) as Row)
    selectImpl = async () => ({
      data: [tx('t1', { amount: 250, updatedAt: '2026-03-01T00:00:00+00:00' }) as Row], error: null,
    })
    await reconcilingPull('transactions')
    expect((await txTable.get('t1'))!.amount).toBe(999)
  })

  it('bekleyen girdisi OLAN satır yeniden kuyruğa alınmaz (sayaç korunur)', async () => {
    // Denetim bulgusu #12'nin ikinci mekanizması bu testle ÇÜRÜTÜLDÜ:
    // dead-letter'daki satır hâlâ `pending` kümesindedir, dolayısıyla
    // reconcilingPull onu putOutbox'tan geçirmez ve attempts sıfırlanmaz.
    await localUpsert('transactions', tx('t1'))
    await outbox.update('transactions:t1', { attempts: MAX_SYNC_ATTEMPTS })
    selectImpl = async () => ({ data: [], error: null })

    await reconcilingPull('transactions')

    expect((await outbox.get('transactions:t1'))!.attempts).toBe(MAX_SYNC_ATTEMPTS)
    expect(notifications).toHaveLength(0)   // yanlış "bulutta yoktu" uyarısı da yok
  })
})

/* ── Çekişin yetkisi: boş sonuç "kayıt yok" mu? ──────────────────────────
   Eksik çekiş yerel satırları döndürür; çıkış sonrası yerel boştur. Varsayılan
   çalışma alanı/kategori üreten akışlar boş sonucu ancak yetkili çekişte
   "hiç kayıt yok" sayabilir (ikinci "Genel" alanı vakası). */
describe('yerel-önce açılış ve değişmeyen satırlar (4. grup)', () => {
  it('yerel kipte buluta gidilmez, yerel canlı satırlar döner ve çekiş yetkili sayılmaz', async () => {
    await txTable.put(tx('yerel') as Row)
    await txTable.put(tx('silik', { deleted_at: '2026-03-02T00:00:00Z' }) as Row)
    await reconcilingPull('transactions')                       // önce yetkili bir çekiş
    selectCalls.length = 0
    selectImpl = async () => ({ data: [tx('bulut') as Row], error: null })

    const rows = await withLocalOnlyPulls(async () => {
      expect(isLocalOnlyPull()).toBe(true)
      return reconcilingPull<{ id: string }>('transactions')
    })

    expect(rows.map(r => r.id)).toEqual(['yerel'])
    expect(selectCalls).toHaveLength(0)
    expect(lastPullWasAuthoritative('transactions')).toBe(false)
    expect(isLocalOnlyPull()).toBe(false)
    expect(await txTable.get('bulut')).toBeUndefined()
  })

  it('yerel kip hata fırlatsa da kapanır', async () => {
    await expect(withLocalOnlyPulls(async () => { throw new Error('x') })).rejects.toThrow('x')
    expect(isLocalOnlyPull()).toBe(false)
  })

  it('bulutla birebir aynı satır yeniden yazılmaz, farklı olan yazılır', async () => {
    await txTable.put(tx('ayni', { tags: ['a'], note: null }) as Row)
    await txTable.put(tx('degisti') as Row)
    const puts: string[] = []
    const origPut = txTable.put.bind(txTable)
    const origBulk = txTable.bulkPut.bind(txTable)
    txTable.put = async (r: Row) => { puts.push(r.id); return origPut(r) }
    txTable.bulkPut = async (rs: Row[]) => { for (const r of rs) await txTable.put(r) }
    try {
      selectImpl = async () => ({
        data: [
          tx('ayni', { tags: ['a'], note: null }) as Row,      // aynı (null ↔ null, dizi içerik eşit)
          tx('degisti', { amount: 300 }) as Row,             // tutar değişmiş
          tx('yeni') as Row,                                  // yerelde yok
        ],
        error: null,
      })
      await reconcilingPull('transactions')
    } finally {
      txTable.put = origPut
      txTable.bulkPut = origBulk
    }
    expect(puts.sort()).toEqual(['degisti', 'yeni'])
    expect((await txTable.get('degisti'))!.amount).toBe(300)
  })

  it('bulutta boşaltılan alan (null) yerelde dolu ise satır yazılır', async () => {
    await txTable.put(tx('n1', { note: 'eski not' }) as Row)
    selectImpl = async () => ({ data: [tx('n1', { note: null }) as Row], error: null })
    await reconcilingPull('transactions')
    expect((await txTable.get('n1'))!.note).toBeNull()
  })
})

describe('artımlı çekiş — synced_at imleci (0037)', () => {
  const store = new Map<string, string>()
  beforeEach(() => {
    store.clear()
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => { store.set(k, v) },
      removeItem: (k: string) => { store.delete(k) },
    })
  })
  afterEach(() => {
    resetPullCursors()
    vi.unstubAllGlobals()
  })
  const T1 = '2026-12-08T10:00:00.000+00:00'
  const T2 = '2026-12-08T12:00:00.000+00:00'

  it('ilk çekiş tam; sonraki yalnız imleçten (örtüşmeyle) yeni satırları ister', async () => {
    selectImpl = async () => ({ data: [tx('c1', { synced_at: T1 }) as Row], error: null })
    await reconcilingPull('transactions')
    expect(selectCalls.at(-1)!.since).toBeNull()

    selectImpl = async () => ({ data: [tx('c1', { synced_at: T1 }) as Row, tx('c2', { synced_at: T2 }) as Row], error: null })
    const rows = await reconcilingPull<{ id: string }>('transactions')
    const since = selectCalls.at(-1)!.since!
    expect(since).not.toBeNull()
    expect(Date.parse(since)).toBe(Date.parse(T1) - 5 * 60 * 1000)
    expect(rows.map(r => r.id).sort()).toEqual(['c1', 'c2'])
    expect(lastPullWasAuthoritative('transactions')).toBe(true)
  })

  it('artımlı çekişte bulutta görünmeyen yerel satır yeniden kuyruğa ALINMAZ', async () => {
    selectImpl = async () => ({ data: [tx('c1', { synced_at: T1 }) as Row], error: null })
    await reconcilingPull('transactions')
    // c1 değişmedi → artımlı küme boş; yerel c1 "bulutta yok" sanılmamalı
    selectImpl = async () => ({ data: [tx('c1', { synced_at: T1 }) as Row], error: null })
    await txTable.put(tx('c1', { synced_at: T1 }) as Row)
    const rowsBefore = await pendingOf('transactions')
    // imleç T1; örtüşme penceresi T1-5dk → c1 yine gelir, ama boş olsa da kuyruk değişmemeli
    selectImpl = async () => ({ data: [], error: null })
    await reconcilingPull('transactions')
    expect(await pendingOf('transactions')).toBe(rowsBefore)
    expect(notifications.some(n => n.includes('bulutta yoktu'))).toBe(false)
  })

  it('yerel tablo boşsa, kapsam değiştiyse ya da imleç sıfırlandıysa tam çekilir', async () => {
    selectImpl = async () => ({ data: [tx('c1', { synced_at: T1 }) as Row], error: null })
    await reconcilingPull('transactions')

    txTable.rows.clear()
    await reconcilingPull('transactions')
    expect(selectCalls.at(-1)!.since).toBeNull()                 // yerel boş

    setMemberWorkspaceIds(['paylasilan'])
    await reconcilingPull('transactions')
    expect(selectCalls.at(-1)!.since).toBeNull()                 // kapsam değişti
    await reconcilingPull('transactions')
    expect(selectCalls.at(-1)!.since).not.toBeNull()             // aynı kapsam → artımlı

    resetPullCursors()
    await reconcilingPull('transactions')
    expect(selectCalls.at(-1)!.since).toBeNull()
  })

  it('günde bir tam çekiş yapılır', async () => {
    selectImpl = async () => ({ data: [tx('c1', { synced_at: T1 }) as Row], error: null })
    await reconcilingPull('transactions')
    const all = JSON.parse(store.get('fintrack.pullCursor.v1')!)
    all.transactions.fullAt -= 25 * 60 * 60 * 1000
    store.set('fintrack.pullCursor.v1', JSON.stringify(all))
    await reconcilingPull('transactions')
    expect(selectCalls.at(-1)!.since).toBeNull()
  })

  it('synced_at sütunu yoksa tam çekişe düşer', async () => {
    selectImpl = async () => ({ data: [tx('c1', { synced_at: T1 }) as Row], error: null })
    await reconcilingPull('transactions')
    noSyncedAtColumn = true
    selectImpl = async () => ({ data: [tx('c1', { synced_at: T1 }) as Row, tx('c9') as Row], error: null })
    const rows = await reconcilingPull<{ id: string }>('transactions')
    expect(rows.map(r => r.id).sort()).toEqual(['c1', 'c9'])
    expect(selectCalls.at(-1)!.since).toBeNull()
  })

  it('push yükü synced_at taşımaz', async () => {
    await localUpsert('transactions', tx('p1', { synced_at: T1 }))
    await flushOutbox()
    const push = pushesOf('transactions').at(-1)!
    expect('synced_at' in push.payload).toBe(false)
  })
})

describe('lastPullWasAuthoritative', () => {
  it('eksiksiz çekişten sonra yetkilidir', async () => {
    await reconcilingPull('workspaces')
    expect(lastPullWasAuthoritative('workspaces')).toBe(true)
  })

  it('çekiş hatasında yetkisizdir — önceki başarılı çekişin bayrağını taşımaz', async () => {
    await reconcilingPull('workspaces')
    selectImpl = async () => ({ data: null, error: { message: 'network' } })

    const rows = await reconcilingPull('workspaces')

    expect(rows).toEqual([])
    expect(lastPullWasAuthoritative('workspaces')).toBe(false)
  })

  it('oturum yokken yalnız yerel mod yetkili sayılır', async () => {
    currentUid = null
    await reconcilingPull('categories')
    expect(lastPullWasAuthoritative('categories')).toBe(true)
  })
})

/* ── Push sırasında düzenleme: kayıp yazma ────────────────────────────────
   Denetim bulgusu #2. Outbox girdi kimliği sabittir (`table:id`), dolayısıyla
   push devam ederken yapılan bir düzenleme AYNI girdinin üzerine yazar. ACK
   döndüğünde flush `delete(e.id)` çağırıyor ve sürüm kıyası yapmadığı için
   TAZE girdiyi siliyor: düzenleme kuyruktan yok oluyor, buluta hiç gitmiyor.

   Aşağıdaki test DOĞRU davranışı iddia ediyor ve şu an başarısız (`it.fails`).
   Düzeltme: ACK'te `updatedAt` kıyaslı koşullu silme.
──────────────────────────────────────────────────────────────────────── */
describe('push sırasında düzenleme — düzeltilen hata #2', () => {
  /** Bir push'u askıya alıp o sırada kaydı düzenler; ilk isteği serbest bırakır. */
  async function editDuringPush(onFirstPush: () => { error: { message: string } | null }) {
    let release!: () => void
    const gate = new Promise<void>(r => { release = r })
    let first = true

    upsertImpl = async () => {
      if (!first) return { error: null }
      first = false
      await gate
      return onFirstPush()
    }

    await localUpsert('transactions', tx('t1', { amount: 250 }))
    const flushing = flushOutbox()
    await Promise.resolve()                                    // flush upsert await'ine ulaşsın
    await localPatch('transactions', 't1', { amount: 2500 })   // kullanıcı düzeltiyor
    release()
    await flushing
  }

  it('düzenleme KAYBOLMAZ — taze tutar buluta ulaşır', async () => {
    await editDuringPush(() => ({ error: null }))

    // Düzeltme öncesi: ACK, taze girdiyi silerdi ve 2500 buluta hiç gitmezdi.
    const txPushes = pushesOf('transactions')
    expect(txPushes).toHaveLength(2)
    expect(txPushes[0].payload.amount).toBe(250)
    expect(txPushes[1].payload.amount).toBe(2500)
    expect(await pendingCount()).toBe(0)                 // ikinci push da ACK'lendi
    expect((await txTable.get('t1'))!.amount).toBe(2500)
  })

  it('yeniden push başarısız olursa düzenleme kuyrukta KALIR (kayıp yok)', async () => {
    // Taze girdi gönderilemese bile silinmemeli — dayanıklılık şartı.
    let first = true
    let release!: () => void
    const gate = new Promise<void>(r => { release = r })
    upsertImpl = async () => {
      if (!first) return { error: { message: 'offline' } }
      first = false
      await gate
      return { error: null }
    }

    await localUpsert('transactions', tx('t1', { amount: 250 }))
    const flushing = flushOutbox()
    await Promise.resolve()
    await localPatch('transactions', 't1', { amount: 2500 })
    release()
    await flushing

    const entry = await outbox.get('transactions:t1')
    expect(entry).toBeDefined()
    expect((entry!.snapshot as Record<string, unknown>).amount).toBe(2500)
  })

  it('kuyrukta bekleyen düzenleme varken çekiş yerel değeri EZMEZ', async () => {
    // `pending` koruması: gönderilememiş yerel yazma bulut sürümünden üstündür.
    upsertImpl = async () => ({ error: { message: 'offline' } })
    await localUpsert('transactions', tx('t1', { amount: 2500 }))
    await flushOutbox()
    expect(await pendingOf('transactions')).toBe(1)

    selectImpl = async () => ({ data: [tx('t1', { amount: 250 }) as Row], error: null })
    await reconcilingPull('transactions')

    expect((await txTable.get('t1'))!.amount).toBe(2500)
  })

  it('taze girdinin deneme sayacı eski isteğin hatasıyla kirlenmez', async () => {
    let release!: () => void
    const gate = new Promise<void>(r => { release = r })
    upsertImpl = async () => { await gate; return { error: { message: 'network down' } } }

    await localUpsert('transactions', tx('t1', { amount: 250 }))
    const flushing = flushOutbox()
    await Promise.resolve()
    await localPatch('transactions', 't1', { amount: 2500 })   // taze yük → yeni bütçe
    release()
    await flushing

    const entry = (await outbox.get('transactions:t1'))!
    expect(entry.attempts).toBe(0)
    expect((entry.snapshot as Record<string, unknown>).amount).toBe(2500)
  })
})

describe('senkron bütünlüğü — updatedAt, silme/düzenleme çakışması, sayfalama', () => {
  it('her yerel yazma updatedAt damgalar (upsert, patch, batch)', async () => {
    vi.useFakeTimers()
    try {
      vi.setSystemTime(new Date('2026-09-26T10:00:00.000Z'))
      await localUpsert('accounts', { id: 'a1', name: 'Kasa' })
      expect(((await outbox.get('accounts:a1'))!.snapshot as Record<string, unknown>).updatedAt).toBe('2026-09-26T10:00:00.000Z')

      vi.setSystemTime(new Date('2026-09-26T11:00:00.000Z'))
      await localPatch('accounts', 'a1', { name: 'Kasa 2' })
      expect((await tables.accounts.get('a1'))!.updatedAt).toBe('2026-09-26T11:00:00.000Z')
      expect(((await outbox.get('accounts:a1'))!.snapshot as Record<string, unknown>).updatedAt).toBe('2026-09-26T11:00:00.000Z')

      vi.setSystemTime(new Date('2026-09-26T12:00:00.000Z'))
      await localBatch([{ kind: 'patch', table: 'accounts', id: 'a1', patch: { name: 'Kasa 3' } }])
      expect(((await outbox.get('accounts:a1'))!.snapshot as Record<string, unknown>).updatedAt).toBe('2026-09-26T12:00:00.000Z')
    } finally {
      vi.useRealTimers()
    }
  })

  it('başka cihazdaki DAHA YENİ silme, bekleyen eski düzenlemeyi yener (#21)', async () => {
    vi.useFakeTimers()
    try {
      vi.setSystemTime(new Date('2026-03-01T09:00:00.000Z'))
      await localUpsert('transactions', tx('t1', { amount: 2500 }))   // çevrimdışı eski düzenleme
    } finally {
      vi.useRealTimers()
    }
    // Postgres biçiminde (mikrosaniye, +00:00) daha yeni tombstone
    selectImpl = async () => ({ data: [tx('t1', { deleted_at: '2026-03-02T00:00:00.123456+00:00' }) as Row], error: null })

    const rows = await reconcilingPull<{ id: string }>('transactions')

    expect(rows).toEqual([])                                         // silme uygulandı
    expect((await txTable.get('t1'))!.deleted_at).toBe('2026-03-02T00:00:00.123456+00:00')
    expect(await outbox.get('transactions:t1')).toBeUndefined()      // eski düzenleme düştü, diriltmez
    expect(notifications.some(n => n.includes('başka bir cihazda silinmişti'))).toBe(true)
  })

  it('bekleyen yazma zaten silme ise tombstone ile çakışma yoktur (dokunulmaz)', async () => {
    await localUpsert('transactions', tx('t1'))
    await softDelete('transactions', 't1')
    selectImpl = async () => ({ data: [tx('t1', { deleted_at: '2099-01-01T00:00:00+00:00' }) as Row], error: null })
    await reconcilingPull('transactions')
    expect(await outbox.get('transactions:t1')).toBeDefined()
  })

  it('"updatedAt" sütunu yoksa (0016 öncesi) alan atılıp yeniden gönderilir, tablo hatırlanır', async () => {
    const calls: Record<string, unknown>[] = []
    upsertImpl = async (t, payload) => {
      if (t === 'people') calls.push({ ...payload })   // işlem kaydı satırı ayrı tablo
      return 'updatedAt' in payload
        ? { error: { code: 'PGRST204', message: "Could not find the 'updatedAt' column of 'people' in the schema cache" } as { message: string } }
        : { error: null }
    }
    await localUpsert('people', { id: 'p1', name: 'Ali' })
    await flushOutbox()
    expect(calls.map(c => 'updatedAt' in c)).toEqual([true, false])
    expect(await pendingCount()).toBe(0)

    // Aynı oturumda ikinci yazma doğrudan alansız gider
    calls.length = 0
    await localPatch('people', 'p1', { name: 'Veli' })
    await flushOutbox()
    expect(calls.map(c => 'updatedAt' in c)).toEqual([false])
  })

  it('tablo bulutta yoksa (migration bekliyor) yazma kuyrukta SAYAÇSIZ bekler, diğer tablolar akar', async () => {
    upsertImpl = async (table) => table === 'transaction_rules'
      ? { error: { code: 'PGRST205', message: "Could not find the table 'public.transaction_rules' in the schema cache" } as { message: string } }
      : { error: null }
    await localUpsert('transaction_rules', { id: 'r1', pattern: 'migros' })
    await localUpsert('people', { id: 'p1', name: 'Ali' })
    await flushOutbox()
    const entry = (await outbox.get('transaction_rules:r1'))!
    expect(entry.attempts).toBe(0)                       // dead-letter'a doğru ilerlemez
    expect(await outbox.get('people:p1')).toBeUndefined() // öteki tablo ACK'lendi
    // Aynı oturumda tekrar denenmez (gereksiz istek yok), yerel satır durur
    upsertCalls.length = 0
    await flushOutbox()
    expect(upsertCalls.filter(c => c.table === 'transaction_rules')).toHaveLength(0)
    expect(await tables.transactionRules.get('r1')).toBeDefined()
  })

  it('anahtar tabanlı sayfalama: 2.500 satırın hepsi, her biri bir kez okunur (#23)', async () => {
    const cloud = Array.from({ length: 2500 }, (_, i) => tx(`id-${String(i).padStart(5, '0')}`) as Row)
    selectImpl = async () => ({ data: cloud, error: null })
    selectCalls.length = 0

    const rows = await reconcilingPull<{ id: string }>('transactions')

    expect(rows).toHaveLength(2500)
    expect(new Set(rows.map(r => r.id)).size).toBe(2500)
    expect(selectCalls.map(c => c.afterId)).toEqual([null, 'id-00999', 'id-01999'])
  })
})

describe('saat kayması — damga satırın son damgasından eski olmaz', () => {
  it('stampAfter: geride kalan saat +1 ms, normalde şimdi', () => {
    expect(stampAfter('2026-10-02T12:00:00.000Z', '2026-10-02T11:59:00.000Z')).toBe('2026-10-02T12:00:00.001Z')
    expect(stampAfter('2026-10-02T11:00:00.000Z', '2026-10-02T11:59:00.000Z')).toBe('2026-10-02T11:59:00.000Z')
    expect(stampAfter(undefined, '2026-10-02T11:59:00.000Z')).toBe('2026-10-02T11:59:00.000Z')
    expect(stampAfter('2026-10-02T11:59:00.000Z', '2026-10-02T11:59:00.000Z')).toBe('2026-10-02T11:59:00.001Z')
    // Postgres biçimi (mikrosaniye, +00:00): metin kıyası sunucudakiyle aynı
    expect(stampAfter('2026-10-02T12:00:00.123456+00:00', '2026-10-02T11:00:00.000Z')).toBe('2026-10-02T12:00:00.124Z')
    expect(stampAfter('bozuk', '2026-10-02T11:00:00.000Z')).toBe('2026-10-02T11:00:00.000Z')
  })

  it('saati ileri bir cihazın yazdığı satırda yerel düzenleme yok sayılmaz (upsert, patch, patchMany, batch)', async () => {
    const future = '2026-10-02T12:00:00.000Z'   // başka cihaz (saati ileri)
    await txTable.put(tx('t1', { updatedAt: future }) as Row)
    await txTable.put(tx('t2', { updatedAt: future }) as Row)
    await txTable.put(tx('t3', { updatedAt: '2026-01-01T00:00:00.000Z' }) as Row)
    vi.useFakeTimers()
    try {
      vi.setSystemTime(new Date('2026-10-02T11:00:00.000Z'))   // bu cihaz geride
      await localPatch('transactions', 't1', { amount: 300 })
      expect((await txTable.get('t1'))!.updatedAt).toBe('2026-10-02T12:00:00.001Z')
      expect(((await outbox.get('transactions:t1'))!.snapshot as Record<string, unknown>).updatedAt).toBe('2026-10-02T12:00:00.001Z')

      await localUpsert('transactions', tx('t2', { amount: 400 }))
      expect((await txTable.get('t2'))!.updatedAt).toBe('2026-10-02T12:00:00.001Z')

      await localPatchMany('transactions', ['t1', 't3'], { notes: 'x' })
      expect((await txTable.get('t1'))!.updatedAt).toBe('2026-10-02T12:00:00.002Z')
      expect((await txTable.get('t3'))!.updatedAt).toBe('2026-10-02T11:00:00.000Z')   // normal satır: şimdi

      await localBatch([{ kind: 'patch', table: 'transactions', id: 't2', patch: { amount: 500 } }])
      expect((await txTable.get('t2'))!.updatedAt).toBe('2026-10-02T12:00:00.002Z')
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('paylaşılan alanlar (0021)', () => {
  it('çekiş: üyelik yoksa yalnız kendi satırlarım; üyelik varsa kendi + paylaşılan alanlar', async () => {
    selectCalls.length = 0
    await reconcilingPull('transactions')
    expect(selectCalls[0].filter).toBe('user_id.eq.user-1')

    setMemberWorkspaceIds(['ws-aile'])
    selectCalls.length = 0
    await reconcilingPull('transactions')
    await reconcilingPull('workspaces')
    expect(selectCalls.map(c => c.filter)).toEqual([
      'user_id.eq.user-1,workspaceId.in.("ws-aile")',
      'user_id.eq.user-1,id.in.("ws-aile")',
    ])
  })

  it('erişimi kalkan alanın yerel satırları ve bekleyen yazmaları silinir, diğerleri kalır', async () => {
    await localUpsert('transactions', tx('t-aile', { workspaceId: 'ws-aile' }))
    await localUpsert('transactions', tx('t-benim', { workspaceId: 'ws-benim' }))
    await tables.workspaces.put({ id: 'ws-aile', name: 'Aile' })
    await tables.workspaces.put({ id: 'ws-benim', name: 'Genel' })
    await tables.accounts.put({ id: 'a-aile', workspaceId: 'ws-aile' })

    const removed = await purgeWorkspacesLocal(['ws-aile'])

    // 5 satır: işlem + hesap + alan + o işlemin geçmiş satırı + işlem kaydı satırı
    expect(removed).toBe(5)
    expect([...txTable.rows.keys()]).toEqual(['t-benim'])
    expect([...tables.workspaces.rows.keys()]).toEqual(['ws-benim'])
    expect(tables.accounts.rows.size).toBe(0)
    const pending = (await entriesOf('transactions')).map(e => (e.snapshot as { id: string }).id)
    expect(pending).toEqual(['t-benim'])
  })
})

describe('reconcilingPull — çekiş sürerken biten push', () => {
  it('çekiş sırasında ACK alan satır "bulutta yoktu" sayılmaz, uyarı çıkmaz', async () => {
    // Ekstre onayından hemen sonra: kayıt kuyrukta, çekiş başlar; bulut sorgusu
    // dönmeden push biter ve girdi kuyruktan çıkar. Dönen küme kaydı içermez.
    await localUpsert('transactions', tx('new1'))
    selectImpl = async () => {
      await flushOutbox()                       // push çekiş sırasında tamamlanır
      return { data: [], error: null }
    }
    const rows = await reconcilingPull<{ id: string }>('transactions')
    expect(rows.map(r => r.id)).toEqual(['new1'])
    expect(await outbox.get('transactions:new1')).toBeUndefined()   // yeniden kuyruğa alınmadı
    expect(notifications).toHaveLength(0)
  })
})

/* ── İşlem değişiklik geçmişi (audit log) ────────────────────────────────
   Geçmiş satırı ana yazmayla AYNI primitive'de, AYNI Dexie işleminde doğar.
   Burada motorun KARARLARI test edilir: hangi tablo geçmiş üretir, geçmiş
   outbox'a girer mi, ana yazma reddedilince geçmiş de düşer mi.
   Diff mantığının kendisi ayrı test edilir (bkz. history.test.ts). */

describe('işlem geçmişi — merkezde yazılır', () => {
  it('localPatch(transactions) bir geçmiş satırı yazar ve outbox\'a koyar', async () => {
    await localUpsert('transactions', tx('t1'))
    const afterCreate = await historyTable.toArray()
    expect(afterCreate).toHaveLength(1)
    expect(afterCreate[0].action).toBe('create')

    await localPatch('transactions', 't1', { amount: 999 })

    const rows = await historyTable.toArray()
    expect(rows).toHaveLength(2)
    const edit = rows.find(r => r.action === 'update')!
    expect(edit.txId).toBe('t1')
    expect(edit.changes).toMatchObject({ amount: [250, 999] })

    // Outbox: her geçmiş satırı kendi girdisiyle buluta gider
    const entries = await outbox.toArray()
    const histEntries = entries.filter(e => e.table === 'transaction_history')
    expect(histEntries).toHaveLength(2)
    expect(entries.some(e => e.id === `transaction_history:${edit.id}`)).toBe(true)
  })

  it('geçmiş satırı gürültü üretmez: değişmeyen bir yama satır bırakmaz', async () => {
    await localUpsert('transactions', tx('t1'))
    await historyTable.clear()
    await localPatch('transactions', 't1', { amount: 250 })   // aynı değer
    expect(await historyTable.count()).toBe(0)
  })

  it('silme ve geri alma ayrı eylem olarak kaydedilir', async () => {
    await localUpsert('transactions', tx('t1'))
    await softDelete('transactions', 't1')
    await localPatch('transactions', 't1', { deleted_at: null })
    const actions = (await historyTable.toArray()).map(r => r.action)
    expect(actions).toContain('delete')
    expect(actions).toContain('restore')
  })

  it('BAŞKA bir tabloya yazma geçmiş üretmez', async () => {
    await localUpsert('accounts', { id: 'a1', name: 'Vadesiz', initialBalance: 0 })
    await localPatch('accounts', 'a1', { name: 'Vadesiz TL' })
    await localUpsert('transaction_rules', { id: 'r1', pattern: 'x', matchKind: 'contains', sortOrder: 1, isActive: true })
    expect(await historyTable.count()).toBe(0)
  })

  it('geçmiş tablosunun KENDİSİ geçmiş üretmez (sonsuz döngü koruması)', async () => {
    await localUpsert('transaction_history', { id: 'h1', txId: 't1', at: 'now', action: 'update' })
    // Yalnız yazılan satırın kendisi var; ona dair ikinci bir geçmiş satırı yok
    expect(await historyTable.count()).toBe(1)
    expect((await historyTable.get('h1'))!.txId).toBe('t1')
  })

  it('toplu yazmalarda satır başına bir geçmiş satırı düşer', async () => {
    await localBulkUpsert('transactions', [tx('t1'), tx('t2'), tx('t3')])
    expect(await historyTable.count()).toBe(3)

    await historyTable.clear()
    await localPatchMany('transactions', ['t1', 't2'], { deleted_at: '2026-10-16T20:56:00.000Z' })
    const rows = await historyTable.toArray()
    expect(rows).toHaveLength(2)
    expect(rows.every(r => r.action === 'delete')).toBe(true)
  })

  it('localBatch kaynak etiketini (source) geçmiş satırına taşır', async () => {
    await localUpsert('transactions', tx('t1'))
    await historyTable.clear()
    await localBatch([
      { kind: 'patch', table: 'transactions', id: 't1', patch: { description: 'Ekstreden' } },
    ], { source: 'import' })
    const rows = await historyTable.toArray()
    expect(rows).toHaveLength(1)
    expect(rows[0].source).toBe('import')
  })

  it('ana yazma reddedilirse (salt okuma alanı) geçmiş de YAZILMAZ', async () => {
    await txTable.put(tx('t1', { workspaceId: 'ws-ro' }))
    setReadOnlyWorkspaceIds(['ws-ro'])
    await expect(localPatch('transactions', 't1', { amount: 1 })).rejects.toThrow(/salt okuma/)
    expect(await historyTable.count()).toBe(0)
    expect(await pendingCount()).toBe(0)
  })
})

describe('işlem kaydı (activity log) — her tabloda merkezde yazılır', () => {
  const activity = tables.activityLog
  const rows = async () => (await activity.toArray()) as Array<Record<string, unknown>>

  it('işlem dışı bir tabloya yazma da kayda girer; değişen alanlar TAM değerle tutulur', async () => {
    await localUpsert('accounts', { id: 'a1', name: 'Garanti', initialBalance: 100, workspaceId: 'ws-1' })
    const longNote = 'x'.repeat(800)                   // işlem geçmişinin 500 sınırını aşar
    await localPatch('accounts', 'a1', { name: 'Garanti Bonus', note: longNote })
    const [create, update] = (await rows()).sort((a, b) => String(a.at).localeCompare(String(b.at)) || (a.action === 'create' ? -1 : 1))
    expect(create).toMatchObject({ entity: 'accounts', entityId: 'a1', action: 'create', label: 'Garanti' })
    expect(update).toMatchObject({ action: 'update', label: 'Garanti Bonus' })
    expect((update.changes as Record<string, unknown[]>).name).toEqual(['Garanti', 'Garanti Bonus'])
    expect((update.changes as Record<string, unknown[]>).note[1]).toBe(longNote)
    expect(update.partial).toBeNull()
    expect(update.rowUpdatedAt).toBe((await tables.accounts.get('a1'))!.updatedAt)
    expect(await pendingOf('activity_log')).toBe(2)
  })

  it('tek çağrıdaki satırlar ortak batchId taşır; ayrı çağrılar ayrı', async () => {
    await localBulkUpsert('people', [{ id: 'p1', name: 'Ali' }, { id: 'p2', name: 'Veli' }])
    await localUpsert('people', { id: 'p3', name: 'Can' })
    const r = await rows()
    const b1 = r.find(x => x.entityId === 'p1')!.batchId
    expect(r.find(x => x.entityId === 'p2')!.batchId).toBe(b1)
    expect(r.find(x => x.entityId === 'p3')!.batchId).not.toBe(b1)
  })

  it('localBatch: tablolar arası toplu işlem tek grup; geri alma kaynağı ve undoOf yazılır', async () => {
    await localBatch([
      { kind: 'upsert', table: 'accounts', entity: { id: 'a9', name: 'Nakit' } as { id: string } },
      { kind: 'upsert', table: 'transactions', entity: tx('t9', { accountId: 'a9' }) },
    ], { source: 'undo', undoOf: 'b-eski' })
    const r = await rows()
    expect(r).toHaveLength(2)
    expect(new Set(r.map(x => x.batchId)).size).toBe(1)
    expect(r.every(x => x.source === 'undo' && x.undoOf === 'b-eski')).toBe(true)
  })

  it('değişmeyen yazma ve çalışma alanı yazması kayda girmez', async () => {
    await localUpsert('people', { id: 'p1', name: 'Ali' })
    await localPatch('people', 'p1', { name: 'Ali' })
    await localUpsert('workspaces', { id: 'ws-x', name: 'Aile', isDefault: false })
    expect((await rows()).map(x => x.action)).toEqual(['create'])
  })
})

/* ── Sessizce reddedilen push (veri denetimi #1) ─────────────────────────
   Sunucu (keep_newer_row, 0016) eski damgalı yazmayı HATA VERMEDEN reddeder.
   İstemci bunu başarı sanıp girdiyi siliyordu; çekiş de bekleyen yazma
   yüzünden satırı atlayıp imleci ileri taşıdığından bulut sürümü bir daha
   gelmiyordu. Sonraki bir düzenleme satırın tamamını yeni damgayla gönderip
   öbür cihazın (iOS) değişikliğini siliyordu. Sahte sunucu keep_newer_row ve
   synced_at tetiklerini taklit eder; push `.select()` ile sakladığı satırı döner. */
describe('sessizce reddedilen push — bulut sürümü yerele gelir (veri denetimi #1)', () => {
  const store = new Map<string, string>()
  const server = new Map<string, Row>()
  let clock = 0
  const tick = () => { clock += 1000; return new Date(clock).toISOString() }
  let online = true
  const adoptedTables: string[] = []

  beforeEach(() => {
    store.clear(); server.clear(); online = true; adoptedTables.length = 0
    clock = Date.parse('2026-12-10T08:00:00.000Z')
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => { store.set(k, v) },
      removeItem: (k: string) => { store.delete(k) },
    })
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-12-10T09:00:00.000Z'))
    onCloudVersionAdopted(t => { adoptedTables.push(t) })
    upsertImpl = async (table, payload) => {
      if (table !== 'transactions') return { error: null }
      if (!online) return { error: { message: 'TypeError: Failed to fetch' } }
      const old = server.get(payload.id as string)
      if (old && typeof payload.updatedAt === 'string' && typeof old.updatedAt === 'string'
        && payload.updatedAt < old.updatedAt) {
        return { error: null, data: [{ ...old }] }      // OLD döner, hata yok, synced_at değişmez
      }
      const row = { ...payload, synced_at: tick() } as unknown as Row
      server.set(row.id, row)
      return { error: null, data: [{ ...row }] }
    }
    selectImpl = async (table) => {
      if (!online) return { data: null, error: { message: 'Failed to fetch' } }
      return { data: table === 'transactions' ? [...server.values()].map(r => ({ ...r })) : [], error: null }
    }
  })
  afterEach(() => {
    onCloudVersionAdopted(null)
    resetPullCursors()
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  /** Rapordaki senaryo: web çevrimdışı düzenler, iOS sonra düzenler, web açılır. */
  async function offlineEditThenNewerCloudEdit() {
    server.set('R', { ...tx('R', { amount: 100, updatedAt: '2026-12-01T00:00:00.000Z' }), synced_at: tick() } as Row)
    await reconcilingPull('transactions')                       // web: tam çekiş
    online = false
    await localPatch('transactions', 'R', { amount: 999 })      // web: çevrimdışı düzenleme (09:00)
    const webStamp = (await txTable.get('R'))!.updatedAt as string
    const iosStamp = new Date(Date.parse(webStamp) + 1).toISOString()
    server.set('R', { ...tx('R', { amount: 500, notes: 'iOS notu', updatedAt: iosStamp }), synced_at: tick() } as Row)
    clock += 30 * 60_000
    server.set('X', { ...tx('X'), synced_at: tick() } as Row)  // imleci R'nin ötesine taşıyan başka değişiklik
    online = true
    await reconcilingPull('transactions')   // R bekleyen yazma yüzünden atlanır, imleç X'e ilerler
    await flushOutbox()                     // sunucu web'in yazmasını eski damga yüzünden reddeder
  }

  it('reddedilen yazmadan sonra bulut sürümü yerele yazılır, kuyruk boşalır, ekran yenilenir', async () => {
    await offlineEditThenNewerCloudEdit()

    const local = (await txTable.get('R'))!
    expect(local.amount).toBe(500)
    expect(local.notes).toBe('iOS notu')
    expect(await pendingOf('transactions')).toBe(0)
    expect(adoptedTables).toEqual(['transactions'])
    expect(notifications.some(n => n.includes('daha yeni düzenlenmişti'))).toBe(true)

    // Sonraki artımlı çekiş de yereli bozmaz
    await reconcilingPull('transactions')
    expect((await txTable.get('R'))!.amount).toBe(500)
  })

  it('sonraki yerel düzenleme iOS değişikliğini EZMEZ', async () => {
    await offlineEditThenNewerCloudEdit()
    vi.setSystemTime(new Date('2026-12-10T09:05:00.000Z'))
    await localPatch('transactions', 'R', { description: 'Web yeni açıklama' })
    await flushOutbox()

    const cloud = server.get('R')!
    expect(cloud.amount).toBe(500)
    expect(cloud.notes).toBe('iOS notu')
    expect(cloud.description).toBe('Web yeni açıklama')
  })

  it('kabul edilen yazmada bulut sürümü alınmaz, uyarı çıkmaz', async () => {
    server.set('R', { ...tx('R', { amount: 100, updatedAt: '2026-12-01T00:00:00.000Z' }), synced_at: tick() } as Row)
    await reconcilingPull('transactions')
    await localPatch('transactions', 'R', { amount: 250 })
    await flushOutbox()
    expect(server.get('R')!.amount).toBe(250)
    expect((await txTable.get('R'))!.amount).toBe(250)
    expect(await pendingOf('transactions')).toBe(0)
    expect(adoptedTables).toEqual([])
    expect(notifications).toEqual([])
  })

  it('push sürerken gelen taze düzenleme bulut sürümüyle ezilmez', async () => {
    server.set('R', { ...tx('R', { amount: 100, updatedAt: '2026-12-01T00:00:00.000Z' }), synced_at: tick() } as Row)
    await reconcilingPull('transactions')
    await localPatch('transactions', 'R', { amount: 999 })
    const webStamp = (await txTable.get('R'))!.updatedAt as string
    server.set('R', { ...tx('R', { amount: 500, updatedAt: new Date(Date.parse(webStamp) + 1).toISOString() }), synced_at: tick() } as Row)

    // İlk push askıda kalırken kullanıcı kaydı yeniden düzenler (daha sonra)
    const serverUpsert = upsertImpl
    let release!: () => void
    const gate = new Promise<void>(r => { release = r })
    let first = true
    upsertImpl = async (table, payload) => {
      if (table === 'transactions' && first) { first = false; await gate }
      return serverUpsert(table, payload)
    }
    const flushing = flushOutbox()
    await Promise.resolve()
    vi.setSystemTime(new Date('2026-12-10T09:10:00.000Z'))
    await localPatch('transactions', 'R', { description: 'Taze' })
    release()
    await flushing
    await flushOutbox()

    // Taze düzenleme kaybolmadı ve buluta ulaştı (yeni damgalı yazma kazanır)
    expect((await txTable.get('R'))!.description).toBe('Taze')
    expect(server.get('R')!.description).toBe('Taze')
    expect(await pendingOf('transactions')).toBe(0)
  })

  it('keptCloudVersion: damga biçimi farkı (Z / +00:00) aynı sürüm sayılır; yalnız damga düzeltmesi bildirilmez', () => {
    const p = { id: 'a', updatedAt: '2026-12-10T09:00:00.000Z' }
    expect(keptCloudVersion(p, [{ id: 'a', updatedAt: '2026-12-10T09:00:00+00:00' }])).toBeNull()
    expect(keptCloudVersion(p, null)).toBeNull()
    expect(keptCloudVersion(p, [])).toBeNull()
    expect(keptCloudVersion({ id: 'a' }, [{ id: 'a', updatedAt: '2026-12-10T09:00:01.000Z' }])).toBeNull()
    expect(keptCloudVersion(p, [{ id: 'a', updatedAt: '2026-12-10T09:00:01.000Z' }])!.newer).toBe(true)
    // 0039: ileri tarihli damga sunucu saatine çekildi — satır yine eşitlenir, uyarı yok
    expect(keptCloudVersion({ id: 'a', updatedAt: '2027-01-01T00:00:00.000Z' }, [{ id: 'a', updatedAt: '2026-12-10T09:00:00.000Z' }])!.newer).toBe(false)
  })
})
