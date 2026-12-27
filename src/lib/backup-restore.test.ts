import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'

/* ────────────────────────────────────────────────────────────────────────
   backup-restore — geri yükleme sırası ve paylaşılan alanlar
   (veri denetimi #2, #3)

   #2: Eskiden önce cihaz yazılıyor, gönderim kuyruğu siliniyordu; bulut
   çağrısı düşünce cihazın eski kopyası "geri alma" diye yerele VE buluta
   yeniden yazılıyor, kuyruk geri konmuyordu. Bekleyen düzenleme buluta hiç
   gitmiyor, ekran yine de "verileriniz korundu" diyordu.
   #3: Üyesi olunan paylaşılan alanın kayıtları ve bekleyen yazmaları da
   siliniyordu; çekiş imleci sıfırlanmadığı için en fazla 24 saat geri gelmiyordu.
──────────────────────────────────────────────────────────────────────── */

type Row = Record<string, unknown> & { id: string }

class FakeTable {
  rows = new Map<string, Row>()
  async toArray() { return [...this.rows.values()].map(r => ({ ...r })) }
  async clear() { this.rows.clear() }
  async bulkDelete(ids: string[]) { for (const id of ids) this.rows.delete(id) }
  async bulkPut(rs: Row[]) { for (const r of rs) this.rows.set(r.id, { ...r }) }
}

const tables = {
  accounts: new FakeTable(), transactions: new FakeTable(), categories: new FakeTable(),
  budgets: new FakeTable(), debts: new FakeTable(), investmentTransactions: new FakeTable(),
  people: new FakeTable(), recurringTransactions: new FakeTable(), workspaces: new FakeTable(),
  paymentPlans: new FakeTable(), paymentOccurrences: new FakeTable(), savingsGoals: new FakeTable(), trips: new FakeTable(),
  transactionRules: new FakeTable(), _outbox: new FakeTable(),
}
let txFails = false
vi.mock('@/lib/db', () => ({
  db: {
    ...tables,
    // Gerçek Dexie işlemi gibi: geri çağrı patlarsa hiçbir değişiklik kalmaz
    transaction: async (_m: string, _t: unknown, fn: () => Promise<unknown>) => {
      const saved = Object.fromEntries(Object.entries(tables).map(([k, t]) => [k, new Map(t.rows)]))
      try {
        if (txFails) throw new Error('QuotaExceededError')
        return await fn()
      } catch (e) {
        for (const [k, t] of Object.entries(tables)) t.rows = saved[k]
        throw e
      }
    },
  },
}))

const rpcCalls: Record<string, unknown>[] = []
let rpcError: { message: string } | null = null
vi.mock('@/lib/supabase', () => ({
  supabase: {
    rpc: async (_fn: string, args: Record<string, unknown>) => { rpcCalls.push(args); return { error: rpcError } },
  },
}))

const memberOf: string[] = []
vi.mock('@/lib/workspace-context', () => ({ getMemberWorkspaceIds: () => memberOf }))

let cursorResets = 0
const batches: unknown[][] = []
vi.mock('@/lib/sync/engine', () => ({
  localBatch: async (ops: unknown[]) => { batches.push(ops) },
  resetPullCursors: () => { cursorResets++ },
}))

const { restoreFromBackup } = await import('./backup-restore')
import type { BackupData } from './backup-sync'

const tx = (id: string, over: Record<string, unknown> = {}) => ({
  id, type: 'expense', amount: 100, currency: 'TRY', date: '2026-12-01', accountId: 'a1',
  description: 'Market', updatedAt: '2026-12-01T00:00:00.000Z', ...over,
})
const backup = (over: Partial<BackupData> = {}): BackupData => ({
  accounts: [], transactions: [], categories: [], budgets: [], debts: [],
  investmentTransactions: [], people: [], recurringTransactions: [], ...over,
}) as BackupData
const outboxEntry = (table: string, row: Row) => ({
  id: `${table}:${row.id}`, table, entityId: row.id, snapshot: row, attempts: 0,
  enqueuedAt: '2026-12-10T08:00:00.000Z', updatedAt: '2026-12-10T08:00:00.000Z',
})

beforeEach(() => {
  for (const t of Object.values(tables)) t.rows.clear()
  rpcCalls.length = 0
  batches.length = 0
  memberOf.length = 0
  rpcError = null
  txFails = false
  cursorResets = 0
})
afterEach(() => { vi.unstubAllGlobals() })

