import { describe, it, expect } from 'vitest'
import {
  STALE_DAYS, STAMP_LIMIT, daysBetween, lastStamp, pushStamp,
  statementCoverage, lastEntryDate, reconcileState, alreadyCovered,
  type CoverageSource,
} from './account-reconcile'
import type { ReconcileStamp, Transaction } from '@/types'

const stamp = (through: string, at = `${through}T10:00:00.000Z`, diff = 0, balance = 1000): ReconcileStamp =>
  ({ at, through, balance, diff })

const tx = (id: string, date: string, accountId = 'a1', extra: Partial<Transaction> = {}): Transaction => ({
  id,
  type: 'expense',
  amount: 100,
  currency: 'TRY',
  date,
  accountId,
  description: id,
  familyMemberId: null,
  recipientId: null,
  isInstallment: false,
  createdAt: `${date}T00:00:00.000Z`,
  updatedAt: `${date}T00:00:00.000Z`,
  ...extra,
} as Transaction)

const src = (
  accountId: string,
  statementDate: string,
  committedAt: string | undefined,
  provisional = false,
  fileName = `${accountId}-${statementDate}.pdf`,
): CoverageSource => ({ accountId, committedAt, fileName, statement: { statementDate, provisional } })

describe('daysBetween', () => {
  it('tam gün farkını verir, saat kısmını yok sayar', () => {
    expect(daysBetween('2026-11-30', '2026-12-12')).toBe(12)
    expect(daysBetween('2026-11-30T23:59:00.000Z', '2026-12-01T00:01:00.000Z')).toBe(1)
    expect(daysBetween('2026-12-12', '2026-12-12')).toBe(0)
  })
})

describe('lastStamp', () => {
  it('damga yoksa null', () => {
    expect(lastStamp({})).toBeNull()
    expect(lastStamp({ reconciliations: [] })).toBeNull()
  })

  it('liste sırasına değil, en ileri tarihe bakar', () => {
    const got = lastStamp({ reconciliations: [stamp('2026-10-31'), stamp('2026-11-30'), stamp('2026-09-30')] })
    expect(got?.through).toBe('2026-11-30')
  })

  it('aynı tarihte sonra atılan damga kazanır', () => {
    const got = lastStamp({ reconciliations: [
      stamp('2026-11-30', '2026-11-30T09:00:00.000Z'),
      stamp('2026-11-30', '2026-12-01T09:00:00.000Z'),
    ] })
    expect(got?.at).toBe('2026-12-01T09:00:00.000Z')
  })
})

describe('pushStamp', () => {
  it('boş listeye ilk damgayı koyar', () => {
    expect(pushStamp(undefined, stamp('2026-11-30'))).toHaveLength(1)
  })

  it('en yenisi başta durur', () => {
    const list = pushStamp(pushStamp(undefined, stamp('2026-10-31')), stamp('2026-11-30'))
    expect(list.map(s => s.through)).toEqual(['2026-11-30', '2026-10-31'])
  })

  it('geçmiş tarihli damga araya doğru yere girer', () => {
    const list = pushStamp([stamp('2026-11-30'), stamp('2026-09-30')], stamp('2026-10-31'))
    expect(list.map(s => s.through)).toEqual(['2026-11-30', '2026-10-31', '2026-09-30'])
  })

  it('aynı tarih için ikinci damga eskisinin yerine geçer', () => {
    const list = pushStamp([stamp('2026-11-30', '2026-11-30T09:00:00.000Z', 0, 1000)],
      stamp('2026-11-30', '2026-11-30T18:00:00.000Z', -50, 950))
    expect(list).toHaveLength(1)
    expect(list[0].balance).toBe(950)
  })

  it('sınırı aşınca en eski damga düşer', () => {
    let list: ReconcileStamp[] = []
    for (let i = 1; i <= STAMP_LIMIT + 5; i++) {
      list = pushStamp(list, stamp(`2026-${String(i).padStart(2, '0')}-01`.slice(0, 10)))
    }
    expect(list).toHaveLength(STAMP_LIMIT)
  })
})

describe('statementCoverage', () => {
  it('ekstre yoksa null', () => {
    expect(statementCoverage([], 'a1')).toBeNull()
  })

  it('yarım kalan taslak kapsama sağlamaz', () => {
    expect(statementCoverage([src('a1', '2026-11-21', undefined)], 'a1')).toBeNull()
  })

  it('başka hesabın ekstresi sayılmaz', () => {
    expect(statementCoverage([src('a2', '2026-11-21', '2026-11-22T10:00:00.000Z')], 'a1')).toBeNull()
  })

  it('en geç dönem sonunu seçer', () => {
    const got = statementCoverage([
      src('a1', '2026-09-21', '2026-09-22T10:00:00.000Z'),
      src('a1', '2026-11-21', '2026-11-22T10:00:00.000Z'),
      src('a1', '2026-10-21', '2026-10-22T10:00:00.000Z'),
    ], 'a1')
    expect(got?.through).toBe('2026-11-21')
  })

  it('eski ekstre sonradan yüklenince kapsama geriye kaymaz', () => {
    // Kasım ekstresi Kasım'da, Eylül ekstresi ARALIK'ta yüklendi
    const got = statementCoverage([
      src('a1', '2026-11-21', '2026-11-22T10:00:00.000Z'),
      src('a1', '2026-09-21', '2026-12-12T10:00:00.000Z'),
    ], 'a1')
    expect(got?.through).toBe('2026-11-21')
  })

  it('dönem içi listeyi işaretler', () => {
    const got = statementCoverage([src('a1', '2026-12-05', '2026-12-05T10:00:00.000Z', true)], 'a1')
    expect(got?.provisional).toBe(true)
  })
})

