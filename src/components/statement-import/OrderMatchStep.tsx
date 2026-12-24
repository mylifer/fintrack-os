'use client'

import { useMemo, useState } from 'react'
import { IconArrowRight, IconCircleCheck } from '@tabler/icons-react'
import { Button } from '@/components/ui/button'
import { SelectField } from '@/components/ui/Select'
import { useAccountStore, usePeopleStore, useTransactionStore } from '@/store'
import { matchOrders, orderDescription, type OrderMatch } from '@/lib/orders/order-match'
import type { FoodOrder } from '@/lib/orders/order-mail'
import { formatCurrency } from '@/lib/utils/currency'
import { formatDate } from '@/lib/utils/date'
import type { Transaction } from '@/types'

/** "Yazma" seçeneği (Select boş değeri "seçilmedi" sayar) */
const SKIP = '-'

/* Yemek siparişi mailleri: restoran adı, tutarı ve tarihi uyan harcamanın
   açıklamasına yazılır (kullanıcı seçimi, 24 Ara 2026: alıcı uygulama kalır).
   Yeni kayıt açılmaz, tutar değişmez; onaydan önce hiçbir şey yazılmaz. */
export function OrderMatchStep({ orders, unread, restCount, onClose }: {
  orders: FoodOrder[]
  /** Restoranı, tarihi ya da toplamı okunamayan sipariş sayısı */
  unread: number
  /** Birlikte seçilen, kapanınca okunacak ekstre sayısı */
  restCount: number
  onClose: () => void
}) {
  const transactions = useTransactionStore(s => s.transactions)
  const applyFixes = useTransactionStore(s => s.applyDiffFixes)
  const people = usePeopleStore(s => s.people)
  const accounts = useAccountStore(s => s.accounts)
  const [picks, setPicks] = useState<Record<string, string>>({})
  const [saving, setSaving] = useState(false)
  const [saved, setSaved] = useState(0)
  const [error, setError] = useState('')

  const matches = useMemo(() => {
    const names = new Map(people.map(p => [p.id, p.name]))
    return matchOrders(orders, transactions, id => names.get(id))
  }, [orders, transactions, people])
  const accName = useMemo(() => new Map(accounts.map(a => [a.id, a.name])), [accounts])

  /** Siparişin yazılacağı kayıt: kesin olan baştan seçili, diğerini kullanıcı seçer */
  const target = (m: OrderMatch): Transaction | null => {
    const id = picks[m.order.id] ?? (m.status === 'sure' && !m.handwritten ? m.candidates[0].id : SKIP)
    return m.status === 'done' || m.status === 'none' ? null : m.candidates.find(t => t.id === id) ?? null
  }
  const chosen = matches.flatMap(m => { const t = target(m); return t ? [{ m, t }] : [] })

  async function save() {
    setSaving(true)
    setError('')
    try {
      await applyFixes(`${chosen.length} siparişin restoran adı yazıldı`, {
        patches: chosen.map(({ m, t }) => ({ txId: t.id, patch: { description: orderDescription(m.order, t) } })), deletes: [],
      })
      setSaved(chosen.length)
      setPicks({})
    } catch (err) {
      console.error('[orders:save]', err)
      setError('Yazılamadı; hiçbir kayıt değişmedi. Tekrar dene.')
    } finally {
      setSaving(false)
    }
  }

  const groups: { key: OrderMatch['status']; title: string; hint: string }[] = [
    { key: 'ask', title: 'Sana soruyorum', hint: 'Emin olunamayanlar; seçmediğin yazılmaz' },
    { key: 'sure', title: 'Kesin eşleşenler', hint: 'Tutar kuruşu kuruşuna aynı, tarih uyuyor, tek aday' },
    { key: 'none', title: 'Eşleşmeyenler', hint: 'Bunlar için hiçbir şey yazılmaz' },
    { key: 'done', title: 'Restoranı zaten yazılı', hint: '' },
  ]

  return (
    <div className="max-w-3xl mx-auto w-full flex flex-col gap-4" data-testid="order-match">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-xl font-semibold tracking-tight">Sipariş mailleri</h2>
          <p className="text-sm text-muted-foreground mt-0.5">
            Restoran adı harcamanın açıklamasına yazılır. Tutar, tarih ve alıcı değişmez.
          </p>
        </div>
        <Button variant="outline" size="sm" className="rounded-lg shrink-0" onClick={onClose}>{restCount ? 'Ekstreye geç' : 'Kapat'}</Button>
      </div>

      {saved > 0 && (
        <div role="status" className="flex items-center gap-2 text-sm font-medium text-green-600">
          <IconCircleCheck className="size-5 shrink-0" />{saved} harcamaya restoran adı yazıldı.
        </div>
      )}
      {unread > 0 && (
        <div className="text-xs font-medium px-4 py-2.5 rounded-xl bg-amber-500/10 text-amber-700 dark:text-amber-400">
          {unread} siparişin restoranı, tarihi ya da toplamı okunamadı; atlandı.
        </div>
      )}
      {error && <div className="text-xs text-destructive font-medium px-4 py-2.5 bg-destructive/10 rounded-xl">{error}</div>}

      {groups.map(g => {
        const list = matches.filter(m => m.status === g.key)
        if (!list.length) return null
        return (
          <section key={g.key} className="rounded-xl border border-border bg-card overflow-hidden">
            <div className="px-4 py-3 border-b border-border/60 flex flex-wrap items-baseline gap-x-2">
              <h3 className="text-sm font-semibold">{g.title} <span className="text-muted-foreground font-normal tabular-nums">{list.length}</span></h3>
              {g.hint && <span className="text-xs text-muted-foreground">{g.hint}</span>}
            </div>
            <ul className="divide-y divide-border/60">
              {list.map(m => <OrderRow key={m.order.id} m={m} target={target(m)} accName={accName} taken={new Set(chosen.filter(c => c.m !== m).map(c => c.t.id))}
                onPick={id => { setSaved(0); setPicks(p => ({ ...p, [m.order.id]: id })) }} />)}
            </ul>
          </section>
        )
      })}

      {matches.some(m => m.status === 'sure' || m.status === 'ask') && (
        <div className="flex justify-end">
          <Button onClick={save} loading={saving} disabled={!chosen.length} className="rounded-xl">
            {chosen.length ? `Restoran adını yaz · ${chosen.length} harcama` : 'Seçili harcama yok'}
          </Button>
        </div>
      )}
    </div>
  )
}