/** Çevrimdışı düzenlenmiş, kuyrukta bekleyen kayıt E (bulutta tutar 100). */
async function pendingLocalEdit() {
  const e = tx('E', { amount: 777 })
  await tables.transactions.bulkPut([e])
  await tables._outbox.bulkPut([outboxEntry('transactions', e)])
}

describe('geri yükleme sırası — önce bulut, sonra cihaz (#2)', () => {
  it('çevrimdışıyken başlamaz: buluta gidilmez, cihaz ve kuyruk olduğu gibi', async () => {
    vi.stubGlobal('navigator', { onLine: false })
    await pendingLocalEdit()
    const res = await restoreFromBackup(backup({ transactions: [tx('B1')] as never }), 'user-1')
    expect(res.status).toBe('offline')
    expect(rpcCalls).toHaveLength(0)
    expect((await tables.transactions.toArray()).map(r => r.id)).toEqual(['E'])
    expect(await tables._outbox.toArray()).toHaveLength(1)
  })

  it('bulut çağrısı düşerse cihaza dokunulmaz, kuyruk yerinde kalır, bulut geri yazılmaz', async () => {
    await pendingLocalEdit()
    rpcError = { message: 'Failed to fetch' }
    const res = await restoreFromBackup(backup({ transactions: [tx('B1')] as never }), 'user-1')
    expect(res.status).toBe('cloud-failed')
    expect(rpcCalls).toHaveLength(1)                           // "geri alma" için ikinci çağrı YOK
    const local = await tables.transactions.toArray()
    expect(local.map(r => r.id)).toEqual(['E'])
    expect(local[0].amount).toBe(777)
    const queued = await tables._outbox.toArray()
    expect(queued.map(e => e.id)).toEqual(['transactions:E'])   // düzenleme buluta gitmeyi bekliyor
    expect(batches).toHaveLength(0)
  })

  it('başarıda cihaz yedekle değişir, eski kuyruk silinir (RPC dışı tablolar hariç), imleçler sıfırlanır', async () => {
    await pendingLocalEdit()
    await tables._outbox.bulkPut([outboxEntry('savings_goals', { id: 'g1', name: 'Tatil' })])
    const res = await restoreFromBackup(backup({ transactions: [tx('B1')] as never, savingsGoals: [] }), 'user-1')
    expect(res).toEqual({ status: 'done', outboxTablesFailed: false })
    expect((await tables.transactions.toArray()).map(r => r.id)).toEqual(['B1'])
    expect((await tables._outbox.toArray()).map(e => e.id)).toEqual(['savings_goals:g1'])
    expect(cursorResets).toBe(1)
    expect(batches).toHaveLength(1)                            // replaceOutboxTables çalıştı
  })

  it('bulut tamam ama cihaz yazılamadıysa cihaz değişmez ve imleçler sıfırlanır (tam çekiş eşitler)', async () => {
    await pendingLocalEdit()
    txFails = true
    const res = await restoreFromBackup(backup({ transactions: [tx('B1')] as never }), 'user-1')
    expect(res.status).toBe('local-failed')
    expect((await tables.transactions.toArray()).map(r => r.id)).toEqual(['E'])
    expect(cursorResets).toBe(1)
  })
})

describe('geri yükleme — üyesi olunan paylaşılan alan korunur (#3)', () => {
  it('paylaşılan alanın kayıtları ve bekleyen yazmaları silinmez; kendi kayıtlarım değişir', async () => {
    memberOf.push('W')
    const shared = tx('S1', { workspaceId: 'W' })
    const sharedPending = tx('S2', { workspaceId: 'W', amount: 55 })
    const mine = tx('O1', { workspaceId: 'MINE' })
    await tables.transactions.bulkPut([shared, sharedPending, mine])
    await tables.workspaces.bulkPut([{ id: 'W', name: 'Aile' }, { id: 'MINE', name: 'Kişisel' }])
    await tables._outbox.bulkPut([
      outboxEntry('transactions', sharedPending),
      outboxEntry('transactions', mine),
    ])

    const res = await restoreFromBackup(backup({
      transactions: [tx('O9', { workspaceId: 'MINE' })] as never,
      workspaces: [{ id: 'MINE', name: 'Kişisel (yedek)' }] as never,
    }), 'user-1')

    expect(res.status).toBe('done')
    expect((await tables.transactions.toArray()).map(r => r.id).sort()).toEqual(['O9', 'S1', 'S2'])
    expect((await tables._outbox.toArray()).map(e => e.id)).toEqual(['transactions:S2'])
    expect((await tables.workspaces.toArray()).map(w => w.id).sort()).toEqual(['MINE', 'W'])
    expect(cursorResets).toBe(1)
  })
})