describe('lastEntryDate', () => {
  it('işlem yoksa null', () => {
    expect(lastEntryDate([], 'a1', '2026-12-12')).toBeNull()
  })

  it('en geç işlemi verir', () => {
    expect(lastEntryDate([tx('t1', '2026-11-02'), tx('t2', '2026-11-20')], 'a1', '2026-12-12')).toBe('2026-11-20')
  })

  it('gelecek tarihli (planlanmış) işlem sayılmaz', () => {
    expect(lastEntryDate([tx('t1', '2026-11-20'), tx('t2', '2027-01-05')], 'a1', '2026-12-12')).toBe('2026-11-20')
  })

  it('transferin karşı bacağı da hesabın işlemidir', () => {
    const t = tx('t1', '2026-11-25', 'a9', { toAccountId: 'a1', type: 'transfer' })
    expect(lastEntryDate([t], 'a1', '2026-12-12')).toBe('2026-11-25')
  })

  it('başka hesabın işlemi sayılmaz', () => {
    expect(lastEntryDate([tx('t1', '2026-12-01', 'a2')], 'a1', '2026-12-12')).toBeNull()
  })
})

describe('reconcileState', () => {
  const acc = (list?: ReconcileStamp[]) => ({ id: 'a1', reconciliations: list })

  it('hiç doğrulama yoksa durum none', () => {
    const st = reconcileState(acc(), [], [], '2026-12-12')
    expect(st.status).toBe('none')
    expect(st.verifiedThrough).toBeNull()
    expect(st.staleDays).toBeNull()
  })

  it('yalnız ekstre varsa kapsama tarihi doğrulama noktasıdır', () => {
    const st = reconcileState(acc(), [], [src('a1', '2026-11-21', '2026-11-22T10:00:00.000Z')], '2026-12-12')
    expect(st.verifiedThrough).toBe('2026-11-21')
    expect(st.staleDays).toBe(21)
    expect(st.status).toBe('ok')
  })

  it('mutabakat ekstreden ileriyse mutabakat kazanır', () => {
    const st = reconcileState(acc([stamp('2026-11-30')]), [],
      [src('a1', '2026-11-21', '2026-11-22T10:00:00.000Z')], '2026-12-12')
    expect(st.verifiedThrough).toBe('2026-11-30')
    expect(st.staleDays).toBe(12)
  })

  it('ekstre mutabakattan ileriyse ekstre kazanır', () => {
    const st = reconcileState(acc([stamp('2026-10-31')]), [],
      [src('a1', '2026-11-21', '2026-11-22T10:00:00.000Z')], '2026-12-12')
    expect(st.verifiedThrough).toBe('2026-11-21')
  })

  it('eşiği aşan doğrulama eskimiş sayılır', () => {
    const st = reconcileState(acc([stamp('2026-09-30')]), [], [], '2026-12-12')
    expect(st.staleDays).toBeGreaterThan(STALE_DAYS)
    expect(st.status).toBe('stale')
  })

  it('tam eşik günü hâlâ taze', () => {
    const st = reconcileState(acc([stamp('2026-10-28')]), [], [], '2026-12-12')
    expect(st.staleDays).toBe(STALE_DAYS)
    expect(st.status).toBe('ok')
  })

  it('son işlem tarihi mutabakattan bağımsız durur', () => {
    const st = reconcileState(acc([stamp('2026-11-30')]), [tx('t1', '2026-12-08')], [], '2026-12-12')
    expect(st.lastEntry).toBe('2026-12-08')
    expect(st.verifiedThrough).toBe('2026-11-30')
  })

  it('gelecek tarihli damga eksi gün üretmez', () => {
    const st = reconcileState(acc([stamp('2026-12-31')]), [], [], '2026-12-12')
    expect(st.staleDays).toBe(0)
    expect(st.status).toBe('ok')
  })
})

describe('alreadyCovered', () => {
  const cov = { through: '2026-11-21', committedAt: '2026-11-22T10:00:00.000Z', fileName: 'x.pdf', provisional: false }

  it('kapsama yoksa hiçbir ekstre kapsanmış değil', () => {
    expect(alreadyCovered(null, '2026-11-21')).toBe(false)
  })

  it('aynı dönem sonu kapsanmıştır', () => {
    expect(alreadyCovered(cov, '2026-11-21')).toBe(true)
  })

  it('daha eski dönem kapsanmıştır', () => {
    expect(alreadyCovered(cov, '2026-10-21')).toBe(true)
  })

  it('yeni dönem kapsanmamıştır', () => {
    expect(alreadyCovered(cov, '2026-12-21')).toBe(false)
  })
})