function OrderRow({ m, target, accName, taken, onPick }: {
  m: OrderMatch
  target: Transaction | null
  accName: Map<string, string>
  /** Başka bir siparişe seçilmiş kayıtlar: bir harcama iki siparişe yazılamaz */
  taken: ReadonlySet<string>
  onPick: (txId: string) => void
}) {
  const { order } = m
  const where = (t: Transaction) => `${formatDate(t.date, 'd MMM')} · ${accName.get(t.accountId) ?? 'Hesap'}`
  return (
    <li className="px-4 py-3 flex flex-col gap-1.5" data-testid={`order-${order.id}`}>
      <div className="flex items-baseline justify-between gap-3 text-sm">
        <span className="font-medium min-w-0 break-words">{order.restaurant}</span>
        <span className="tabular-nums font-medium whitespace-nowrap">{formatCurrency(order.total)}</span>
      </div>
      <div className="text-xs text-muted-foreground tabular-nums">
        {order.platform} · {formatDate(order.date, 'd MMM yyyy')}{order.time ? ` ${order.time}` : ''}{order.payment ? ` · ${order.payment}` : ''}
      </div>
      {m.status === 'sure' && (
        <label className="flex items-start gap-2 text-sm cursor-pointer">
          <input type="checkbox" className="accent-primary mt-1" checked={!!target} onChange={e => onPick(e.target.checked ? m.candidates[0].id : SKIP)} />
          <span className="min-w-0 flex flex-wrap items-center gap-x-1.5">
            <span className="text-muted-foreground break-words">{m.candidates[0].description || 'Açıklama yok'}</span>
            <IconArrowRight className="size-3.5 text-muted-foreground shrink-0" />
            <span className="font-medium break-words">{orderDescription(order, m.candidates[0])}</span>
            <span className="text-xs text-muted-foreground tabular-nums">({where(m.candidates[0])})</span>
          </span>
        </label>
      )}
      {m.status === 'ask' && (
        <SelectField
          aria-label={`${order.restaurant} için harcama`}
          value={target?.id ?? SKIP}
          onChange={e => onPick(e.target.value)}
          options={[{ value: SKIP, label: 'Seçilmedi (yazma)' }, ...m.candidates.filter(t => !taken.has(t.id)).map(t => ({ value: t.id, label: `${where(t)} · ${t.description || 'Açıklama yok'}` }))]}
          className="w-full bg-background"
        />
      )}
      {m.status === 'done' && <span className="text-xs text-muted-foreground tabular-nums">{where(m.candidates[0])}</span>}
      {m.note && <span className="text-xs text-muted-foreground">{m.note}</span>}
    </li>
  )
}
