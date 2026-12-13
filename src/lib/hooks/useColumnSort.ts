'use client'

import { useMemo, useState } from 'react'

/* ── Tablo başlığından sıralama ──────────────────────────────────────────────
 * Uygulamadaki tüm kolonlu tablolar aynı davranışı paylaşsın diye tek yerde:
 *
 *   1. tık → sayısal kolonlarda büyükten küçüğe, metin kolonlarında A→Z
 *   2. tık → yön çevrilir
 *   3. tık → kolon sıralaması bırakılır, tablonun varsayılan sırasına dönülür
 *      (çoğu tahtada bu, kabuktaki "Sırala:" seçicisidir)
 *
 * Kabuktan sıralama değiştirilirse kolon seçimi kendiliğinden düşer; iki seçici
 * aynı anda "açık" görünmez. Bu, effect ile değil TÜRETEREK yapılır (seçim
 * hangi varsayılan sırada yapıldıysa onunla birlikte saklanır) — React'in
 * setState-in-effect kuralı.
 *
 * Değeri olmayan satırlar (fiyatı çekilememiş varlık, tarihi olmayan kayıt)
 * `null` döner ve YÖNDEN BAĞIMSIZ olarak sona iner: "—" gösteren bir satırın
 * 0 gibi davranıp listenin başına çıkması yanıltıcı olurdu.
 * ------------------------------------------------------------------------- */

export type SortDir = 'asc' | 'desc'

/** Başlık bileşeninin ihtiyacı olan kadarı — satır tipinden bağımsız, böylece
 *  `ColTh` her tabloda aynı şekilde kullanılır. */
export interface ColumnSortHandle<Id extends string = string> {
  /** Etkin kolon ve yönü; kolon sıralaması yoksa null. */
  active: { id: Id; dir: SortDir } | null
  /** Başlığa tıklandığında çağrılır (3 adımlı döngü). */
  toggle: (id: Id) => void
}

export interface ColumnSort<Id extends string = string, T = unknown> extends ColumnSortHandle<Id> {
  /** Etkin kolonun karşılaştırıcısı; kolon seçili değilse null. Düz listeler
   *  `sorted`'ı kullanır — bu, AĞAÇ ya da GRUPLU tablolar içindir: her seviyeyi
   *  kendi içinde aynı ölçütle sıralamak gerekir. */
  compare: ((a: T, b: T) => number) | null
}

export interface ColumnSpec<T> {
  /** Satırın bu kolondaki sıralama değeri. null → satır sona iner. */
  value: (row: T) => number | string | null | undefined
  /** Metin kolonu: ilk tık A→Z olur, karşılaştırma Türkçe alfabeyle yapılır. */
  text?: boolean
}

export interface UseColumnSortOptions<T> {
  /** Kolon sıralaması yokken uygulanacak sıra (kabuk seçicisi). */
  fallback?: (rows: T[]) => T[]
  /** Kabuk sıralaması bunun değişmesiyle anlaşılır; değişince kolon seçimi düşer. */
  resetKey?: unknown
  /** Eşit değerlerde sırayı sabitleyen ayraç — liste her render'da aynı kalsın. */
  tiebreak?: (a: T, b: T) => number
}

const collator = new Intl.Collator('tr-TR', { numeric: true, sensitivity: 'base' })

/** Bir kolonun karşılaştırıcısı. Saf — testi `useColumnSort.test.ts`'de. */
export function columnComparator<T>(
  col: ColumnSpec<T>,
  dir: SortDir,
  tiebreak?: (a: T, b: T) => number,
): (a: T, b: T) => number {
  const sign = dir === 'asc' ? 1 : -1
  return (a, b) => {
    const va = col.value(a)
    const vb = col.value(b)
    const ea = va === null || va === undefined || va === ''
    const eb = vb === null || vb === undefined || vb === ''
    // Boş değerler yönden bağımsız olarak sona iner.
    if (ea || eb) return ea && eb ? (tiebreak?.(a, b) ?? 0) : ea ? 1 : -1

    const d = typeof va === 'string' || typeof vb === 'string'
      ? collator.compare(String(va), String(vb))
      : (va as number) - (vb as number)
    return d !== 0 ? d * sign : (tiebreak?.(a, b) ?? 0)
  }
}

/** Başlığa tıklandığında sıranın bir sonraki adımı: ilk tık → kolonun doğal
 *  yönü, ikinci tık → ters yön, üçüncü tık → null (varsayılan sıraya dönüş).
 *  Saf — testi `useColumnSort.test.ts`'de. */
export function nextPick<Id extends string>(
  active: { id: Id; dir: SortDir } | null,
  id: Id,
  text: boolean | undefined,
): { id: Id; dir: SortDir } | null {
  const first: SortDir = text ? 'asc' : 'desc'
  if (active?.id !== id) return { id, dir: first }
  return active.dir === first ? { id, dir: first === 'asc' ? 'desc' : 'asc' } : null
}

export function useColumnSort<T, Id extends string>(
  rows: T[],
  columns: Record<Id, ColumnSpec<T>>,
  { fallback, resetKey, tiebreak }: UseColumnSortOptions<T> = {},
): { sorted: T[]; sort: ColumnSort<Id, T> } {
  // Seçim, yapıldığı andaki varsayılan sırayla (`under`) birlikte saklanır.
  const [pick, setPick] = useState<{ id: Id; dir: SortDir; under: unknown } | null>(null)
  const active = pick && Object.is(pick.under, resetKey) ? { id: pick.id, dir: pick.dir } : null

  const toggle = (id: Id) => {
    const next = nextPick(active, id, columns[id]?.text)
    setPick(next && { ...next, under: resetKey })
  }

  const compare = useMemo(() => {
    const col = active && columns[active.id]
    return active && col ? columnComparator(col, active.dir, tiebreak) : null
    // columns her render'da yeni nesne olur; kimliği değil içeriği sabit
    // olduğundan bilerek bağımlılıklara alınmaz.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active?.id, active?.dir, tiebreak])

  const sorted = useMemo(
    () => (compare ? [...rows].sort(compare) : fallback ? fallback(rows) : rows),
    [rows, compare, fallback],
  )

  return { sorted, sort: { active, toggle, compare } }
}
